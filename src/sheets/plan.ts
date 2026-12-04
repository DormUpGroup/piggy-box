import { cellA1 } from "./a1.js";
import { cellAt, isBlank, type BlockLayout, type CellValue, type Grid } from "./layout.js";
import { shortDate } from "./tabs.js";

export type SheetEntry = {
  block: BlockLayout["kind"];
  name: string;
  amountCents: number;
  /** YYYY-MM-DD */
  date: string;
  column: "actual" | "planned";
};

export type CellChange = {
  a1: string;
  row: number;
  col: number;
  kind: "name" | "amount" | "checkbox" | "date" | "balance";
  /** What the cell held before, formula text included. Used for undo. */
  before: CellValue;
  after: string | number | boolean;
};

export type WritePlan = {
  row: number;
  mode: "new_row" | "update_row";
  label: string;
  changes: CellChange[];
};

export class PlanError extends Error {}

export function centsToNumber(cents: number): number {
  return Math.round(cents) / 100;
}

function at(row: number, col: number): { a1: string; row: number; col: number } {
  return { a1: cellA1(row, col), row, col };
}

function normalizeName(value: CellValue): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

function findRowByName(block: BlockLayout, values: Grid, name: string): number | undefined {
  const wanted = normalizeName(name);
  if (!wanted) return undefined;
  for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
    if (normalizeName(cellAt(values, r, block.nameCol)) === wanted) return r;
  }
  return undefined;
}

/**
 * True when a cell holds something a person put there. Currency-format leftovers ("€", "€ -", 0, an
 * unticked checkbox) do not count: the template shows "€" in empty Planned / Actual cells.
 */
export function hasContent(value: CellValue): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "boolean") return value;
  const stripped = value.replace(/[€$£₪¥\s\u00a0,.\-–—0]/g, "");
  return stripped.length > 0;
}

function isEmptyRow(block: BlockLayout, values: Grid, row: number): boolean {
  return (
    !hasContent(cellAt(values, row, block.nameCol)) &&
    !hasContent(cellAt(values, row, block.plannedCol)) &&
    !hasContent(cellAt(values, row, block.actualCol))
  );
}

function findEmptyRow(block: BlockLayout, values: Grid): number | undefined {
  for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
    if (isEmptyRow(block, values, r)) return r;
  }
  return undefined;
}

/** Facts for the "no free rows" message, so a wrong detection is visible instead of a guess. */
function describeBlock(block: BlockLayout, values: Grid): string {
  const range = `строки ${block.firstDataRow + 1}–${block.lastDataRow + 1}, колонки ${cellA1(0, block.nameCol).replace(/\d+/, "")}/${cellA1(0, block.plannedCol).replace(/\d+/, "")}/${cellA1(0, block.actualCol).replace(/\d+/, "")} (название/план/факт)`;
  const first = block.firstDataRow;
  const sample = [block.nameCol, block.plannedCol, block.actualCol]
    .map((col) => `${cellA1(first, col)}=${JSON.stringify(cellAt(values, first, col))}`)
    .join(", ");
  return `Блок ${block.kind.toUpperCase()}: ${range}. Первая строка: ${sample}.`;
}

/** Stops text from being read as a formula when written with USER_ENTERED. */
export function safeText(value: string): string {
  const cleaned = value.trim().replace(/^[=+\-@']+/, "").trim();
  return cleaned || "Без названия";
}

function isFormula(value: CellValue): boolean {
  return typeof value === "string" && value.startsWith("=");
}

/**
 * Decides which cells to change. Expenses always get a new row (one row per purchase).
 * Other blocks add to the row with the same name, or take a free row.
 * `values` is the tab read as values, `formulas` the same range read as formulas.
 */
export function planWrite(block: BlockLayout, values: Grid, formulas: Grid, entry: SheetEntry): WritePlan {
  if (!Number.isInteger(entry.amountCents) || entry.amountCents <= 0) {
    throw new PlanError("Сумма должна быть больше нуля.");
  }
  const amount = centsToNumber(entry.amountCents);
  const targetCol = entry.column === "planned" ? block.plannedCol : block.actualCol;
  const before = (row: number, col: number): CellValue => {
    const formula = cellAt(formulas, row, col);
    return formula ?? cellAt(values, row, col);
  };

  const existing = entry.block === "expense" ? undefined : findRowByName(block, values, entry.name);

  if (existing !== undefined) {
    const changes: CellChange[] = [];
    const current = before(existing, targetCol);
    if (isFormula(current)) {
      throw new PlanError(`В ячейке ${cellA1(existing, targetCol)} формула. Впиши сумму руками.`);
    }
    let next: number;
    if (entry.column === "planned" || isBlank(current)) {
      next = amount;
    } else if (typeof current === "number") {
      next = Math.round((current + amount) * 100) / 100;
    } else {
      throw new PlanError(`В ячейке ${cellA1(existing, targetCol)} не число: «${String(current)}».`);
    }
    changes.push({ ...at(existing, targetCol), kind: "amount", before: current, after: next });

    if (block.checkboxCol !== undefined && entry.column === "actual") {
      const box = before(existing, block.checkboxCol);
      if (box !== true) changes.push({ ...at(existing, block.checkboxCol), kind: "checkbox", before: box, after: true });
    }
    if (block.dateCol !== undefined && entry.column === "actual") {
      changes.push({ ...at(existing, block.dateCol), kind: "date", before: before(existing, block.dateCol), after: entry.date });
    }
    return { row: existing, mode: "update_row", label: String(cellAt(values, existing, block.nameCol)), changes };
  }

  const row = findEmptyRow(block, values);
  if (row === undefined) {
    throw new PlanError(`В блоке нет свободных строк. Добавь строки в шаблон или почисти месяц. ${describeBlock(block, values)}`);
  }

  const name = safeText(entry.name);
  const label = entry.block === "expense" && block.dateCol === undefined ? `${shortDate(entry.date)} ${name}` : name;

  const changes: CellChange[] = [
    { ...at(row, block.nameCol), kind: "name", before: before(row, block.nameCol), after: label },
    { ...at(row, targetCol), kind: "amount", before: before(row, targetCol), after: amount },
  ];
  if (block.dateCol !== undefined) {
    changes.push({ ...at(row, block.dateCol), kind: "date", before: before(row, block.dateCol), after: entry.date });
  }
  if (block.checkboxCol !== undefined && entry.column === "actual") {
    changes.push({ ...at(row, block.checkboxCol), kind: "checkbox", before: before(row, block.checkboxCol), after: true });
  }
  return { row, mode: "new_row", label, changes };
}

/** True when a cell still holds what the bot wrote, so undo will not clobber a manual edit. */
export function sameCellValue(current: CellValue, expected: CellValue): boolean {
  const norm = (value: CellValue): string => {
    if (value === null) return "";
    if (typeof value === "number") return String(Math.round(value * 100) / 100);
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    const trimmed = value.trim();
    if (trimmed === "") return "";
    const asNumber = Number(trimmed);
    if (!Number.isNaN(asNumber) && /^-?\d+(\.\d+)?$/.test(trimmed)) return String(Math.round(asNumber * 100) / 100);
    return trimmed;
  };
  return norm(current) === norm(expected);
}
