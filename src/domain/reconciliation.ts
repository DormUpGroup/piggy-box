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
  asOf?: Date;
  note?: string;
}) {
  const asOf = input.asOf ?? new Date();
  const account = await getAccountForUser(input.userId, input.accountId);
  if (account.fundingAccountId) {
    throw new Error("Сверяйте банковский счёт. Привязанная карта не хранит отдельный остаток");
  }

  return prisma.$transaction(async (tx) => {
    const estimated = await computeAccountBalance(input.userId, account.id, asOf);
    const delta = input.actualMinor - estimated.amountMinor;

    const [pendingCount, laterCount] = await Promise.all([
      tx.transaction.count({
        where: {
          userId: input.userId,
          accountId: account.id,
          status: TransactionStatus.PENDING,
          occurredAt: { lte: asOf },
        },
      }),
      tx.transaction.count({
        where: {
          userId: input.userId,
          accountId: account.id,
          status: TransactionStatus.POSTED,
          occurredAt: { gt: asOf },
        },
      }),
    ]);

    const reconciliation = await tx.reconciliation.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        asOf,
        estimatedMinor: estimated.amountMinor,
        actualMinor: input.actualMinor,
        deltaMinor: delta,
        status: delta === 0n ? ReconciliationStatus.RESOLVED : ReconciliationStatus.OPEN,
        note: input.note,
        resolvedAt: delta === 0n ? new Date() : null,
      },
    });

    if (delta === 0n) {
      await tx.balanceSnapshot.create({
        data: {
          userId: input.userId,
          accountId: account.id,
          amountMinor: input.actualMinor,
          currency: account.currency,
          asOf,
          source: SnapshotSource.USER_RECONCILE,
          note: "Сверка без расхождения",
        },
      });
      await tx.account.update({
        where: { id: account.id },
        data: {
          accuracyStatus:
            laterCount > 0
              ? BalanceAccuracyStatus.ESTIMATED
              : BalanceAccuracyStatus.VERIFIED,
          lastReconciledAt: asOf,
        },
      });
    } else {
      await tx.account.update({
        where: { id: account.id },
        data: { accuracyStatus: BalanceAccuracyStatus.DISCREPANCY },
      });
    }

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "reconciliation.start",
        entityType: "Reconciliation",
        entityId: reconciliation.id,
        metadata: {
          asOf: asOf.toISOString(),
          estimatedMinor: estimated.amountMinor.toString(),
          actualMinor: input.actualMinor.toString(),
          deltaMinor: delta.toString(),
          pendingCount,
          laterCount,
        },
      },
    });

    return {
      reconciliation,
      account,
      estimatedMinor: estimated.amountMinor,
      actualMinor: input.actualMinor,
      deltaMinor: delta,
      asOf,
      pendingCount,
      laterCount,
    };
  });
}

/**
 * Confirmed adjustment adds a ledger entry and a snapshot.
 * It does not change the opening snapshot or older ledger rows.
 * The adjustment is stamped at the reconciliation instant so the new
 * snapshot does not count that same entry a second time.
 */
export async function confirmAdjustment(input: {
  userId: string;
  reconciliationId: string;
  reason?: string;
}) {
  const reason = input.reason?.trim() || "Подтверждённая корректировка";

  const result = await prisma.$transaction(async (tx) => {
    const reconciliation = await tx.reconciliation.findFirst({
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
    const delta = reconciliation.deltaMinor;
    const asOf = reconciliation.asOf;

    const transaction = await tx.transaction.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        type: TransactionType.ADJUSTMENT,
        status: TransactionStatus.POSTED,
        amountMinor: delta < 0n ? -delta : delta,
        currency: account.currency,
        notes: reason,
        source: TransactionSource.SYSTEM,
        occurredAt: asOf,
      },
    });

    await tx.ledgerEntry.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        transactionId: transaction.id,
        amountMinor: delta,
        currency: account.currency,
        effectiveAt: asOf,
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
        note: reason,
      },
    });

    await tx.balanceSnapshot.create({
      data: {
        userId: input.userId,
        accountId: account.id,
        amountMinor: reconciliation.actualMinor,
        currency: account.currency,
        asOf,
        source: SnapshotSource.USER_RECONCILE,
        note: "После корректировки",
      },
    });

    const laterCount = await tx.ledgerEntry.count({
      where: {
        accountId: account.id,
        effectiveAt: { gt: asOf },
      },
    });

    await tx.reconciliation.update({
      where: { id: reconciliation.id },
      data: {
        status: ReconciliationStatus.RESOLVED,
        resolvedAt: new Date(),
        note: reason,
      },
    });

    await tx.account.update({
      where: { id: account.id },
      data: {
        accuracyStatus:
          laterCount > 0
            ? BalanceAccuracyStatus.ESTIMATED
            : BalanceAccuracyStatus.VERIFIED,
        lastReconciledAt: asOf,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "reconciliation.adjust",
        entityType: "Reconciliation",
        entityId: reconciliation.id,
        metadata: {
          reason,
          deltaMinor: delta.toString(),
          actualMinor: reconciliation.actualMinor.toString(),
          asOf: asOf.toISOString(),
        },
      },
    });

    return { transaction, account, reconciliation };
  });

  const balance = await computeAccountBalance(input.userId, result.account.id);
  return { ...result, balance };
}

export async function dismissReconciliation(userId: string, reconciliationId: string) {
  return prisma.$transaction(async (tx) => {
    const reconciliation = await tx.reconciliation.findFirst({
      where: { id: reconciliationId, userId },
    });
    if (!reconciliation) throw new Error("Сверка не найдена");
    if (reconciliation.status !== ReconciliationStatus.OPEN) {
      throw new Error("Сверка уже закрыта");
    }

    const updated = await tx.reconciliation.update({
      where: { id: reconciliationId },
      data: {
        status: ReconciliationStatus.DISMISSED,
        resolvedAt: new Date(),
      },
    });

    await tx.auditLog.create({
      data: {
        userId,
        action: "reconciliation.dismiss",
        entityType: "Reconciliation",
        entityId: reconciliationId,
        metadata: { deltaMinor: reconciliation.deltaMinor.toString() },
      },
    });

    return updated;
  });
}
