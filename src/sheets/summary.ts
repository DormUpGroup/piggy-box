import { BLOCK_KINDS, cellAt, type BlockKind, type BlockLayout, type Grid, type MonthLayout } from "./layout.js";

export type BlockTotals = { planned: number; actual: number };
export type MonthSummary = Record<BlockKind, BlockTotals | null> & { left: number | null };

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sumColumn(block: BlockLayout, values: Grid, col: number): number {
  let total = 0;
  for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) {
    const value = cellAt(values, r, col);
    if (typeof value === "number" && Number.isFinite(value)) total += value;
  }
  return round2(total);
}

/** Totals computed from the rows themselves, so they do not depend on the template's own total cells. */
export function summarizeMonth(layout: MonthLayout, values: Grid): MonthSummary {
  const summary = { left: null } as MonthSummary;
  for (const kind of BLOCK_KINDS) {
    const block = layout[kind];
    summary[kind] = block
      ? { planned: sumColumn(block, values, block.plannedCol), actual: sumColumn(block, values, block.actualCol) }
      : null;
  }
  if (summary.income) {
    const spent = (["expense", "bill", "savings", "debt"] as const).reduce(
      (sum, kind) => sum + (summary[kind]?.actual ?? 0),
      0,
    );
    summary.left = round2(summary.income.actual - spent);
  }
  return summary;
}
