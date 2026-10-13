import { TransactionType } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export type PeriodPreset = "today" | "week" | "month" | "custom";

export function resolvePeriod(
  preset: PeriodPreset,
  timezone: string,
  custom?: { from: Date; to: Date },
): { from: Date; to: Date; label: string } {
  if (preset === "custom" && custom) {
    return {
      from: custom.from,
      to: custom.to,
      label: `${formatDate(custom.from)} – ${formatDate(custom.to)}`,
    };
  }

  const now = new Date();
  const local = zonedParts(now, timezone);

  if (preset === "today") {
    const from = startOfLocalDay(local, timezone);
    return { from, to: now, label: formatDate(from) };
  }

  if (preset === "week") {
    const fromLocal = { ...local };
    // Monday-based week
    const day = local.weekday; // 1=Mon .. 7=Sun in en-GB
    const diff = day === 7 ? 6 : day - 1;
    const fromDate = new Date(Date.UTC(local.year, local.month - 1, local.day - diff));
    const from = startOfUtcCalendarDay(fromDate);
    return {
      from,
      to: now,
      label: `${formatDate(from)} – ${formatDate(now)}`,
    };
  }

  // month
  const from = new Date(Date.UTC(local.year, local.month - 1, 1, 0, 0, 0));
  return {
    from,
    to: now,
    label: `${pad(local.month)}.${local.year}`,
  };
}

function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: weekdayMap[get("weekday")] ?? 1,
  };
}

function startOfLocalDay(
  local: { year: number; month: number; day: number },
  _timezone: string,
): Date {
  // Approximate: treat calendar date as UTC midnight for period bounds.
  // Good enough for personal MVP; Phase 3 can use proper TZ offsets.
  return new Date(Date.UTC(local.year, local.month - 1, local.day, 0, 0, 0));
}

function startOfUtcCalendarDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function formatDate(d: Date): string {
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

export type SpendReport = {
  currency: string;
  totalMinor: bigint;
  operationCount: number;
  byCategory: Array<{
    categoryId: string | null;
    name: string;
    emoji: string;
    totalMinor: bigint;
    count: number;
  }>;
  periodLabel: string;
  from: Date;
  to: Date;
};

export async function buildSpendReport(input: {
  userId: string;
  from: Date;
  to: Date;
  periodLabel: string;
  categoryId?: string;
  accountId?: string;
  currency?: string;
}): Promise<SpendReport[]> {
  const transactions = await prisma.transaction.findMany({
    where: {
      userId: input.userId,
      occurredAt: { gte: input.from, lte: input.to },
      type: { in: [TransactionType.EXPENSE, TransactionType.REFUND] },
      status: { in: ["POSTED", "REFUNDED"] },
      ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {}),
      ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
    },
    include: { category: true },
  });

  const byCurrency = new Map<
    string,
    {
      totalMinor: bigint;
      operationCount: number;
      categories: Map<
        string,
        { categoryId: string | null; name: string; emoji: string; totalMinor: bigint; count: number }
      >;
    }
  >();

  for (const tx of transactions) {
    const signed =
      tx.type === TransactionType.REFUND ? -tx.amountMinor : tx.amountMinor;
    let bucket = byCurrency.get(tx.currency);
    if (!bucket) {
      bucket = { totalMinor: 0n, operationCount: 0, categories: new Map() };
      byCurrency.set(tx.currency, bucket);
    }
    bucket.totalMinor += signed;
    bucket.operationCount += 1;

    const key = tx.categoryId ?? "other";
    const existing = bucket.categories.get(key);
    if (!existing) {
      bucket.categories.set(key, {
        categoryId: tx.categoryId,
        name: tx.category?.name ?? "Прочее",
        emoji: tx.category?.emoji ?? "📦",
        totalMinor: signed,
        count: 1,
      });
    } else {
      existing.totalMinor += signed;
      existing.count += 1;
    }
  }

  const reports: SpendReport[] = [];
  for (const [currency, bucket] of byCurrency) {
    reports.push({
      currency,
      totalMinor: bucket.totalMinor,
      operationCount: bucket.operationCount,
      byCategory: [...bucket.categories.values()].sort((a, b) =>
        a.totalMinor > b.totalMinor ? -1 : 1,
      ),
      periodLabel: input.periodLabel,
      from: input.from,
      to: input.to,
    });
  }

  if (reports.length === 0) {
    reports.push({
      currency: input.currency?.toUpperCase() ?? "EUR",
      totalMinor: 0n,
      operationCount: 0,
      byCategory: [],
      periodLabel: input.periodLabel,
      from: input.from,
      to: input.to,
    });
  }

  return reports;
}
