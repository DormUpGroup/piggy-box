import type { BalanceAccuracyStatus } from "@prisma/client";

export type SnapshotInput = {
  amountMinor: bigint;
  asOf: Date;
};

export type LedgerInput = {
  amountMinor: bigint;
  createdAt: Date;
};

export type ComputedBalance = {
  amountMinor: bigint;
  accuracyStatus: BalanceAccuracyStatus;
  snapshotAsOf: Date | null;
  hasSnapshot: boolean;
};

/**
 * Deterministic balance: last verified snapshot + ledger entries after snapshot.asOf.
 * If no snapshot exists, sum of all ledger entries (Unknown / Estimated).
 */
export function computeBalanceFromLedger(
  snapshot: SnapshotInput | null,
  entries: LedgerInput[],
  options?: { discrepancy?: boolean },
): ComputedBalance {
  if (options?.discrepancy) {
    const base = snapshot
      ? snapshot.amountMinor + sumAfter(entries, snapshot.asOf)
      : sumAll(entries);
    return {
      amountMinor: base,
      accuracyStatus: "DISCREPANCY",
      snapshotAsOf: snapshot?.asOf ?? null,
      hasSnapshot: Boolean(snapshot),
    };
  }

  if (!snapshot) {
    return {
      amountMinor: sumAll(entries),
      accuracyStatus: entries.length === 0 ? "UNKNOWN" : "ESTIMATED",
      snapshotAsOf: null,
      hasSnapshot: false,
    };
  }

  const delta = sumAfter(entries, snapshot.asOf);
  const hasLaterEntries = entries.some((e) => e.createdAt > snapshot.asOf);

  return {
    amountMinor: snapshot.amountMinor + delta,
    accuracyStatus: hasLaterEntries ? "ESTIMATED" : "VERIFIED",
    snapshotAsOf: snapshot.asOf,
    hasSnapshot: true,
  };
}

function sumAll(entries: LedgerInput[]): bigint {
  return entries.reduce((acc, e) => acc + e.amountMinor, 0n);
}

function sumAfter(entries: LedgerInput[], asOf: Date): bigint {
  return entries
    .filter((e) => e.createdAt > asOf)
    .reduce((acc, e) => acc + e.amountMinor, 0n);
}

export function accuracyEmoji(status: BalanceAccuracyStatus): string {
  switch (status) {
    case "VERIFIED":
      return "✅";
    case "ESTIMATED":
      return "🕒";
    case "DISCREPANCY":
      return "⚠️";
    case "UNKNOWN":
    default:
      return "❓";
  }
}

export function accuracyLabel(status: BalanceAccuracyStatus): string {
  switch (status) {
    case "VERIFIED":
      return "Сверен";
    case "ESTIMATED":
      return "Расчётный";
    case "DISCREPANCY":
      return "Требует сверки";
    case "UNKNOWN":
    default:
      return "Неизвестно";
  }
}

/** Expense/income reports exclude transfers and adjustments. */
export function isReportableSpendType(type: string): boolean {
  return type === "EXPENSE" || type === "REFUND";
}

export function isReportableIncomeType(type: string): boolean {
  return type === "INCOME";
}

export function isConsumerSpendType(type: string): boolean {
  return type === "EXPENSE";
}
