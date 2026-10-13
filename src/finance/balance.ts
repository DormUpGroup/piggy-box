import type { BalanceAccuracyStatus } from "@prisma/client";

export type SnapshotInput = {
  amountMinor: bigint;
  asOf: Date;
  source?: "OPENING" | "USER_RECONCILE" | "STATEMENT" | "SYSTEM";
  /** When this snapshot row was stored. Distinguishes history already inside the figure from a later discovery. */
  recordedAt?: Date;
};

export type LedgerInput = {
  amountMinor: bigint;
  effectiveAt: Date;
  pending?: boolean;
  /** When this ledger row was stored. Absent means the entry was already known at the snapshot. */
  recordedAt?: Date;
};

export type ComputedBalance = {
  /** Posted ledger after the anchor snapshot. Pending is excluded. */
  amountMinor: bigint;
  pendingMinor: bigint;
  availableMinor: bigint;
  /** Bank figure from a reconciliation or statement snapshot, not a calculation. */
  confirmedMinor: bigint | null;
  confirmedAsOf: Date | null;
  accuracyStatus: BalanceAccuracyStatus;
  snapshotAsOf: Date | null;
  hasSnapshot: boolean;
};

const CONFIRMED_SOURCES = new Set(["USER_RECONCILE", "STATEMENT"]);

export function selectBalanceAnchor<T extends { asOf: Date }>(
  snapshots: T[],
  asOf: Date,
): T | null {
  let best: T | null = null;
  for (const snapshot of snapshots) {
    if (snapshot.asOf.getTime() > asOf.getTime()) continue;
    if (!best || snapshot.asOf.getTime() > best.asOf.getTime()) best = snapshot;
  }
  return best;
}

export function selectConfirmedSnapshot<
  T extends { asOf: Date; source?: string; amountMinor: bigint },
>(snapshots: T[], asOf: Date): T | null {
  let best: T | null = null;
  for (const snapshot of snapshots) {
    if (!snapshot.source || !CONFIRMED_SOURCES.has(snapshot.source)) continue;
    if (snapshot.asOf.getTime() > asOf.getTime()) continue;
    if (!best || snapshot.asOf.getTime() > best.asOf.getTime()) best = snapshot;
  }
  return best;
}

/**
 * Calculated balance at `asOf`: latest snapshot with snapshot.asOf <= T
 * plus posted ledger entries in (snapshot.asOf, T].
 * Pending entries change only the available balance.
 */
export function computeBalanceFromLedger(
  snapshot: SnapshotInput | null,
  entries: LedgerInput[],
  options?: {
    discrepancy?: boolean;
    asOf?: Date;
    confirmed?: { amountMinor: bigint; asOf: Date } | null;
  },
): ComputedBalance {
  const queryAsOf = options?.asOf ?? null;
  const posted = sumWindow(entries, snapshot, queryAsOf, false);
  const pending = sumWindow(entries, snapshot, queryAsOf, true);
  const calculated = (snapshot?.amountMinor ?? 0n) + posted;
  const confirmed = options?.confirmed ?? null;
  const hasLatePosted = entries.some(
    (entry) => !entry.pending && isLateArrival(entry, snapshot) && withinQuery(entry.effectiveAt, queryAsOf),
  );

  let accuracyStatus: BalanceAccuracyStatus;
  if (options?.discrepancy) {
    accuracyStatus = "DISCREPANCY";
  } else if (!snapshot) {
    accuracyStatus = entries.some(
      (entry) => !entry.pending && included(entry, null, queryAsOf, false),
    )
      ? "ESTIMATED"
      : "UNKNOWN";
  } else {
    const hasLaterPosted = entries.some(
      (entry) => !entry.pending && included(entry, snapshot, queryAsOf, false) && !isLateArrival(entry, snapshot),
    );
    accuracyStatus = hasLaterPosted || hasLatePosted ? "ESTIMATED" : "VERIFIED";
  }

  return {
    amountMinor: calculated,
    pendingMinor: pending,
    availableMinor: calculated + pending,
    confirmedMinor: confirmed?.amountMinor ?? null,
    confirmedAsOf: confirmed?.asOf ?? null,
    accuracyStatus,
    snapshotAsOf: snapshot?.asOf ?? null,
    hasSnapshot: Boolean(snapshot),
  };
}

