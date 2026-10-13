import {
  Prisma,
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { absMinor } from "../finance/money.js";
import {
  externalIdempotencyKey,
  ledgerActionForExisting,
  normalizeMerchantName,
  signedLedgerAmount,
} from "../finance/posting.js";
import {
  assertAccountCurrency,
  computeAccountBalance,
  getAccountForUser,
  resolveDefaultAccount,
  resolvePostingAccount,
} from "./accounts.js";
import { refreshAccuracy } from "./ledger.js";

export type CreateExpenseIncomeInput = {
  userId: string;
  accountId?: string;
  type: "EXPENSE" | "INCOME" | "REFUND";
  amountMinor: bigint;
  currency: string;
  categoryId?: string;
  merchantText?: string;
  notes?: string;
  occurredAt?: Date;
  status?: "PENDING" | "POSTED";
  externalId?: string;
  source?: TransactionSource;
  relatedTransactionId?: string;
};

export async function createExpenseOrIncome(input: CreateExpenseIncomeInput) {
  if (input.amountMinor <= 0n) {
    throw new Error("Сумма должна быть больше нуля");
  }

  const currency = input.currency.toUpperCase();
  const source = input.source ?? TransactionSource.MANUAL;
  const status = input.status ?? TransactionStatus.POSTED;
  const externalId = externalIdempotencyKey(input.externalId);

  if (externalId) {
    const existing = await findByExternalId(source, externalId);
    if (existing) {
      if (existing.userId !== input.userId) {
        throw new Error("Внешний идентификатор уже использован");
      }
      const balance = await computeAccountBalance(input.userId, existing.accountId);
      const account = await getAccountForUser(input.userId, existing.accountId);
      return { transaction: existing, account, balance, idempotentReplay: true };
    }
  }

  if (input.type === "REFUND" && !input.relatedTransactionId) {
    throw new Error("Укажите исходный расход для возврата");
  }

  const selected = input.accountId
    ? await resolvePostingAccount(input.userId, input.accountId)
    : await resolveDefaultAccount(input.userId, currency);

  if (!selected) {
    throw new Error("Сначала создайте счёт (/accounts)");
  }
  assertAccountCurrency(selected.currency, currency);

  const occurredAt = input.occurredAt ?? new Date();
  const amount = absMinor(input.amountMinor);

  try {
    const transaction = await prisma.$transaction(async (tx) => {
      if (input.type === "REFUND" && input.relatedTransactionId) {
        await assertRefundFits(tx, {
          userId: input.userId,
          relatedTransactionId: input.relatedTransactionId,
          amountMinor: amount,
          currency,
          accountId: selected.id,
        });
      }

      const merchantId = input.merchantText?.trim()
        ? await upsertMerchant(tx, input.userId, input.merchantText)
        : undefined;

      const created = await tx.transaction.create({
        data: {
          userId: input.userId,
          accountId: selected.id,
          categoryId: input.categoryId,
          merchantId,
          type: input.type,
          status,
          amountMinor: amount,
          currency,
          merchantText: input.merchantText?.trim() || null,
          notes: input.notes,
          source,
          externalId,
          relatedTransactionId: input.relatedTransactionId,
          occurredAt,
        },
      });

      if (status === TransactionStatus.POSTED) {
        await tx.ledgerEntry.create({
          data: {
            userId: input.userId,
            accountId: selected.id,
            transactionId: created.id,
            amountMinor: signedLedgerAmount(input.type, amount),
            currency,
            effectiveAt: occurredAt,
          },
        });
        await refreshAccuracy(tx, selected.id, occurredAt);
      }

      await tx.auditLog.create({
        data: {
          userId: input.userId,
          action: `transaction.${input.type.toLowerCase()}`,
          entityType: "Transaction",
          entityId: created.id,
          metadata: {
            amountMinor: amount.toString(),
            currency,
            accountId: selected.id,
            status,
            externalId,
            relatedTransactionId: input.relatedTransactionId ?? null,
          },
        },
      });

      return created;
    });

    const balance = await computeAccountBalance(input.userId, selected.id);
    return { transaction, account: selected, balance, idempotentReplay: false };
  } catch (error) {
    if (externalId && isUniqueViolation(error)) {
      const existing = await findByExternalId(source, externalId);
      if (existing && existing.userId === input.userId) {
        const balance = await computeAccountBalance(input.userId, existing.accountId);
        const account = await getAccountForUser(input.userId, existing.accountId);
        return { transaction: existing, account, balance, idempotentReplay: true };
      }
    }
    throw error;
  }
}

export async function postPendingTransaction(userId: string, transactionId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" = ${transactionId} AND "userId" = ${userId} FOR UPDATE`;

    const transaction = await tx.transaction.findFirst({
      where: { id: transactionId, userId },
      include: { ledgerEntries: true },
    });
    if (!transaction) throw new Error("Операция не найдена");
    if (transaction.type === TransactionType.TRANSFER) {
      throw new Error("Перевод проводится сразу двумя проводками");
    }
    if (
      transaction.status === TransactionStatus.REVERSED ||
      transaction.status === TransactionStatus.REFUNDED
    ) {
      throw new Error("Эту операцию уже нельзя провести");
    }

    const existingLegs = await tx.ledgerEntry.count({
      where: { transactionId: transaction.id, accountId: transaction.accountId },
    });
    if (ledgerActionForExisting(existingLegs) === "skip") {
      return { transaction, createdLedger: false as const };
    }

    try {
      await tx.ledgerEntry.create({
        data: {
          userId,
          accountId: transaction.accountId,
          transactionId: transaction.id,
          amountMinor: signedLedgerAmount(transaction.type, transaction.amountMinor),
          currency: transaction.currency,
          effectiveAt: transaction.occurredAt,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { transaction, createdLedger: false as const };
      }
      throw error;
    }

    const updated = await tx.transaction.update({
      where: { id: transaction.id },
      data: { status: TransactionStatus.POSTED },
    });

    await refreshAccuracy(tx, transaction.accountId, transaction.occurredAt);
    await tx.auditLog.create({
      data: {
        userId,
        action: "transaction.post",
        entityType: "Transaction",
        entityId: transaction.id,
        metadata: { amountMinor: transaction.amountMinor.toString() },
      },
    });

    return { transaction: updated, createdLedger: true as const };
  });
}

export async function correctTransaction(input: {
  userId: string;
  transactionId: string;
  reason: string;
  amountMinor?: bigint;
  accountId?: string;
  occurredAt?: Date;
}) {
  const reason = input.reason.trim();
  if (!reason) throw new Error("Укажите причину исправления");

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" = ${input.transactionId} AND "userId" = ${input.userId} FOR UPDATE`;

    const original = await tx.transaction.findFirst({
      where: { id: input.transactionId, userId: input.userId },
      include: { ledgerEntries: true },
    });
    if (!original) throw new Error("Операция не найдена");
    if (original.status === TransactionStatus.REVERSED) {
      throw new Error("Операция уже исправлена");
    }
    if (
      original.type === TransactionType.TRANSFER ||
      original.type === TransactionType.ADJUSTMENT
    ) {
      throw new Error("Этот тип не переписывается. Добавьте сверку или новый перевод");
    }

    const nextAmount = input.amountMinor ?? original.amountMinor;
    if (nextAmount <= 0n) throw new Error("Сумма должна быть больше нуля");
    const nextAccountId = input.accountId ?? original.accountId;
    const nextOccurredAt = input.occurredAt ?? original.occurredAt;
    if (
      nextAmount === original.amountMinor &&
      nextAccountId === original.accountId &&
      nextOccurredAt.getTime() === original.occurredAt.getTime()
    ) {
      throw new Error("Нет изменений в сумме, счёте или дате");
    }

    if (nextAccountId !== original.accountId) {
      const nextAccount = await tx.account.findFirst({
        where: { id: nextAccountId, userId: input.userId, isArchived: false },
      });
      if (!nextAccount) throw new Error("Счёт не найден");
      assertAccountCurrency(nextAccount.currency, original.currency);
      if (nextAccount.fundingAccountId) {
        throw new Error("Проведите операцию на счёте, к которому привязана карта");
      }
    }

    if (original.status === TransactionStatus.POSTED) {
      const latestSnapshot = await tx.balanceSnapshot.findFirst({
        where: { accountId: original.accountId },
        orderBy: { asOf: "desc" },
      });
      const closed =
        latestSnapshot !== null &&
        (original.occurredAt.getTime() <= latestSnapshot.asOf.getTime() ||
          original.ledgerEntries.some(
            (entry) => entry.effectiveAt.getTime() <= latestSnapshot.asOf.getTime(),
          ));
      if (closed) {
        throw new Error(
          "Операция не новее последней сверки. История до снимка не переписывается",
        );
      }
    }

    await tx.transaction.update({
      where: { id: original.id },
      data: { status: TransactionStatus.REVERSED },
    });

    let reversalId: string | null = null;
    if (original.ledgerEntries.length > 0) {
      const reversal = await tx.transaction.create({
        data: {
          userId: input.userId,
          accountId: original.accountId,
          type: TransactionType.ADJUSTMENT,
          status: TransactionStatus.POSTED,
          amountMinor: original.amountMinor,
          currency: original.currency,
          merchantText: original.merchantText,
          notes: reason,
          source: TransactionSource.SYSTEM,
          relatedTransactionId: original.id,
          occurredAt: original.occurredAt,
        },
      });
      reversalId = reversal.id;
      await tx.ledgerEntry.createMany({
        data: original.ledgerEntries.map((entry) => ({
          userId: input.userId,
          accountId: entry.accountId,
          transactionId: reversal.id,
          amountMinor: -entry.amountMinor,
          currency: entry.currency,
          effectiveAt: entry.effectiveAt,
        })),
      });
      await refreshAccuracy(tx, original.accountId, original.occurredAt);
    }

    const posted = original.status === TransactionStatus.POSTED;
    const replacement = await tx.transaction.create({
      data: {
        userId: input.userId,
        accountId: nextAccountId,
        categoryId: original.categoryId,
        merchantId: original.merchantId,
        type: original.type,
        status: posted ? TransactionStatus.POSTED : TransactionStatus.PENDING,
        amountMinor: nextAmount,
        currency: original.currency,
        merchantText: original.merchantText,
        notes: reason,
        source: original.source,
        relatedTransactionId: original.id,
        occurredAt: nextOccurredAt,
      },
    });

    if (posted) {
      await tx.ledgerEntry.create({
        data: {
          userId: input.userId,
          accountId: nextAccountId,
          transactionId: replacement.id,
          amountMinor: signedLedgerAmount(original.type, nextAmount),
          currency: original.currency,
          effectiveAt: nextOccurredAt,
        },
      });
      await refreshAccuracy(tx, nextAccountId, nextOccurredAt);
    }

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "transaction.correct",
        entityType: "Transaction",
        entityId: original.id,
        metadata: {
          reason,
          reversalId,
          replacementId: replacement.id,
          previousAmountMinor: original.amountMinor.toString(),
          amountMinor: nextAmount.toString(),
          previousAccountId: original.accountId,
          accountId: nextAccountId,
        },
      },
    });

    return { originalId: original.id, reversalId, replacement };
  });
}

