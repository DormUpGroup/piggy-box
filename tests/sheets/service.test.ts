import { describe, expect, it } from "vitest";
import type { BudgetIntent } from "../../src/ai/budget-intent.js";
import { BudgetSheetService } from "../../src/sheets/budget-service.js";
import type { CellPos, CellWrite, SheetsClient } from "../../src/sheets/client.js";
import type { CellValue, Grid } from "../../src/sheets/layout.js";
import { PlanError } from "../../src/sheets/plan.js";
import { buildMonthGrid } from "./fixture.js";

class FakeSheets implements SheetsClient {
  tabs: Record<string, { values: Grid; formulas: Grid }> = { "Dec 2026": buildMonthGrid(), "Jan 2027": buildMonthGrid() };
  writes: { tab: string; writes: CellWrite[] }[] = [];
  formatted: { tab: string; cells: CellPos[] }[] = [];
  async formatAmountCells(tab: string, cells: CellPos[]) {
    this.formatted.push({ tab, cells });
  }

  async listTabs() {
    return Object.keys(this.tabs);
  }
  async readTab(tab: string) {
    const t = this.tabs[tab]!;
    return { values: structuredClone(t.values), formulas: structuredClone(t.formulas) };
  }
  async readCells(tab: string, cells: string[]): Promise<CellValue[]> {
    return cells.map((a1) => {
      const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
      let col = 0;
      for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
      return this.tabs[tab]!.formulas[Number(m[2]) - 1]?.[col - 1] ?? null;
    });
  }
  async writeCells(tab: string, writes: CellWrite[]) {
    this.writes.push({ tab, writes });
    for (const w of writes) {
      const m = /^([A-Z]+)(\d+)$/.exec(w.a1)!;
      let col = 0;
      for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
      this.tabs[tab]!.values[Number(m[2]) - 1]![col - 1] = w.value;
      this.tabs[tab]!.formulas[Number(m[2]) - 1]![col - 1] = w.value;
    }
  }
}

const options = { timeZone: "Europe/Rome", currency: "EUR", accounts: ["Revolut"] };
const now = new Date("2026-12-04T10:00:00Z");

function intent(items: BudgetIntent["items"]): BudgetIntent {
  return { items, clarification: null };
}

describe("BudgetSheetService", () => {
  it("passes today's date and existing names to the parser", async () => {
    const fake = new FakeSheets();
    const service = new BudgetSheetService(fake, options);
    let seen: unknown;
    await service.prepare("x", async (_t, ctx) => {
      seen = ctx;
      return intent([]);
    }, now);
    expect(seen).toMatchObject({ today: "2026-12-04", existingNames: { bill: ["Rent", "Internet", "Utilities"] } });
  });

  it("flags a missing month tab and a foreign currency without throwing", async () => {
    const service = new BudgetSheetService(new FakeSheets(), options);
    const prepared = await service.prepare(
      "x",
      async () =>
        intent([
          { block: "expense", name: "A", amount: 1, currency: "EUR", date: "2027-05-01", column: "actual" },
          { block: "expense", name: "B", amount: 1, currency: "USD", date: "2026-12-04", column: "actual" },
          { block: "expense", name: "C", amount: 1, currency: "EUR", date: "2026-12-04", column: "actual" },
        ]),
      now,
    );
    expect(prepared.items[0]!.problem).toMatch(/May 2027/);
    expect(prepared.items[1]!.problem).toMatch(/USD/);
    expect(prepared.items[2]!.problem).toBeUndefined();
  });

  it("writes two purchases in one message into two different rows, one API call per tab", async () => {
    const fake = new FakeSheets();
    const service = new BudgetSheetService(fake, options);
    const prepared = await service.prepare(
      "x",
      async () =>
        intent([
          { block: "expense", name: "Кофе", amount: 3.5, currency: "EUR", date: "2026-12-03", column: "actual" },
          { block: "expense", name: "Такси", amount: 12, currency: "EUR", date: "2026-12-04", column: "actual" },
          { block: "expense", name: "Пицца", amount: 9, currency: "EUR", date: "2027-01-02", column: "actual" },
        ]),
      now,
    );
    const written = await service.commit(prepared.items);
    expect(written.map((w) => w.label)).toEqual(["03.12 Кофе", "04.12 Такси", "02.01 Пицца"]);
    expect(fake.writes).toHaveLength(2);
    expect(fake.writes[0]!.tab).toBe("Dec 2026");
    const addrs = fake.writes[0]!.writes.map((w) => w.a1);
    expect(addrs).toEqual(["K24", "M24", "K25", "M25"]);
    // Only the amount cells are formatted, not the names.
    expect(fake.formatted[0]!.cells).toEqual([
      { row: 23, col: 12 },
      { row: 24, col: 12 },
    ]);
  });

  it("refuses to commit an item with a problem", async () => {
    const service = new BudgetSheetService(new FakeSheets(), options);
    await expect(
      service.commit([
        { item: { block: "expense", name: "A", amount: 1, currency: "EUR", date: "2027-05-01", column: "actual" }, tab: null, problem: "нет вкладки" },
      ]),
    ).rejects.toThrow(PlanError);
  });

  it("undoes a write and restores the old values", async () => {
    const fake = new FakeSheets();
    const service = new BudgetSheetService(fake, options);
    const prepared = await service.prepare(
      "x",
      async () => intent([{ block: "bill", name: "Internet", amount: 9.9, currency: "EUR", date: "2026-12-04", column: "actual" }]),
      now,
    );
    const [written] = await service.commit(prepared.items);
    expect(fake.tabs["Dec 2026"]!.values[24]![18]).toBe(9.9);
    await service.undo(written!.tab, written!.changes);
    expect(fake.tabs["Dec 2026"]!.values[24]![18]).toBe("");
    expect(fake.tabs["Dec 2026"]!.values[24]![15]).toBe(false);
  });

  it("will not undo over a manual edit", async () => {
    const fake = new FakeSheets();
    const service = new BudgetSheetService(fake, options);
    const prepared = await service.prepare(
      "x",
      async () => intent([{ block: "expense", name: "Кофе", amount: 3.5, currency: "EUR", date: "2026-12-04", column: "actual" }]),
      now,
    );
    const [written] = await service.commit(prepared.items);
    fake.tabs["Dec 2026"]!.formulas[23]![12] = 99;
    await expect(service.undo(written!.tab, written!.changes)).rejects.toThrow(/вручную/);
  });
});
