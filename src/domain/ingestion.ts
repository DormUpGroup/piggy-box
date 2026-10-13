import { timingSafeEqual } from "node:crypto";
import {
  IngestSource,
  Prisma,
  SourceEventStatus,
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { normalizeMerchantName } from "../finance/posting.js";
import { computeAccountBalance } from "./accounts.js";
import { createExpenseOrIncome, postPendingTransaction } from "./transactions.js";

const ingestSources = ["MOCK", "APPLE_SHORTCUT", "ANDROID_NOTIFICATION", "BANK_STATEMENT"] as const;

export const ingestEventSchema = z.object({
  source: z.enum(ingestSources),
  externalId: z.string().trim().min(1).max(200),
  accountKey: z.string().trim().min(1).max(120),
  type: z.enum(["EXPENSE", "INCOME", "REFUND"]),
  amountMinor: z.string().regex(/^[1-9]\d*$/).optional(),
  currency: z.string().trim().length(3).optional(),
  merchant: z.string().trim().min(1).max(200).optional(),
  occurredAt: z.string().datetime().optional(),
  telegramUserId: z.string().regex(/^\d+$/),
  relatedExternalId: z.string().trim().min(1).max(200).optional(),
  postingStatus: z.enum(["PENDING", "POSTED"]).optional(),
});

export type IngestEventInput = z.infer<typeof ingestEventSchema>;

export type IngestNotice = {
  telegramUserId: bigint;
  text: string;
};

export type IngestNotifier = (notice: IngestNotice) => Promise<void>;

export type IngestResult = {
  status: SourceEventStatus;
  httpStatus: number;
  eventId: string;
  transactionId: string | null;
  balanceMinor: string | null;
  reviewReason: string | null;
  replay: boolean;
  notifyDelivered: boolean;
  transitioned: boolean;
  transactionStatus: "PENDING" | "POSTED" | null;
};

const noopNotify: IngestNotifier = async () => undefined;

export function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function mockPurchaseEvent(input: {
  externalId: string;
  accountKey: string;
  amountMinor: bigint;
  currency?: string;
  merchant: string;
  telegramUserId: bigint;
  occurredAt?: Date;
}): IngestEventInput {
  return {
    source: "MOCK",
    externalId: input.externalId,
    accountKey: input.accountKey,
    type: "EXPENSE",
    amountMinor: input.amountMinor.toString(),
    currency: input.currency ?? "EUR",
    merchant: input.merchant,
    telegramUserId: input.telegramUserId.toString(),
    ...(input.occurredAt ? { occurredAt: input.occurredAt.toISOString() } : {}),
  };
}

export async function mapAccountSource(input: {
  userId: string;
  accountId: string;
  source: IngestSource;
  externalKey: string;
}): Promise<void> {
  await prisma.accountSourceMap.upsert({
    where: {
      userId_source_externalKey: {
        userId: input.userId,
        source: input.source,
        externalKey: input.externalKey.trim(),
      },
    },
    create: {
      userId: input.userId,
      accountId: input.accountId,
      source: input.source,
      externalKey: input.externalKey.trim(),
    },
    update: { accountId: input.accountId },
  });
}

export async function listOpenReviews(userId: string) {
  return prisma.sourceEvent.findMany({
    where: { userId, status: SourceEventStatus.NEEDS_REVIEW },
    orderBy: { createdAt: "desc" },
    take: 8,
  });
}

export async function bindReviewToAccount(input: {
  userId: string;
  eventId: string;
  accountId: string;
  notify?: IngestNotifier;
}): Promise<IngestResult> {
  const event = await prisma.sourceEvent.findFirst({
    where: { id: input.eventId, userId: input.userId, status: SourceEventStatus.NEEDS_REVIEW },
  });
  if (!event) throw new IngestRejectedError("Событие на проверке не найдено");

  const account = await prisma.account.findFirst({
    where: { id: input.accountId, userId: input.userId, isArchived: false },
  });
  if (!account) throw new IngestRejectedError("Счёт не найден");

  const payload = ingestEventSchema.parse(event.payload);
  await mapAccountSource({
    userId: input.userId,
    accountId: account.id,
    source: event.source,
    externalKey: payload.accountKey,
  });
  return ingestSourceEvent(payload, { notify: input.notify });
}

export async function ingestSourceEvent(
  raw: unknown,
  options?: { notify?: IngestNotifier },
): Promise<IngestResult> {
  const parsed = ingestEventSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IngestValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const input = parsed.data;
  const notify = options?.notify ?? noopNotify;
  const source = input.source as IngestSource;
  const telegramId = BigInt(input.telegramUserId);

  const user = await prisma.user.findUnique({ where: { telegramId } });
  if (!user) {
    throw new IngestRejectedError("Пользователь не найден");
  }

  const existing = await prisma.sourceEvent.findUnique({
    where: {
      userId_source_externalId: {
        userId: user.id,
        source,
        externalId: input.externalId,
      },
    },
  });
  if (existing) {
    return continueExisting(user.id, telegramId, input, existing, notify);
  }

  const reviewReason = await reviewReasonFor(user.id, input);
  if (reviewReason) {
    return storeReview(user.id, source, input, reviewReason);
  }

  return postFresh(user.id, telegramId, source, input, notify);
}

async function continueExisting(
  userId: string,
  telegramId: bigint,
  input: IngestEventInput,
  existing: {
    id: string;
    status: SourceEventStatus;
    transactionId: string | null;
    reviewReason: string | null;
  },
  notify: IngestNotifier,
): Promise<IngestResult> {
  if (existing.status === SourceEventStatus.NEEDS_REVIEW && !existing.transactionId) {
    const reviewReason = await reviewReasonFor(userId, input);
    if (reviewReason) {
      await prisma.sourceEvent.update({
        where: { id: existing.id },
        data: {
          payload: input as Prisma.InputJsonValue,
          reviewReason,
        },
      });
      return reviewResult(existing.id, reviewReason);
    }
    return postOntoReview(userId, telegramId, input, existing.id, notify);
  }

  if (!existing.transactionId) {
    return duplicateResult(existing);
  }

  const transaction = await prisma.transaction.findFirst({
    where: { id: existing.transactionId, userId },
  });
  if (!transaction) return duplicateResult(existing);

  if (!sameMoney(input, transaction)) {
    const reviewReason = missingMoneyReason(input) ?? "Сумма или валюта не совпадают с уже записанной операцией";
    await prisma.sourceEvent.update({
      where: { id: existing.id },
      data: { reviewReason },
    });
    return reviewResult(existing.id, reviewReason, transaction.id);
  }

  const postingStatus = input.postingStatus ?? "POSTED";
  if (transaction.status === TransactionStatus.PENDING && postingStatus === "POSTED") {
    const promoted = await postPendingTransaction(userId, transaction.id);
    if (!promoted.createdLedger) {
      return duplicateResult(existing, "POSTED");
    }
    await prisma.sourceEvent.update({
      where: { id: existing.id },
      data: { payload: input as Prisma.InputJsonValue, reviewReason: null },
    });
    const balance = await computeAccountBalance(userId, transaction.accountId);
    const account = await prisma.account.findUniqueOrThrow({ where: { id: transaction.accountId } });
    const notifyDelivered = await safeNotify(notify, telegramId, input, account.name, balance.amountMinor);
    return {
      status: SourceEventStatus.POSTED,
      httpStatus: 200,
      eventId: existing.id,
      transactionId: transaction.id,
      balanceMinor: balance.amountMinor.toString(),
      reviewReason: null,
      replay: false,
      notifyDelivered,
      transitioned: true,
      transactionStatus: "POSTED",
    };
  }

  const transactionStatus =
    transaction.status === TransactionStatus.PENDING || transaction.status === TransactionStatus.POSTED
      ? transaction.status
      : null;
  return duplicateResult(existing, transactionStatus);
}

async function postOntoReview(
  userId: string,
  telegramId: bigint,
  input: IngestEventInput,
  eventId: string,
  notify: IngestNotifier,
): Promise<IngestResult> {
  const posted = await postMapped(userId, input);
  if ("reviewReason" in posted) {
    await prisma.sourceEvent.update({
      where: { id: eventId },
      data: { payload: input as Prisma.InputJsonValue, reviewReason: posted.reviewReason },
    });
    return reviewResult(eventId, posted.reviewReason);
  }

  await prisma.sourceEvent.update({
    where: { id: eventId },
    data: {
      payload: input as Prisma.InputJsonValue,
      status: posted.idempotentReplay ? SourceEventStatus.DUPLICATE : SourceEventStatus.POSTED,
      transactionId: posted.transaction.id,
      reviewReason: null,
    },
  });
  if (posted.idempotentReplay) {
    return duplicateResult(
      { id: eventId, transactionId: posted.transaction.id, reviewReason: null },
      posted.transaction.status === TransactionStatus.PENDING ? "PENDING" : "POSTED",
    );
  }

  const notifyDelivered = await safeNotify(
    notify,
    telegramId,
    input,
    posted.account.name,
    posted.balance.amountMinor,
  );
  return {
    status: SourceEventStatus.POSTED,
    httpStatus: 201,
    eventId,
    transactionId: posted.transaction.id,
    balanceMinor: posted.balance.amountMinor.toString(),
    reviewReason: null,
    replay: false,
    notifyDelivered,
    transitioned: false,
    transactionStatus: input.postingStatus === "PENDING" ? "PENDING" : "POSTED",
  };
}

async function postFresh(
  userId: string,
  telegramId: bigint,
  source: IngestSource,
  input: IngestEventInput,
  notify: IngestNotifier,
): Promise<IngestResult> {
  const posted = await postMapped(userId, input);
  if ("reviewReason" in posted) {
    return storeReview(userId, source, input, posted.reviewReason);
  }

  const event = await createSourceEvent({
    userId,
    source,
    externalId: input.externalId,
    payload: input as Prisma.InputJsonValue,
    status: posted.idempotentReplay ? SourceEventStatus.DUPLICATE : SourceEventStatus.POSTED,
    transactionId: posted.transaction.id,
  });
  if (event.replay || posted.idempotentReplay) {
    return duplicateResult(event.event);
  }

  const notifyDelivered = await safeNotify(
    notify,
    telegramId,
    input,
    posted.account.name,
    posted.balance.amountMinor,
  );
  return {
    status: SourceEventStatus.POSTED,
    httpStatus: 201,
    eventId: event.event.id,
    transactionId: posted.transaction.id,
    balanceMinor: posted.balance.amountMinor.toString(),
    reviewReason: null,
    replay: false,
    notifyDelivered,
    transitioned: false,
    transactionStatus: input.postingStatus === "PENDING" ? "PENDING" : "POSTED",
  };
}

async function postMapped(userId: string, input: IngestEventInput) {
  if (!input.amountMinor || !input.currency) {
    return { reviewReason: missingMoneyReason(input) ?? "Не удалось определить сумму" };
  }

  const account = await prisma.accountSourceMap.findUniqueOrThrow({
    where: {
      userId_source_externalKey: {
        userId,
        source: input.source as IngestSource,
        externalKey: input.accountKey,
      },
    },
  });

  const relatedTransactionId = input.relatedExternalId
    ? (
        await prisma.transaction.findFirst({
          where: {
            userId,
            source: transactionSourceFor(input.source as IngestSource),
            externalId: input.relatedExternalId,
          },
        })
      )?.id
    : undefined;

  const categoryId = input.merchant ? await classifyMerchant(userId, input.merchant) : undefined;

  try {
    return await createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: input.type,
      amountMinor: BigInt(input.amountMinor),
      currency: input.currency,
      merchantText: input.merchant,
      categoryId,
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
      status: input.postingStatus ?? "POSTED",
      externalId: input.externalId,
      source: transactionSourceFor(input.source as IngestSource),
      ...(relatedTransactionId ? { relatedTransactionId } : {}),
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Валюты не совпадают")) {
      return { reviewReason: "Валюта операции не совпадает со счётом" };
    }
    throw error;
  }
}

