import { describe, expect, it } from "vitest";
import { formatMonthSummary, formatSheetHelp, sheetMenuKeyboard } from "../../src/bot/ui/budget-screen.js";
import { detectLayout } from "../../src/sheets/layout.js";
import { summarizeMonth } from "../../src/sheets/summary.js";
import { buildMonthGrid } from "./fixture.js";

describe("summarizeMonth", () => {
  it("sums planned and actual per block and ignores text like €", () => {
    const { values } = buildMonthGrid();
    values[24]![18] = "€";
    values[23]![3] = 3000; // income actual
    values[23]![12] = 20; // first expense row actual
    values[24]![12] = 5.5;
    const summary = summarizeMonth(detectLayout(values), values);
    expect(summary.income).toEqual({ planned: 3450, actual: 3000 });
    expect(summary.expense).toEqual({ planned: 0, actual: 25.5 });
    expect(summary.bill).toEqual({ planned: 759.9, actual: 650 });
    expect(summary.savings).toEqual({ planned: 200, actual: 200 });
    expect(summary.left).toBe(3000 - 25.5 - 650 - 200);
  });

  it("returns null blocks and no balance on an empty tab", () => {
    const summary = summarizeMonth({}, [[]]);
    expect(summary.income).toBeNull();
    expect(summary.left).toBeNull();
  });
});

describe("sheet mode screens", () => {
  it("formats the summary with a missing block flagged", () => {
    const { values } = buildMonthGrid();
    const layout = detectLayout(values);
    delete layout.debt;
    const text = formatMonthSummary("Dec 2026", summarizeMonth(layout, values), "EUR");
    expect(text).toContain("Dec 2026");
    expect(text).toContain("Долги    блок не найден");
    expect(text).toContain("Остаток");
  });
  it("help lists the menu actions and the keyboard has three buttons", () => {
    expect(formatSheetHelp()).toContain("/undo");
    expect(sheetMenuKeyboard().keyboard.flat()).toHaveLength(3);
  });
});

import { detectAccountBalances } from "../../src/sheets/layout.js";
import { formatAccountBalances } from "../../src/bot/ui/budget-screen.js";

describe("account balances", () => {
  it("reads card tiles and total from the header, not the block tiles", () => {
    const { values } = buildMonthGrid();
    const balances = detectAccountBalances(values);
    expect(balances).toEqual([
      { name: "UNICREDIT", amount: 4615, isTotal: false, row: 4, col: 33 },
      { name: "CREDIT AGR", amount: 2031.79, isTotal: false, row: 4, col: 35 },
      { name: "REVOLUT", amount: 1114, isTotal: false, row: 4, col: 37 },
      { name: "TOTAL", amount: 7760.79, isTotal: true, row: 4, col: 39 },
    ]);
  });
  it("returns nothing when there is no tile row", () => {
    expect(detectAccountBalances([[]])).toEqual([]);
    expect(detectAccountBalances([["INCOME", "REVOLUT"], [0, 5]])).toEqual([]);
  });
  it("formats cards and total", () => {
    const text = formatAccountBalances("Dec 2026", detectAccountBalances(buildMonthGrid().values), "EUR");
    expect(text).toContain("Revolut");
    expect(text).toContain("€1,114.00");
    expect(text).toContain("💰 <b>Итого €7,760.79</b>");
  });
});

describe("summary look", () => {
  it("is a <pre> table with plan and fact columns, thousands separators and a bold remainder", () => {
    const { values } = buildMonthGrid();
    values[23]![3] = 3450;
    const text = formatMonthSummary("Dec 2026", summarizeMonth(detectLayout(values), values), "EUR");
    expect(text).toContain("📊 <b>Итоги · Dec 2026</b>\n━━━━━━━━━━━━━━\n<pre>");
    expect(text).toMatch(/Доходы\s+€3,450\.00\s+€3,450\.00/);
    expect(text).toMatch(/Счета\s+€759\.90\s+€650\.00/);
    expect(text).toContain("🧮 <b>Остаток");
  });
});
