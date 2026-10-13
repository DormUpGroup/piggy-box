import { timingSafeEqual } from "node:crypto";
import {
  IngestSource,
  Prisma,
  SourceEventStatus,
  TransactionSource,
  TransactionType,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { normalizeMerchantName } from "../finance/posting.js";
import { computeAccountBalance } from "./accounts.js";
import { createExpenseOrIncome } from "./transactions.js";

const ingestSources = ["MOCK", "APPLE_SHORTCUT", "ANDROID_NOTIFICATION", "BANK_STATEMENT"] as const;

export const ingestEventSchema = z.object({
  source: z.enum(ingestSources),
  externalId: z.string().trim().min(1).max(200),
  accountKey: z.string().trim().min(1).max(120),
  type: z.enum(["EXPENSE", "INCOME", "REFUND"]),
  amountMinor: z.string().regex(/^[1-9]\d*$/),
  currency: z.string().trim().length(3),
  merchant: z.string().trim().min(1).max(200).optional(),
  occurredAt: z.string().datetime().optional(),
  telegramUserId: z.string().regex(/^\d+$/),
  relatedExternalId: z.string().trim().min(1).max(200).optional(),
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
    return {
      status: SourceEventStatus.DUPLICATE,
      httpStatus: 200,
      eventId: existing.id,
      transactionId: existing.transactionId,
      balanceMinor: null,
      reviewReason: existing.reviewReason,
      replay: true,
    };
  }

  const reviewReason = await reviewReasonFor(user.id, input);
  if (reviewReason) {
    const event = await createSourceEvent({
      userId: user.id,
      source,
      externalId: input.externalId,
      payload: input as Prisma.InputJsonValue,
      status: SourceEventStatus.NEEDS_REVIEW,
      reviewReason,
    });
    if (event.replay) {
      return replayResult(event.event);
    }
    return {
      status: SourceEventStatus.NEEDS_REVIEW,
      httpStatus: 202,
      eventId: event.event.id,
      transactionId: null,
      balanceMinor: null,
      reviewReason,
      replay: false,
    };
  }

  const account = await prisma.accountSourceMap.findUniqueOrThrow({
    where: {
      userId_source_externalKey: {
        userId: user.id,
        source,
        externalKey: input.accountKey,
      },
    },
  });

  const relatedTransactionId = input.relatedExternalId
    ? (
        await prisma.transaction.findFirst({
          where: {
            userId: user.id,
            source: transactionSourceFor(source),
            externalId: input.relatedExternalId,
          },
        })
      )?.id
    : undefined;

  const categoryId = input.merchant
    ? await classifyMerchant(user.id, input.merchant)
    : undefined;

  const posted = await createExpenseOrIncome({
    userId: user.id,
    accountId: account.accountId,
    type: input.type,
    amountMinor: BigInt(input.amountMinor),
    currency: input.currency,
    merchantText: input.merchant,
    categoryId,
    occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
    externalId: input.externalId,
    source: transactionSourceFor(source),
    ...(relatedTransactionId ? { relatedTransactionId } : {}),
  });

  const event = await createSourceEvent({
    userId: user.id,
    source,
    externalId: input.externalId,
    payload: input as Prisma.InputJsonValue,
    status: posted.idempotentReplay ? SourceEventStatus.DUPLICATE : SourceEventStatus.POSTED,
    transactionId: posted.transaction.id,
  });
  if (event.replay) {
    return replayResult(event.event);
  }

  if (!posted.idempotentReplay) {
    const balance = await computeAccountBalance(user.id, posted.account.id);
    await notify({
      telegramUserId: telegramId,
      text: [
        "🐷 <b>Piggy Box</b>",
        "",
        `${escapeHtml(input.merchant ?? "Операция")}`,
        `<b>${formatSigned(input.type, input.amountMinor, input.currency)}</b>`,
        escapeHtml(posted.account.name),
        `Остаток: <b>${formatPlain(balance.amountMinor, input.currency)}</b>`,
      ].join("\n"),
    });
  }

  return {
    status: posted.idempotentReplay ? SourceEventStatus.DUPLICATE : SourceEventStatus.POSTED,
    httpStatus: posted.idempotentReplay ? 200 : 201,
    eventId: event.event.id,
    transactionId: posted.transaction.id,
    balanceMinor: posted.balance.amountMinor.toString(),
    reviewReason: null,
    replay: posted.idempotentReplay,
  };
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

function replayResult(event: {
  id: string;
  transactionId: string | null;
  reviewReason: string | null;
}): IngestResult {
  return {
    status: SourceEventStatus.DUPLICATE,
    httpStatus: 200,
    eventId: event.id,
    transactionId: event.transactionId,
    balanceMinor: null,
    reviewReason: event.reviewReason,
    replay: true,
  };
}

async function reviewReasonFor(userId: string, input: IngestEventInput): Promise<string | null> {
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
