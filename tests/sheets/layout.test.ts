import { describe, expect, it } from "vitest";
import { cellA1, columnLetter, quoteTab } from "../../src/sheets/a1.js";
import { detectLayout, existingNames, missingBlocks } from "../../src/sheets/layout.js";
import { resolveTab, shortDate, tabNameForDate, todayIso } from "../../src/sheets/tabs.js";
import { buildMonthGrid } from "./fixture.js";

describe("a1", () => {
  it("converts columns past Z", () => {
    expect(columnLetter(0)).toBe("A");
    expect(columnLetter(25)).toBe("Z");
    expect(columnLetter(26)).toBe("AA");
    expect(columnLetter(53)).toBe("BB");
    expect(cellA1(23, 12)).toBe("M24");
  });
  it("quotes tab names", () => {
    expect(quoteTab("Dec 2026")).toBe("'Dec 2026'");
    expect(quoteTab("Bob's")).toBe("'Bob''s'");
  });
});

describe("tabs", () => {
  it("maps dates to tab names", () => {
    expect(tabNameForDate("2026-12-04")).toBe("Dec 2026");
    expect(tabNameForDate("2027-01-31")).toBe("Jan 2027");
    expect(() => tabNameForDate("2027-13-01")).toThrow();
  });
  it("finds a tab ignoring case and spaces, or null", () => {
    expect(resolveTab("2027-02-10", ["Dec 2026", "feb  2027"])).toBe("feb  2027");
    expect(resolveTab("2028-02-10", ["Dec 2026"])).toBeNull();
  });
  it("uses the time zone for today", () => {
    const now = new Date("2026-12-31T23:30:00Z");
    expect(todayIso("Europe/Rome", now)).toBe("2027-01-01");
    expect(todayIso("UTC", now)).toBe("2026-12-31");
    expect(shortDate("2026-12-03")).toBe("03.12");
  });
});

describe("detectLayout", () => {
  it("finds all five blocks and skips the KPI tiles", () => {
    const { values } = buildMonthGrid();
    const layout = detectLayout(values);
    expect(missingBlocks(layout)).toEqual([]);
    expect(layout.income).toMatchObject({ headerRow: 21, nameCol: 2, plannedCol: 2, actualCol: 3, firstDataRow: 23 });
    expect(layout.expense).toMatchObject({ headerRow: 21, startCol: 10, plannedCol: 11, actualCol: 12, firstDataRow: 23 });
    expect(layout.bill).toMatchObject({ checkboxCol: 15, nameCol: 16, plannedCol: 17, actualCol: 18 });
    expect(layout.savings).toMatchObject({ plannedCol: 26, actualCol: 27, lastDataRow: 35 });
    expect(layout.debt?.headerRow).toBe(39);
  });
  it("detects an optional DATE column", () => {
    const layout = detectLayout(buildMonthGrid({ expenseDateColumn: true }).values);
    expect(layout.expense?.dateCol).toBe(14);
  });
  it("lists names already in the month", () => {
    const { values } = buildMonthGrid();
    const names = existingNames(detectLayout(values), values);
    expect(names.bill).toEqual(["Rent", "Internet", "Utilities"]);
    expect(names.income).toEqual([]);
  });
  it("reports missing blocks on a blank tab", () => {
    expect(missingBlocks(detectLayout([[]]))).toHaveLength(5);
  });
});
