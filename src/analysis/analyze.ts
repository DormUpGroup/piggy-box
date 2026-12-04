import { BILLS_CATEGORY, nameKey } from "./classify.js";
import type { SpendEntry } from "./entries.js";
import { daysInMonth, type Period } from "./period.js";

export type CategoryTotal = { category: string; amount: number; share: number; count: number };

export type Analysis = {
  period: Period;
  today: string;
  /** Rows counted: variable expenses and bills. */
  expenseCount: number;
  billCount: number;
  variableTotal: number;
  billsTotal: number;
  total: number;
  byCategory: CategoryTotal[];
  largest: { name: string; amount: number; date: string | null }[];
  daysElapsed: number;
  dailyAvg: number;
  /** End-of-month estimate of variable spending, or null when there is too little to extrapolate. */
  forecastVariable: number | null;
  undatedCount: number;
  firstDate: string | null;
  lastDate: string | null;
  planExpense: number;
  planBills: number;
  /** Previous month: variable spending over the same days, and in total. */
  prevToDate: number | null;
  prevTotal: number | null;
  /** Too few rows to say anything about a pattern. */
  lowData: boolean;
};

export const LOW_DATA_MIN_ROWS = 5;
export const FORECAST_MIN_ROWS = 3;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Entries of the period. A week counts dated expenses only. */
export function filterByPeriod(entries: SpendEntry[], period: Period): SpendEntry[] {
  if (period.kind === "month") {
    return entries.filter((entry) => entry.date === null || (entry.date >= period.from && entry.date <= period.to));
  }
  return entries.filter((entry) => entry.kind === "expense" && entry.date !== null && entry.date >= period.from && entry.date <= period.to);
}

export function analyze(params: {
  period: Period;
  today: string;
  entries: SpendEntry[];
  categories: Map<string, string>;
  planExpense: number;
  planBills: number;
  prevEntries?: SpendEntry[] | null;
}): Analysis {
  const { period, today } = params;
  const entries = filterByPeriod(params.entries, period);
  const expenses = entries.filter((entry) => entry.kind === "expense");
  const bills = entries.filter((entry) => entry.kind === "bill");

  const variableTotal = round2(expenses.reduce((sum, entry) => sum + entry.amount, 0));
  const billsTotal = round2(bills.reduce((sum, entry) => sum + entry.amount, 0));
  const total = round2(variableTotal + billsTotal);

  const sums = new Map<string, { amount: number; count: number }>();
  const add = (category: string, amount: number) => {
    const current = sums.get(category) ?? { amount: 0, count: 0 };
    sums.set(category, { amount: current.amount + amount, count: current.count + 1 });
  };
  for (const entry of expenses) add(params.categories.get(nameKey(entry.name)) ?? "Другое", entry.amount);
  for (const entry of bills) add(BILLS_CATEGORY, entry.amount);
  const byCategory = [...sums.entries()]
    .map(([category, value]) => ({
      category,
      amount: round2(value.amount),
      count: value.count,
      share: total > 0 ? value.amount / total : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const largest = [...expenses]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .map((entry) => ({ name: entry.name, amount: entry.amount, date: entry.date }));

  const t = today.split("-").map(Number) as [number, number, number];
  const dim = daysInMonth(period.months[period.months.length - 1]!.year, period.months[period.months.length - 1]!.month);
  const daysElapsed = period.kind === "week" ? 7 : period.isCurrentMonth ? t[2] : dim;
  const dailyAvg = daysElapsed > 0 ? round2(variableTotal / daysElapsed) : 0;
  const forecastVariable =
    period.kind === "month" && period.isCurrentMonth && expenses.length >= FORECAST_MIN_ROWS
      ? round2((variableTotal / daysElapsed) * dim)
      : null;

  const dated = expenses.map((entry) => entry.date).filter((date): date is string => date !== null).sort();

  let prevToDate: number | null = null;
  let prevTotal: number | null = null;
  const prev = params.prevEntries?.filter((entry) => entry.kind === "expense") ?? [];
  if (period.kind === "month" && prev.length > 0) {
    prevTotal = round2(prev.reduce((sum, entry) => sum + entry.amount, 0));
    const cutoff = period.isCurrentMonth ? t[2] : 31;
    const sameDays = prev.filter((entry) => entry.date !== null && Number(entry.date.slice(8, 10)) <= cutoff);
    if (sameDays.length > 0) prevToDate = round2(sameDays.reduce((sum, entry) => sum + entry.amount, 0));
  }

  return {
    period,
    today,
    expenseCount: expenses.length,
    billCount: bills.length,
    variableTotal,
    billsTotal,
    total,
    byCategory,
    largest,
    daysElapsed,
    dailyAvg,
    forecastVariable,
    undatedCount: expenses.filter((entry) => entry.date === null).length,
    firstDate: dated[0] ?? null,
    lastDate: dated[dated.length - 1] ?? null,
    planExpense: period.kind === "month" ? params.planExpense : 0,
    planBills: period.kind === "month" ? params.planBills : 0,
    prevToDate,
    prevTotal,
    lowData: expenses.length < LOW_DATA_MIN_ROWS,
  };
}
