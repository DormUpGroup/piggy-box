import { describe, expect, it } from "vitest";
import type { MergeRange } from "../../src/sheets/client.js";
import { detectLayout, type Grid } from "../../src/sheets/layout.js";
import { planWrite } from "../../src/sheets/plan.js";

/**
 * Template shape from the real sheet: each PLANNED / ACTUAL header is merged over two cells.
 * The left one is narrow and shows "€", the right one holds the number.
 * Expense: name K(10); PLANNED merged L:M (11-12); ACTUAL merged N:O (13-14); PROGRESS P (15).
 */
function build(): { values: Grid; merges: MergeRange[] } {
  const values: Grid = Array.from({ length: 40 }, () => Array<null | string | number | boolean>(20).fill(null));
  values[21]![10] = "EXPENSE";
  values[22]![11] = "PLANNED";
  values[22]![13] = "ACTUAL";
  values[22]![15] = "PROGRESS";
  for (let r = 23; r < 40; r += 1) {
    values[r]![11] = "€";
    values[r]![13] = "€";
  }
  return {
    values,
    merges: [
      { startRow: 22, endRow: 23, startCol: 11, endCol: 13 },
      { startRow: 22, endRow: 23, startCol: 13, endCol: 15 },
    ],
  };
}

describe("merged amount headers", () => {
  it("puts the number in the right-most cell of the merge, not on the € cell", () => {
    const { values, merges } = build();
    const block = detectLayout(values, merges).expense!;
    expect(block.plannedCol).toBe(12);
    expect(block.actualCol).toBe(14);
  });

  it("writes the amount to column O of the first free row and leaves the € cell alone", () => {
    const { values, merges } = build();
    const block = detectLayout(values, merges).expense!;
    const plan = planWrite(block, values, values, { block: "expense", name: "Кофе", amountCents: 1600, date: "2026-12-03", column: "actual" });
    expect(plan.changes.map((c) => c.a1)).toEqual(["K24", "O24"]);
    expect(plan.changes.some((c) => c.a1 === "N24")).toBe(false);
  });

  it("treats the € text in the narrow cell as empty and sees a number in the wide one as taken", () => {
    const { values, merges } = build();
    const block = detectLayout(values, merges).expense!;
    values[23]![14] = 16;
    const plan = planWrite(block, values, values, { block: "expense", name: "Такси", amountCents: 500, date: "2026-12-03", column: "actual" });
    expect(plan.row).toBe(24);
  });

  it("without merge info the old behaviour stays (header column)", () => {
    const { values } = build();
    expect(detectLayout(values).expense!.actualCol).toBe(13);
  });
});