export type TransactionListFilter = {
  accountId?: string;
  type?: TransactionType;
  status?: TransactionStatus;
  currency?: string;
  from?: Date;
  to?: Date;
  limit?: number;
};

export async function listTransactions(userId: string, filter: TransactionListFilter = {}) {
  return prisma.transaction.findMany({
    where: {
      userId,
      ...(filter.accountId ? { accountId: filter.accountId } : {}),
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.currency ? { currency: filter.currency.toUpperCase() } : {}),
      ...(filter.from || filter.to
        ? {
            occurredAt: {
              ...(filter.from ? { gte: filter.from } : {}),
              ...(filter.to ? { lte: filter.to } : {}),
            },
          }
        : {}),
    },
    orderBy: { occurredAt: "desc" },
    take: filter.limit ?? 50,
    include: {
      account: true,
      category: true,
    },
  });
}

export async function listRecentTransactions(userId: string, limit = 10) {
  return listTransactions(userId, { limit });
}

export async function listCategories(userId: string) {
  return prisma.category.findMany({
    where: {
      OR: [{ userId: null, isSystem: true }, { userId }],
    },
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
  });
}

export async function findCategoryByHint(userId: string, hint: string) {
  const categories = await listCategories(userId);
  const normalized = hint.trim().toLowerCase();
  return (
    categories.find((category) => category.name.toLowerCase() === normalized) ??
    categories.find((category) => category.slug === normalized) ??
    categories.find((category) => category.name.toLowerCase().includes(normalized)) ??
    null
  );
}