async function storeReview(
  userId: string,
  source: IngestSource,
  input: IngestEventInput,
  reviewReason: string,
): Promise<IngestResult> {
  const event = await createSourceEvent({
    userId,
    source,
    externalId: input.externalId,
    payload: input as Prisma.InputJsonValue,
    status: SourceEventStatus.NEEDS_REVIEW,
    reviewReason,
  });
  if (event.replay) return duplicateResult(event.event);
  return reviewResult(event.event.id, reviewReason);
}

async function createSourceEvent(data: Prisma.SourceEventCreateArgs["data"]): Promise<{
  event: { id: string; transactionId: string | null; reviewReason: string | null };
  replay: boolean;
}> {
  try {
    const event = await prisma.sourceEvent.create({ data });
    return { event, replay: false };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error;
    }
    const event = await prisma.sourceEvent.findUniqueOrThrow({
      where: {
        userId_source_externalId: {
          userId: data.userId as string,
          source: data.source as IngestSource,
          externalId: data.externalId as string,
        },
      },
    });
    return { event, replay: true };
  }
}

function duplicateResult(
  event: { id: string; transactionId: string | null; reviewReason: string | null },
  transactionStatus: "PENDING" | "POSTED" | null = null,
): IngestResult {
  return {
    status: SourceEventStatus.DUPLICATE,
    httpStatus: 200,
    eventId: event.id,
    transactionId: event.transactionId,
    balanceMinor: null,
    reviewReason: event.reviewReason,
    replay: true,
    notifyDelivered: false,
    transitioned: false,
    transactionStatus,
  };
}

