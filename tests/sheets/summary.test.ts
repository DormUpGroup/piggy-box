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
    expect(text).toContain("Долги: блок не найден");
    expect(text).toContain("Остаток");
  });
  it("help lists the two menu actions and the keyboard has two buttons", () => {
    expect(formatSheetHelp()).toContain("/undo");
    expect(sheetMenuKeyboard().keyboard.flat()).toHaveLength(2);
  });
});
