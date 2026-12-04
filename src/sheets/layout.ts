/**
 * Finds the Income / Expense / Bill / Savings / Debt blocks on a month tab of the
 * "Budget Dashboard" template by their header text, so the bot does not depend on
 * hard-coded cell addresses. Rows and columns are zero-based.
 */

import type { MergeRange } from "./client.js";

export type CellValue = string | number | boolean | null;
export type Grid = CellValue[][];

export const BLOCK_KINDS = ["income", "expense", "bill", "savings", "debt"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export type BlockLayout = {
  kind: BlockKind;
  headerRow: number;
  startCol: number;
  /** Exclusive. */
  endCol: number;
  nameCol: number;
  plannedCol: number;
  actualCol: number;
  checkboxCol?: number;
  /** Present when the person added a DATE header to the block. */
  dateCol?: number;
  firstDataRow: number;
  /** Inclusive. */
  lastDataRow: number;
};

export type MonthLayout = Partial<Record<BlockKind, BlockLayout>>;

const LABELS: Record<string, BlockKind> = {
  INCOME: "income",
  EXPENSE: "expense",
  EXPENSES: "expense",
  BILL: "bill",
  BILLS: "bill",
  SAVINGS: "savings",
  SAVING: "savings",
  DEBT: "debt",
  DEBTS: "debt",
};

export function normalizeLabel(value: CellValue): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, "").toUpperCase();
}

export function cellAt(grid: Grid, row: number, col: number): CellValue {
  const value = grid[row]?.[col];
  return value === undefined ? null : value;
}

export function isBlank(value: CellValue): boolean {
  return value === null || (typeof value === "string" && value.trim() === "");
}

type Candidate = { kind: BlockKind; row: number; col: number };

function findCandidates(grid: Grid): Candidate[] {
  const out: Candidate[] = [];
  grid.forEach((row, r) => {
    row.forEach((value, c) => {
      const kind = LABELS[normalizeLabel(value)];
      if (kind) out.push({ kind, row: r, col: c });
    });
  });
  return out;
}

function findInRow(grid: Grid, row: number, from: number, to: number, label: string): number | undefined {
  for (let c = from; c < to; c += 1) {
    if (normalizeLabel(cellAt(grid, row, c)) === label) return c;
  }
  return undefined;
}

/**
 * The template merges each PLANNED / ACTUAL header over two cells: a narrow one that shows "€" and a
 * wide one that holds the number. The number lives in the right-most cell of the merge.
 */
function amountColumn(merges: MergeRange[], row: number, col: number): number {
  const merge = merges.find(
    (range) => row >= range.startRow && row < range.endRow && col >= range.startCol && col < range.endCol,
  );
  return merge ? merge.endCol - 1 : col;
}

export function detectLayout(grid: Grid, merges: MergeRange[] = []): MonthLayout {
  const candidates = findCandidates(grid);
  const width = Math.max(0, ...grid.map((row) => row.length));
  const layout: MonthLayout = {};

  for (const candidate of candidates) {
    if (layout[candidate.kind]) continue;

    const nextOnRow = candidates
      .filter((other) => other.row === candidate.row && other.col > candidate.col)
      .map((other) => other.col)
      .sort((a, b) => a - b)[0];
    const endCol = Math.min(nextOnRow ?? width, candidate.col + 16, Math.max(width, candidate.col + 1));

    let subRow: number | undefined;
    let plannedCol: number | undefined;
    let actualCol: number | undefined;
    for (let r = candidate.row + 1; r <= candidate.row + 3 && r < grid.length; r += 1) {
      const planned = findInRow(grid, r, candidate.col, endCol, "PLANNED");
      const actual = findInRow(grid, r, candidate.col, endCol, "ACTUAL");
      if (planned !== undefined && actual !== undefined) {
        subRow = r;
        plannedCol = amountColumn(merges, r, planned);
        actualCol = amountColumn(merges, r, actual);
        break;
      }
    }
    // KPI tiles at the top share the labels but have no PLANNED / ACTUAL header.
    if (subRow === undefined || plannedCol === undefined || actualCol === undefined) continue;

    const dateCol = findInRow(grid, subRow, candidate.col, endCol, "DATE");
    const firstDataRow = subRow + 1;
    const lastDataRow = findLastDataRow(grid, firstDataRow, candidate.col, endCol);

    let checkboxCol: number | undefined;
    for (let r = firstDataRow; r <= lastDataRow; r += 1) {
      if (typeof cellAt(grid, r, candidate.col) === "boolean") {
        checkboxCol = candidate.col;
        break;
      }
    }

    layout[candidate.kind] = {
      kind: candidate.kind,
      headerRow: candidate.row,
      startCol: candidate.col,
      endCol,
      nameCol: checkboxCol !== undefined ? candidate.col + 1 : candidate.col,
      plannedCol,
      actualCol,
      ...(checkboxCol !== undefined ? { checkboxCol } : {}),
      ...(dateCol !== undefined ? { dateCol } : {}),
      firstDataRow,
      lastDataRow,
    };
  }

  return layout;
}

function findLastDataRow(grid: Grid, firstDataRow: number, startCol: number, endCol: number): number {
  for (let r = firstDataRow; r < grid.length; r += 1) {
    for (let c = startCol; c < endCol; c += 1) {
      const label = normalizeLabel(cellAt(grid, r, c));
      if (label === "TOTAL" || LABELS[label]) return r - 1;
    }
  }
  return grid.length - 1;
}

export function missingBlocks(layout: MonthLayout): BlockKind[] {
  return BLOCK_KINDS.filter((kind) => !layout[kind]);
}

/** Names already used in each block, given to DeepSeek so it reuses "Rent" instead of inventing "Аренда". */
export function existingNames(layout: MonthLayout, grid: Grid): Partial<Record<BlockKind, string[]>> {
  const out: Partial<Record<BlockKind, string[]>> = {};
  for (const kind of BLOCK_KINDS) {
    const block = layout[kind];
    if (!block || kind === "expense") continue;
    const names: string[] = [];
    for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
      const value = cellAt(grid, r, block.nameCol);
      if (typeof value === "string" && value.trim()) names.push(value.trim());
    }
    out[kind] = names;
  }
  return out;
}

/** `row` and `col` point at the cell that holds the amount (zero-based). */
export type AccountBalance = { name: string; amount: number; isTotal: boolean; row: number; col: number };

/**
 * The tiles at the top of the tab: INCOME, EXPENSES, BILLS... followed by one tile per card and TOTAL.
 * Found by header text. The tile row is the one with several block labels and no PLANNED / ACTUAL
 * header under it. A card tile is any other text label on that row with a number right below it.
 */
export function detectAccountBalances(grid: Grid): AccountBalance[] {
  const searchRows = Math.min(grid.length, 12);
  for (let r = 0; r < searchRows; r += 1) {
    const row = grid[r] ?? [];
    const kindLabels = row.filter((value) => LABELS[normalizeLabel(value)]).length;
    if (kindLabels < 3) continue;

    const out: AccountBalance[] = [];
    row.forEach((value, c) => {
      if (typeof value !== "string" || !value.trim()) return;
      const label = normalizeLabel(value);
      if (LABELS[label]) return;
      const below = cellAt(grid, r + 1, c);
      if (typeof below !== "number" || !Number.isFinite(below)) return;
      out.push({ name: value.trim(), amount: Math.round(below * 100) / 100, isTotal: label === "TOTAL", row: r + 1, col: c });
    });
    return out;
  }
  return [];
}