export function groupAssetBalances<
  T extends { currency: string; amountMinor: bigint; countsAsAsset: boolean },
>(balances: T[]): Map<string, { totalMinor: bigint; accounts: T[] }> {
  const map = new Map<string, { totalMinor: bigint; accounts: T[] }>();
  for (const balance of balances) {
    const addition = balance.countsAsAsset ? balance.amountMinor : 0n;
    const existing = map.get(balance.currency);
    if (!existing) {
      map.set(balance.currency, { totalMinor: addition, accounts: [balance] });
    } else {
      existing.totalMinor += addition;
      existing.accounts.push(balance);
    }
  }
  return map;
}

export function nextAccuracyAfterPost(
  current: BalanceAccuracyStatus,
  latestSnapshotAsOf: Date | null,
  _effectiveAt: Date,
): BalanceAccuracyStatus {
  if (current === "DISCREPANCY") return "DISCREPANCY";
  // A row inserted now is not already inside the frozen snapshot, even when
  // its effective time is earlier or equal. Keeping VERIFIED would hide it.
  void latestSnapshotAsOf;
  return "ESTIMATED";
}

/**
 * An entry is a late arrival when it was stored after the anchor snapshot
 * but its effective time is at or before that snapshot. The snapshot figure
 * does not contain it. Entries without recordedAt stay "already included".
 */
export function isLateArrival(entry: LedgerInput, snapshot: SnapshotInput | null): boolean {
  if (!snapshot?.recordedAt || !entry.recordedAt || entry.pending) return false;
  return (
    entry.recordedAt.getTime() > snapshot.recordedAt.getTime() &&
    entry.effectiveAt.getTime() <= snapshot.asOf.getTime()
  );
}

function withinQuery(effectiveAt: Date, queryAsOf: Date | null): boolean {
  return !queryAsOf || effectiveAt.getTime() <= queryAsOf.getTime();
}

function included(
  entry: LedgerInput,
  snapshot: SnapshotInput | null,
  queryAsOf: Date | null,
  pending: boolean,
): boolean {
  if (Boolean(entry.pending) !== pending) return false;
  if (!withinQuery(entry.effectiveAt, queryAsOf)) return false;
  if (isLateArrival(entry, snapshot)) return true;
  if (snapshot && entry.effectiveAt.getTime() <= snapshot.asOf.getTime()) return false;
  return true;
}

function sumWindow(
  entries: LedgerInput[],
  snapshot: SnapshotInput | null,
  queryAsOf: Date | null,
  pending: boolean,
): bigint {
  return entries.reduce((acc, entry) => {
    if (!included(entry, snapshot, queryAsOf, pending)) return acc;
    return acc + entry.amountMinor;
  }, 0n);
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

/**
 * A calculated or opening figure is not a bank confirmation.
 * The verified mark is shown only when a reconciliation/statement snapshot
 * still matches the calculated balance.
 */
export function presentAccuracy(input: {
  accuracyStatus: BalanceAccuracyStatus;
  confirmedMinor: bigint | null;
  amountMinor: bigint;
}): { emoji: string; label: string; bankConfirmed: boolean } {
  if (input.accuracyStatus === "DISCREPANCY") {
    return { emoji: accuracyEmoji("DISCREPANCY"), label: accuracyLabel("DISCREPANCY"), bankConfirmed: false };
  }
  const bankConfirmed =
    input.accuracyStatus === "VERIFIED" &&
    input.confirmedMinor !== null &&
    input.confirmedMinor === input.amountMinor;
  if (bankConfirmed) {
    return { emoji: accuracyEmoji("VERIFIED"), label: accuracyLabel("VERIFIED"), bankConfirmed: true };
  }
  if (input.accuracyStatus === "UNKNOWN") {
    return { emoji: accuracyEmoji("UNKNOWN"), label: accuracyLabel("UNKNOWN"), bankConfirmed: false };
  }
  return { emoji: accuracyEmoji("ESTIMATED"), label: accuracyLabel("ESTIMATED"), bankConfirmed: false };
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
