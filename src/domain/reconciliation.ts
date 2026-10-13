import {
  BalanceAccuracyStatus,
  ReconciliationStatus,
  SnapshotSource,
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { computeAccountBalance, getAccountForUser } from "./accounts.js";

export async function startReconciliation(input: {
  userId: string;
  accountId: string;
  actualMinor: bigint;
  note?: string;
}) {
  const account = await getAccountForUser(input.userId, input.accountId);
  const estimated = await computeAccountBalance(input.userId, account.id);
  const delta = input.actualMinor - estimated.amountMinor;

  const reconciliation = await prisma.reconciliation.create({
    data: {
      userId: input.userId,
      accountId: account.id,
      estimatedMinor: estimated.amountMinor,
      actualMinor: input.actualMinor,
      deltaMinor: delta,
      status: delta === 0n ? ReconciliationStatus.RESOLVED : ReconciliationStatus.OPEN,
      note: input.note,
      resolvedAt: delta === 0n ? new Date() : null,
    },
  });

  if (delta === 0n) {
    const now = new Date();
    await prisma.$transaction([
      prisma.balanceSnapshot.create({
        data: {
          userId: input.userId,
          accountId: account.id,
          amountMinor: input.actualMinor,
          currency: account.currency,
          asOf: now,
          source: SnapshotSource.USER_RECONCILE,
          note: "Сверка без расхождения",
        },
      }),
      prisma.account.update({
        where: { id: account.id },
        data: { accuracyStatus: BalanceAccuracyStatus.VERIFIED },
      }),
    ]);
  } else {
    await prisma.account.update({
      where: { id: account.id },
      data: { accuracyStatus: BalanceAccuracyStatus.DISCREPANCY },
    });
  }

  return {
    reconciliation,
    account,
    estimatedMinor: estimated.amountMinor,
    actualMinor: input.actualMinor,
    deltaMinor: delta,
  };
}

/**
 * Apply a confirmed adjustment: creates ADJUSTMENT transaction + ledger + snapshot.
 * Never auto-called without user confirmation.
 */
export async function confirmAdjustment(input: {
  userId: string;
  reconciliationId: string;
}) {
  const reconciliation = await prisma.reconciliation.findFirst({
    where: { id: input.reconciliationId, userId: input.userId },
  });
  if (!reconciliation) throw new Error("Сверка не найдена");
  if (reconciliation.status !== ReconciliationStatus.OPEN) {
    throw new Error("Сверка уже закрыта");
  }
  if (reconciliation.deltaMinor === 0n) {
    throw new Error("Корректировка не нужна");
  }

  const account = await getAccountForUser(input.userId, reconciliation.accountId);
  const now = new Date();
  const delta = reconciliation.deltaMinor;

  const result = await prisma.$transaction(async (tx) => {
    const transaction = await tx.transaction.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        type: TransactionType.ADJUSTMENT,
        status: TransactionStatus.POSTED,
        amountMinor: delta < 0n ? -delta : delta,
        currency: account.currency,
        notes: `Корректировка сверки ${reconciliation.id}`,
        source: TransactionSource.SYSTEM,
        occurredAt: now,
      },
    });

    await tx.ledgerEntry.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        transactionId: transaction.id,
        amountMinor: delta,
        currency: account.currency,
      },
    });

    await tx.balanceAdjustment.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        reconciliationId: reconciliation.id,
        transactionId: transaction.id,
        amountMinor: delta,
        currency: account.currency,
        note: "Подтверждённая корректировка",
      },
    });

    await tx.balanceSnapshot.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        amountMinor: reconciliation.actualMinor,
        currency: account.currency,
        asOf: now,
        source: SnapshotSource.USER_RECONCILE,
        note: "После корректировки",
      },
    });

    await tx.reconciliation.update({
      where: { id: reconciliation.id },
      data: {
        status: ReconciliationStatus.RESOLVED,
        resolvedAt: now,
      },
    });

    await tx.account.update({
      where: { id: account.id },
      data: { accuracyStatus: BalanceAccuracyStatus.VERIFIED },
    });

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "reconciliation.adjust",
        entityType: "Reconciliation",
        entityId: reconciliation.id,
        metadata: {
          deltaMinor: delta.toString(),
          actualMinor: reconciliation.actualMinor.toString(),
        },
      },
    });

    return transaction;
  });

  const balance = await computeAccountBalance(input.userId, account.id);
  return { transaction: result, account, balance, reconciliation };
}

export async function dismissReconciliation(userId: string, reconciliationId: string) {
  const reconciliation = await prisma.reconciliation.findFirst({
    where: { id: reconciliationId, userId },
  });
  if (!reconciliation) throw new Error("Сверка не найдена");

  return prisma.reconciliation.update({
    where: { id: reconciliationId },
    data: {
      status: ReconciliationStatus.DISMISSED,
      resolvedAt: new Date(),
    },
  });
}
