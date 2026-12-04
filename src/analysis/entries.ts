import { cellAt, hasContentText, parseMoneyCell, type BlockLayout, type CellValue, type Grid, type MonthLayout } from "../sheets/layout.js";
import { daysInMonth, isoDate, pad2 } from "./period.js";

export type SpendEntry = {
  name: string;
  amount: number;
  /** YYYY-MM-DD, or null when the row carries no date (bills, hand-typed rows). */
  date: string | null;
  kind: "expense" | "bill";
};

function validDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return isoDate(year, month, day);
}

/** Date from a DATE cell: ISO text, DD.MM.YYYY, or a Sheets serial number. */
export function parseDateCell(value: CellValue): string | null {
  if (typeof value === "number" && value > 20_000 && value < 80_000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000);
    return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  if (typeof value !== "string") return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(value.trim());
  if (dmy) return validDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  return null;
}

/** "04.12 Кофе" -> { date: <year>-12-04, name: "Кофе" }. */
export function splitNameDate(raw: string, year: number): { name: string; date: string | null } {
  const match = /^\s*(\d{1,2})\.(\d{1,2})\.?\s+(.+)$/.exec(raw);
  if (!match) return { name: raw.trim(), date: null };
  const date = validDate(year, Number(match[2]), Number(match[1]));
  return date ? { name: match[3]!.trim(), date } : { name: raw.trim(), date: null };
}

function blockEntries(block: BlockLayout, values: Grid, year: number, kind: SpendEntry["kind"]): SpendEntry[] {
  const out: SpendEntry[] = [];
  for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
    const rawName = cellAt(values, r, block.nameCol);
    const amount = parseMoneyCell(cellAt(values, r, block.actualCol));
    if (typeof rawName !== "string" || !hasContentText(rawName) || amount === null || amount <= 0) continue;

    const split = kind === "expense" ? splitNameDate(rawName, year) : { name: rawName.trim(), date: null };
    const own = block.dateCol !== undefined ? parseDateCell(cellAt(values, r, block.dateCol)) : null;
    out.push({ name: split.name, amount, date: own ?? split.date, kind });
  }
  return out;
}

/** Paid expenses and bills of one month tab. Rows without a name or a positive actual are skipped. */
export function extractEntries(layout: MonthLayout, values: Grid, year: number): SpendEntry[] {
  return [
    ...(layout.expense ? blockEntries(layout.expense, values, year, "expense") : []),
    ...(layout.bill ? blockEntries(layout.bill, values, year, "bill") : []),
  ];
}

export function sumPlanned(block: BlockLayout | undefined, values: Grid): number {
  if (!block) return 0;
  let total = 0;
  for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
    const amount = parseMoneyCell(cellAt(values, r, block.plannedCol));
    if (amount !== null && amount > 0) total += amount;
  }
  return Math.round(total * 100) / 100;
}

export { pad2 };