function reviewResult(eventId: string, reviewReason: string, transactionId: string | null = null): IngestResult {
  return {
    status: SourceEventStatus.NEEDS_REVIEW,
    httpStatus: 202,
    eventId,
    transactionId,
    balanceMinor: null,
    reviewReason,
    replay: false,
    notifyDelivered: false,
    transitioned: false,
    transactionStatus: null,
  };
}

async function safeNotify(
  notify: IngestNotifier,
  telegramId: bigint,
  input: IngestEventInput,
  accountName: string,
  balanceMinor: bigint,
): Promise<boolean> {
  if (!input.amountMinor || !input.currency) return false;
  try {
    const lines = [
      "🐷 <b>Piggy Box</b>",
      "",
      escapeHtml(input.merchant ?? "Операция"),
      `<b>${formatSigned(input.type, input.amountMinor, input.currency)}</b>`,
      escapeHtml(accountName),
      `Остаток: <b>${formatPlain(balanceMinor, input.currency)}</b>`,
    ];
    if (input.postingStatus === "PENDING") {
      lines.push("Статус: ожидает проведения");
    }
    await notify({ telegramUserId: telegramId, text: lines.join("\n") });
    return true;
  } catch {
    console.error("Ingest notify failed");
    return false;
  }
}

async function reviewReasonFor(userId: string, input: IngestEventInput): Promise<string | null> {
  const missing = missingMoneyReason(input);
  if (missing) return missing;
  if (input.source === "ANDROID_NOTIFICATION" && !input.postingStatus) {
    return "Неясно, проведена ли операция";
  }
  const mapped = await prisma.accountSourceMap.findUnique({
    where: {
      userId_source_externalKey: {
        userId,
        source: input.source as IngestSource,
        externalKey: input.accountKey,
      },
    },
  });
  if (!mapped) return "Нет привязки счёта для этого источника";
  if (input.type === "REFUND" && !input.relatedExternalId) {
    return "Возврат без исходной операции уходит на проверку";
  }
  return null;
}

