import {
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { absMinor, assertSameCurrency } from "../finance/money.js";
import { computeAccountBalance, getAccountForUser } from "./accounts.js";
import { refreshAccuracy } from "./ledger.js";

export async function createTransfer(input: {
  userId: string;
  fromAccountId: string;
  toAccountId: string;
  amountMinor: bigint;
  notes?: string;
  occurredAt?: Date;
}) {
  if (input.fromAccountId === input.toAccountId) {
    throw new Error("Нельзя перевести на тот же счёт");
  }
  if (input.amountMinor <= 0n) {
    throw new Error("Сумма должна быть больше нуля");
  }

  const [from, to] = await Promise.all([
    getAccountForUser(input.userId, input.fromAccountId),
    getAccountForUser(input.userId, input.toAccountId),
  ]);

  if (from.fundingAccountId || to.fundingAccountId) {
    throw new Error(
      "Привязанная карта не хранит свой баланс. Переводите между счетами, с которых она списывается",
    );
  }

  assertSameCurrency(from.currency, to.currency);

  const amount = absMinor(input.amountMinor);
  const occurredAt = input.occurredAt ?? new Date();
  const currency = from.currency;

  const transferCategory = await prisma.category.findFirst({
    where: { slug: "transfers", isSystem: true },
  });

  const transaction = await prisma.$transaction(async (tx) => {
    const created = await tx.transaction.create({
      data: {
        userId: input.userId,
        accountId: from.id,
        counterpartyAccountId: to.id,
        categoryId: transferCategory?.id,
        type: TransactionType.TRANSFER,
        status: TransactionStatus.POSTED,
        amountMinor: amount,
        currency,
        notes: input.notes,
        source: TransactionSource.MANUAL,
        occurredAt,
      },
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          userId: input.userId,
          accountId: from.id,
          transactionId: created.id,
          amountMinor: -amount,
          currency,
          effectiveAt: occurredAt,
        },
        {
          userId: input.userId,
          accountId: to.id,
          transactionId: created.id,
          amountMinor: amount,
          currency,
          effectiveAt: occurredAt,
        },
      ],
    });

    await refreshAccuracy(tx, from.id, occurredAt);
    await refreshAccuracy(tx, to.id, occurredAt);

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "transaction.transfer",
        entityType: "Transaction",
        entityId: created.id,
        metadata: {
          fromAccountId: from.id,
          toAccountId: to.id,
          amountMinor: amount.toString(),
          currency,
        },
      },
    });

    return created;
  });

  const [fromBalance, toBalance] = await Promise.all([
    computeAccountBalance(input.userId, from.id),
    computeAccountBalance(input.userId, to.id),
  ]);

  return { transaction, from, to, fromBalance, toBalance };
}
