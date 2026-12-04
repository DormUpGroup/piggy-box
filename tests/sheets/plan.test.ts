import { describe, expect, it } from "vitest";
import { detectLayout } from "../../src/sheets/layout.js";
import { planWrite, PlanError, safeText, sameCellValue, type SheetEntry } from "../../src/sheets/plan.js";
import { buildMonthGrid } from "./fixture.js";

function setup(options: { expenseDateColumn?: boolean } = {}) {
  const { values, formulas } = buildMonthGrid(options);
  return { values, formulas, layout: detectLayout(values) };
}

const coffee: SheetEntry = { block: "expense", name: "Кофе", amountCents: 350, date: "2026-12-03", column: "actual" };

describe("planWrite", () => {
  it("adds an expense as a new row with the date in the name", () => {
    const { layout, values, formulas } = setup();
    const plan = planWrite(layout.expense!, values, formulas, coffee);
    expect(plan.mode).toBe("new_row");
    expect(plan.label).toBe("03.12 Кофе");
    expect(plan.changes.map((c) => [c.a1, c.after])).toEqual([
      ["K24", "03.12 Кофе"],
      ["M24", 3.5],
    ]);
  });

  it("puts the date in its own column when the template has one", () => {
    const { layout, values, formulas } = setup({ expenseDateColumn: true });
    const plan = planWrite(layout.expense!, values, formulas, coffee);
    expect(plan.label).toBe("Кофе");
    expect(plan.changes.map((c) => [c.a1, c.after])).toContainEqual(["O24", "2026-12-03"]);
  });

  it("takes the next free expense row", () => {
    const { layout, values, formulas } = setup();
    values[23]![10] = "03.12 Такси";
    values[23]![12] = 12;
    const plan = planWrite(layout.expense!, values, formulas, coffee);
    expect(plan.row).toBe(24);
  });

  it("adds to the actual of an existing bill and ticks the checkbox", () => {
    const { layout, values, formulas } = setup();
    const plan = planWrite(layout.bill!, values, formulas, {
      block: "bill",
      name: "internet",
      amountCents: 990,
      date: "2026-12-04",
      column: "actual",
    });
    expect(plan.mode).toBe("update_row");
    expect(plan.changes.map((c) => [c.a1, c.kind, c.after])).toEqual([
      ["S25", "amount", 9.9],
      ["P25", "checkbox", true],
    ]);
  });

  it("adds a second payment onto an existing actual instead of replacing it", () => {
    const { layout, values, formulas } = setup();
    const plan = planWrite(layout.bill!, values, formulas, {
      block: "bill",
      name: "Rent",
      amountCents: 5000,
      date: "2026-12-04",
      column: "actual",
    });
    expect(plan.changes[0]).toMatchObject({ a1: "S24", before: 650, after: 700 });
  });

  it("sets planned instead of adding", () => {
    const { layout, values, formulas } = setup();
    const plan = planWrite(layout.bill!, values, formulas, {
      block: "bill",
      name: "Utilities",
      amountCents: 12000,
      date: "2026-12-04",
      column: "planned",
    });
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ a1: "R26", after: 120 });
  });

  it("creates a new named row in income", () => {
    const { layout, values, formulas } = setup();
    const plan = planWrite(layout.income!, values, formulas, {
      block: "income",
      name: "Стипендия",
      amountCents: 80000,
      date: "2026-12-05",
      column: "actual",
    });
    expect(plan.mode).toBe("new_row");
    expect(plan.row).toBe(24);
    expect(plan.changes.map((c) => c.a1)).toEqual(["C25", "D25"]);
  });

  it("refuses to overwrite a formula", () => {
    const { layout, values, formulas } = setup();
    formulas[23]![18] = "=R24";
    expect(() =>
      planWrite(layout.bill!, values, formulas, {
        block: "bill",
        name: "Rent",
        amountCents: 100,
        date: "2026-12-04",
        column: "actual",
      }),
    ).toThrow(PlanError);
  });

  it("throws when the block is full", () => {
    const { layout, values, formulas } = setup();
    const block = layout.savings!;
    for (let r = block.firstDataRow; r <= block.lastDataRow; r += 1) values[r]![25] = `row${r}`;
    expect(() =>
      planWrite(block, values, formulas, { block: "savings", name: "Fund", amountCents: 100, date: "2026-12-04", column: "actual" }),
    ).toThrow(/нет свободных строк/i);
  });

  it("rejects zero and fractional cents", () => {
    const { layout, values, formulas } = setup();
    expect(() => planWrite(layout.expense!, values, formulas, { ...coffee, amountCents: 0 })).toThrow(PlanError);
    expect(() => planWrite(layout.expense!, values, formulas, { ...coffee, amountCents: 3.5 })).toThrow(PlanError);
  });
});

describe("safeText", () => {
  it("strips leading formula characters", () => {
    expect(safeText("=SUM(A1)")).toBe("SUM(A1)");
    expect(safeText("  +cmd  ")).toBe("cmd");
    expect(safeText("=")).toBe("Без названия");
  });
});

describe("sameCellValue", () => {
  it("compares numbers loosely and treats empty as equal", () => {
    expect(sameCellValue(3.5, 3.5)).toBe(true);
    expect(sameCellValue("3.50", 3.5)).toBe(true);
    expect(sameCellValue(null, "")).toBe(true);
    expect(sameCellValue(4, 3.5)).toBe(false);
  });
});
