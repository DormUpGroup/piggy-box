import { describe, expect, it } from "vitest";
import type { MergeRange } from "../../src/sheets/client.js";
import { detectAccountBalances, parseMoneyCell, type Grid } from "../../src/sheets/layout.js";

/**
 * Header like the real template. Labels sit in row 3 (index 2), merged over rows 3-4 and two columns;
 * values sit two rows lower, top-left of a merge over rows 5-6.
 * Block tiles first (INCOME..DEBT), then UNICREDIT, CREDIT AGR, REVOLUT, TOTAL.
 */
function buildHeader(valueAsText = false): { grid: Grid; merges: MergeRange[] } {
  const grid: Grid = Array.from({ length: 12 }, () => Array<null | string | number>(60).fill(null));
  const merges: MergeRange[] = [];
  const tile = (col: number, label: string, value: number) => {
    grid[2]![col] = label;
    grid[4]![col] = valueAsText ? `€${value.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : value;
    merges.push({ startRow: 2, endRow: 4, startCol: col, endCol: col + 2 });
    merges.push({ startRow: 4, endRow: 6, startCol: col, endCol: col + 2 });
  };
  tile(10, " I N C O M E ", 0);
  tile(14, "EXPENSES", 0);
  tile(18, "BILLS", 659.9);
  tile(22, "SAVINGS", 200);
  tile(26, "DEBT", 0);
  tile(30, "UNICREDIT", 1500);
  tile(34, "Credit  Agr", 1240.55);
  tile(38, "REVOLUT", 1080);
  tile(42, "TOTAL", 3820.55);
  return { grid, merges };
}

describe("account tiles in a merged header", () => {
  it.each([
    ["numbers, with merges", false, true],
    ["numbers, no merge info", false, false],
    ["text like €1,500.00, with merges", true, true],
  ])("finds all cards and TOTAL: %s", (_label, asText, useMerges) => {
    const { grid, merges } = buildHeader(asText);
    const tiles = detectAccountBalances(grid, useMerges ? merges : []);
    expect(tiles.map((t) => [t.name, t.amount, t.isTotal])).toEqual([
      ["UNICREDIT", 1500, false],
      ["Credit Agr", 1240.55, false],
      ["REVOLUT", 1080, false],
      ["TOTAL", 3820.55, true],
    ]);
  });

  it("points at the value cell, the top-left of the merged value", () => {
    const { grid, merges } = buildHeader();
    const unicredit = detectAccountBalances(grid, merges)[0]!;
    expect(unicredit).toMatchObject({ row: 4, col: 30 });
  });

  it("does not take block tiles (INCOME..DEBT) for cards", () => {
    const names = detectAccountBalances(buildHeader().grid, buildHeader().merges).map((t) => t.name);
    expect(names).not.toContain("BILLS");
    expect(names).not.toContain("INCOME");
  });

  it("skips a card tile whose value is out of reach", () => {
    const { grid, merges } = buildHeader();
    grid[4]![30] = null;
    grid[9]![30] = 1;
    expect(detectAccountBalances(grid, merges).map((t) => t.name)).toEqual(["Credit Agr", "REVOLUT", "TOTAL"]);
  });
});

describe("parseMoneyCell", () => {
  it.each([
    [1500, 1500],
    ["€1,500.00", 1500],
    ["€ 1 240,55", 1240.55],
    ["1.080,00 €", 1080],
    ["-€5.50", -5.5],
    ["(12.00)", -12],
    ["3820.55", 3820.55],
    ["1,000", 1000],
  ])("%j -> %j", (input, expected) => {
    expect(parseMoneyCell(input)).toBe(expected);
  });
  it("returns null for labels and empties", () => {
    expect(parseMoneyCell("TOTAL")).toBeNull();
    expect(parseMoneyCell("")).toBeNull();
    expect(parseMoneyCell(null)).toBeNull();
    expect(parseMoneyCell(true)).toBeNull();
    expect(parseMoneyCell("€")).toBeNull();
  });
});