export async function resolveRefundTarget(
  userId: string,
  amountMinor: bigint,
  currency: string,
): Promise<
  | { kind: "none" }
  | { kind: "many" }
  | { kind: "one"; transactionId: string }
> {
  const where = {
    userId,
    type: TransactionType.EXPENSE,
    status: TransactionStatus.POSTED,
    currency: currency.toUpperCase(),
    amountMinor: absMinor(amountMinor),
  };
  const count = await prisma.transaction.count({ where });
  if (count === 0) return { kind: "none" };
  if (count > 1) return { kind: "many" };
  const transaction = await prisma.transaction.findFirst({ where });
  if (!transaction) return { kind: "none" };
  return { kind: "one", transactionId: transaction.id };
}

export async function updateTransactionCategory(
  userId: string,
  transactionId: string,
  categoryId: string,
) {
  const transaction = await prisma.transaction.findFirst({
    where: { id: transactionId, userId },
  });
  if (!transaction) throw new Error("Операция не найдена");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.transaction.update({
      where: { id: transactionId },
      data: { categoryId },
      include: { category: true, account: true },
    });
    await tx.auditLog.create({
      data: {
        userId,
        action: "transaction.category",
        entityType: "Transaction",
        entityId: transactionId,
        metadata: {
          fromCategoryId: transaction.categoryId,
          toCategoryId: categoryId,
        },
      },
    });
    return updated;
  });
}

