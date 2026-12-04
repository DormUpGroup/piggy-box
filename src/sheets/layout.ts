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

/** Number from a cell: a real number, or text such as "€4,615.00" / "4 615,00 €". */
export function parseMoneyCell(value: CellValue): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let text = value.replace(/[€$£₪\s\u00a0]/g, "");
  if (!/^[-+(]?\d[\d.,]*\)?$/.test(text)) return null;
  const negative = text.startsWith("-") || text.startsWith("(");
  text = text.replace(/[-+()]/g, "");
  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");
  // The last separator is the decimal one when it is followed by 1-2 digits.
  const decimalSep = Math.max(lastComma, lastDot);
  const hasDecimals = decimalSep >= 0 && text.length - decimalSep - 1 <= 2;
  const digits = hasDecimals
    ? `${text.slice(0, decimalSep).replace(/[.,]/g, "")}.${text.slice(decimalSep + 1)}`
    : text.replace(/[.,]/g, "");
  const parsed = Number(digits);
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

/** True for text that is more than currency leftovers ("€", "-", "0"). */
export function hasContentText(value: string): boolean {
  return value.replace(/[€$£₪¥\s\u00a0,.\-–—0]/g, "").length > 0;
}

/**
 * Tile labels are often typeset with letter spacing ("U N I C R E D I T"). Joins such letters and
 * collapses other runs of spaces. Words separated by a double space stay separate.
 */
export function cleanTileLabel(raw: string): string {
  return raw
    .trim()
    .split(/\s{2,}/)
    .map((word) => {
      const parts = word.split(" ");
      return parts.length >= 3 && parts.every((part) => part.length === 1) ? parts.join("") : word.replace(/\s+/g, " ");
    })
    .join(" ");
}

const TILE_SEARCH_ROWS = 12;
const TILE_VALUE_ROWS_BELOW = 4;

/**
 * The tiles at the top of the tab: INCOME, EXPENSES, BILLS... then one tile per card and TOTAL.
 * The row that holds several block labels is the tile row. In the template the label and its value
 * are merged over several rows and columns, so the number sits a few rows below the label, in the
 * top-left cell of the merge. A card tile is any other text label on that row that has a number
 * under it.
 */
export function detectAccountBalances(grid: Grid, merges: MergeRange[] = []): AccountBalance[] {
  const searchRows = Math.min(grid.length, TILE_SEARCH_ROWS);
  for (let r = 0; r < searchRows; r += 1) {
    const row = grid[r] ?? [];
    const kindLabels = row.filter((value) => LABELS[normalizeLabel(value)]).length;
    if (kindLabels < 3) continue;

    // Card tiles stand to the right of the block tiles (INCOME ... DEBT). A title such as
    // "December" on the left, with a date number under it, is not a card.
    let lastKindCol = -1;
    row.forEach((value, c) => {
      if (LABELS[normalizeLabel(value)]) lastKindCol = c;
    });

    const out: AccountBalance[] = [];
    row.forEach((value, c) => {
      if (c <= lastKindCol) return;
      if (typeof value !== "string" || !value.trim()) return;
      const label = normalizeLabel(value);
      if (LABELS[label]) return;

      // Columns the label covers: its merge, or just its own column.
      const merge = merges.find((range) => r >= range.startRow && r < range.endRow && c >= range.startCol && c < range.endCol);
      const fromCol = merge ? merge.startCol : c;
      const toCol = merge ? merge.endCol : c + 1;
      const firstRowBelow = merge ? merge.endRow : r + 1;

      for (let rr = firstRowBelow; rr < firstRowBelow + TILE_VALUE_ROWS_BELOW && rr < grid.length; rr += 1) {
        let found = false;
        for (let cc = fromCol; cc < toCol; cc += 1) {
          const amount = parseMoneyCell(cellAt(grid, rr, cc));
          if (amount === null) continue;
          out.push({ name: cleanTileLabel(value), amount: Math.round(amount * 100) / 100, isTotal: label === "TOTAL", row: rr, col: cc });
          found = true;
          break;
        }
        if (found) break;
      }
    });
    return out;
  }
  return [];
}