function missingMoneyReason(input: IngestEventInput): string | null {
  if (!input.amountMinor) return "Не удалось определить сумму";
  if (!input.currency) return "Не удалось определить валюту";
  return null;
}

function sameMoney(
  input: IngestEventInput,
  transaction: { amountMinor: bigint; currency: string; type: TransactionType },
): boolean {
  if (!input.amountMinor || !input.currency) return false;
  return (
    BigInt(input.amountMinor) === transaction.amountMinor &&
    input.currency.toUpperCase() === transaction.currency &&
    input.type === transaction.type
  );
}

async function classifyMerchant(userId: string, merchant: string): Promise<string | undefined> {
  const normalized = normalizeMerchantName(merchant);
  const rules = await prisma.merchantRule.findMany({
    where: { userId },
    orderBy: { priority: "desc" },
  });
  const rule = rules.find((item) => normalized.includes(normalizeMerchantName(item.matchText)));
  return rule?.categoryId;
}

function transactionSourceFor(source: IngestSource): TransactionSource {
  switch (source) {
    case "MOCK":
      return TransactionSource.MOCK;
    case "APPLE_SHORTCUT":
      return TransactionSource.APPLE_SHORTCUT;
    case "ANDROID_NOTIFICATION":
      return TransactionSource.ANDROID_NOTIFICATION;
    case "BANK_STATEMENT":
      return TransactionSource.BANK_STATEMENT;
    default:
      return TransactionSource.SYSTEM;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatSigned(type: TransactionType | IngestEventInput["type"], amountMinor: string, currency: string): string {
  const sign = type === "EXPENSE" ? "−" : "+";
  return `${sign}${formatPlain(BigInt(amountMinor), currency)}`;
}

function formatPlain(amountMinor: bigint, currency: string): string {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "−" : ""}${whole}.${fraction} ${currency.toUpperCase()}`;
}

export class IngestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestValidationError";
  }
}

export class IngestRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestRejectedError";
  }
}