async function findByExternalId(source: TransactionSource, externalId: string) {
  return prisma.transaction.findUnique({
    where: { source_externalId: { source, externalId } },
  });
}

async function upsertMerchant(
  tx: Prisma.TransactionClient,
  userId: string,
  merchantText: string,
) {
  const name = merchantText.trim();
  const normalizedName = normalizeMerchantName(name);
  const merchant = await tx.merchant.upsert({
    where: { userId_normalizedName: { userId, normalizedName } },
    create: { userId, name, normalizedName },
    update: {},
  });
  return merchant.id;
}

async function assertRefundFits(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    relatedTransactionId: string;
    amountMinor: bigint;
    currency: string;
    accountId: string;
  },
) {
  const original = await tx.transaction.findFirst({
    where: { id: input.relatedTransactionId, userId: input.userId },
  });
  if (!original) throw new Error("Исходная операция не найдена");
  if (original.type !== TransactionType.EXPENSE || original.status !== TransactionStatus.POSTED) {
    throw new Error("Возврат привязывается к проведённому расходу");
  }
  assertAccountCurrency(original.currency, input.currency);
  if (original.accountId !== input.accountId) {
    throw new Error("Возврат проводится на том же счёте, что и расход");
  }

  const existing = await tx.transaction.aggregate({
    where: {
      userId: input.userId,
      relatedTransactionId: original.id,
      type: TransactionType.REFUND,
      status: { in: [TransactionStatus.POSTED, TransactionStatus.PENDING] },
    },
    _sum: { amountMinor: true },
  });
  const used = existing._sum.amountMinor ?? 0n;
  if (used + input.amountMinor > original.amountMinor) {
    throw new Error("Сумма возвратов больше исходного расхода");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
