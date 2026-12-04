import { cellA1 } from "./a1.js";
import { cellAt, type AccountBalance, type BlockKind, type CellValue, type Grid } from "./layout.js";
import type { CellChange } from "./plan.js";

/** How each block moves money on a card. Planned entries never move it. */
export const BALANCE_SIGN: Record<BlockKind, 1 | -1> = {
  income: 1,
  expense: -1,
  bill: -1,
  savings: -1,
  debt: -1,
};

/** Letters and digits only, so "Credit Agr" and "CREDITAGR" compare equal. */
function squash(value: string): string {
  return fold(value).replace(/ /g, "");
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/g, " ")
    .trim();
}

/**
 * Finds the card tile for a name from the message. "Revolut" matches REVOLUT, "Crédit Agricole"
 * matches CREDIT AGR (one name starts with the other). Returns null when nothing matches.
 */
export function matchCard(name: string | null | undefined, tiles: AccountBalance[]): AccountBalance | null {
  const cards = tiles.filter((tile) => !tile.isTotal);
  if (!name) return null;
  const wanted = squash(name);
  if (!wanted) return null;
  return (
    cards.find((tile) => squash(tile.name) === wanted) ??
    cards.find((tile) => {
      const have = squash(tile.name);
      return have.startsWith(wanted) || wanted.startsWith(have);
    }) ??
    null
  );
}

export type BalancePreview = {
  card: string;
  delta: number;
  before: number | null;
  after: number | null;
  /** Why the tile will not be changed. */
  skip?: string;
};

function isFormula(value: CellValue): boolean {
  return typeof value === "string" && value.startsWith("=");
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** What would happen to a tile. Never writes. A formula or a non-number tile is left alone. */
export function previewBalance(
  tile: AccountBalance,
  delta: number,
  values: Grid,
  formulas: Grid,
): BalancePreview {
  const raw = cellAt(formulas, tile.row, tile.col);
  const value = cellAt(values, tile.row, tile.col);
  if (isFormula(raw)) {
    return { card: tile.name, delta, before: null, after: null, skip: "в плитке формула, остаток не меняю" };
  }
  if (typeof value !== "number") {
    return { card: tile.name, delta, before: null, after: null, skip: "в плитке не число, остаток не меняю" };
  }
  return { card: tile.name, delta, before: value, after: round2(value + delta) };
}

/**
 * Cell changes for a card move: the card's tile, and the TOTAL tile when it is a plain number.
 * Empty when the tile is a formula.
 */
export function planBalanceChanges(
  tiles: AccountBalance[],
  card: AccountBalance,
  delta: number,
  values: Grid,
  formulas: Grid,
): CellChange[] {
  const targets = [card, ...tiles.filter((tile) => tile.isTotal)];
  const changes: CellChange[] = [];
  for (const tile of targets) {
    const raw = cellAt(formulas, tile.row, tile.col);
    const value = cellAt(values, tile.row, tile.col);
    if (isFormula(raw) || typeof value !== "number") continue;
    changes.push({
      a1: cellA1(tile.row, tile.col),
      row: tile.row,
      col: tile.col,
      kind: "balance",
      before: raw,
      after: round2(value + delta),
    });
  }
  return changes;
}
