import {
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { absMinor } from "../finance/money.js";
import {
  assertAccountCurrency,
  computeAccountBalance,
  getAccountForUser,
  resolveDefaultAccount,
} from "./accounts.js";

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
};

export async function createExpenseOrIncome(input: CreateExpenseIncomeInput) {
  if (input.amountMinor <= 0n) {
    throw new Error("Сумма должна быть больше нуля");
  }

  const currency = input.currency.toUpperCase();
  const account = input.accountId
    ? await getAccountForUser(input.userId, input.accountId)
    : await resolveDefaultAccount(input.userId, currency);

  if (!account) {
    throw new Error("Сначала создайте счёт (/accounts)");
  }
  assertAccountCurrency(account.currency, currency);

  const occurredAt = input.occurredAt ?? new Date();
  const signed =
    input.type === "EXPENSE" ? -absMinor(input.amountMinor) : absMinor(input.amountMinor);

  const result = await prisma.$transaction(async (tx) => {
    const transaction = await tx.transaction.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        categoryId: input.categoryId,
        type: input.type as TransactionType,
        status: TransactionStatus.POSTED,
        amountMinor: absMinor(input.amountMinor),
        currency,
        merchantText: input.merchantText,
        notes: input.notes,
        source: TransactionSource.MANUAL,
        occurredAt,
      },
    });

    await tx.ledgerEntry.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        transactionId: transaction.id,
        amountMinor: signed,
        currency,
      },
    });

    await tx.account.update({
      where: { id: account.id },
      data: {
        accuracyStatus:
          account.accuracyStatus === "UNKNOWN" ? "ESTIMATED" : account.accuracyStatus === "VERIFIED" ? "ESTIMATED" : account.accuracyStatus,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: `transaction.${input.type.toLowerCase()}`,
        entityType: "Transaction",
        entityId: transaction.id,
        metadata: {
          amountMinor: absMinor(input.amountMinor).toString(),
          currency,
          accountId: account.id,
        },
      },
    });

    return transaction;
  });

  const balance = await computeAccountBalance(input.userId, account.id);
  return { transaction: result, account, balance };
}

export async function listRecentTransactions(userId: string, limit = 10) {
  return prisma.transaction.findMany({
    where: { userId },
    orderBy: { occurredAt: "desc" },
    take: limit,
    include: {
      account: true,
      category: true,
    },
  });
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
    categories.find((c) => c.name.toLowerCase() === normalized) ??
    categories.find((c) => c.slug === normalized) ??
    categories.find((c) => c.name.toLowerCase().includes(normalized)) ??
    null
  );
}

export async function updateTransactionCategory(
  userId: string,
  transactionId: string,
  categoryId: string,
) {
  const tx = await prisma.transaction.findFirst({
    where: { id: transactionId, userId },
  });
  if (!tx) throw new Error("Операция не найдена");

  return prisma.transaction.update({
    where: { id: transactionId },
    data: { categoryId },
    include: { category: true, account: true },
  });
}
