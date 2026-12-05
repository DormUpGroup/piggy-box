import { describe, expect, it } from "vitest";
import type { BudgetIntent } from "../../src/ai/budget-intent.js";
import { matchCard } from "../../src/sheets/cards.js";
import { BudgetSheetService } from "../../src/sheets/budget-service.js";
import type { CellWrite, SheetsClient } from "../../src/sheets/client.js";
import { detectAccountBalances, type CellValue, type Grid } from "../../src/sheets/layout.js";
import { buildMonthGrid } from "./fixture.js";

const tiles = detectAccountBalances(buildMonthGrid().values);

describe("matchCard", () => {
  it("matches exact, accented and prefix names, never TOTAL", () => {
    expect(matchCard("Revolut", tiles)?.name).toBe("REVOLUT");
    expect(matchCard("unicredit", tiles)?.name).toBe("UNICREDIT");
    expect(matchCard("Crédit Agricole", tiles)?.name).toBe("CREDIT AGR");
    expect(matchCard("Credit Agr", tiles)?.name).toBe("CREDIT AGR");
    expect(matchCard("total", tiles)).toBeNull();
    expect(matchCard("Monzo", tiles)).toBeNull();
    expect(matchCard(null, tiles)).toBeNull();
  });
});

class Fake implements SheetsClient {
  async readMerges() {
    return [];
  }
  tabs: Record<string, { values: Grid; formulas: Grid }> = { "Dec 2026": buildMonthGrid(), "Jan 2027": buildMonthGrid() };
  async listTabs() {
    return Object.keys(this.tabs);
  }
  async readTab(tab: string) {
    return { values: structuredClone(this.tabs[tab]!.values), formulas: structuredClone(this.tabs[tab]!.formulas) };
  }
  private pos(a1: string) {
    const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
    let col = 0;
    for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
    return { row: Number(m[2]) - 1, col: col - 1 };
  }
  async readCells(tab: string, cells: string[]): Promise<CellValue[]> {
    return cells.map((a1) => {
      const { row, col } = this.pos(a1);
      return this.tabs[tab]!.formulas[row]?.[col] ?? null;
    });
  }
  async writeCells(tab: string, writes: CellWrite[]) {
    for (const w of writes) {
      const { row, col } = this.pos(w.a1);
      this.tabs[tab]!.values[row]![col] = w.value;
      this.tabs[tab]!.formulas[row]![col] = w.value;
    }
  }
}

const now = new Date("2026-12-04T10:00:00Z");
const options = { timeZone: "Europe/Rome", currency: "EUR", accounts: [], defaultAccount: "Unicredit" };
const item = (over: Partial<BudgetIntent["items"][number]>): BudgetIntent["items"][number] => ({
  block: "expense", name: "Кофе", amount: 5, currency: "EUR", date: "2026-12-04", column: "actual", ...over,
});
const run = async (fake: Fake, items: BudgetIntent["items"]) => {
  const service = new BudgetSheetService(fake, options);
  const prepared = await service.prepare("x", async () => ({ items, clarification: null }), now);
  return { service, prepared };
};
// Tile cells in the fixture: UNICREDIT AH5 col 33 -> "AH5", REVOLUT AL5, TOTAL AN5, CREDIT AGR AJ5.
const cell = (fake: Fake, a1: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  return fake.tabs["Dec 2026"]!.values[Number(m[2]) - 1]![col - 1];
};

describe("card balances", () => {
  it("charges Unicredit by default and lowers TOTAL too", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [item({})]);
    expect(prepared.items[0]!.balance).toMatchObject({ card: "UNICREDIT", delta: -5, before: 1500, after: 1495 });
    await service.commit(prepared.items);
    expect(cell(fake, "AH5")).toBe(1495);
    expect(cell(fake, "AN5")).toBe(3815.55);
    expect(cell(fake, "AL5")).toBe(1080);
  });

  it("charges the named card", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [item({ account: "Revolut" })]);
    await service.commit(prepared.items);
    expect(cell(fake, "AL5")).toBe(1075);
    expect(cell(fake, "AH5")).toBe(1500);
  });

  it("adds income to the card", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [item({ block: "income", name: "Стипендия", amount: 800 })]);
    await service.commit(prepared.items);
    expect(cell(fake, "AH5")).toBe(2300);
  });

  it("applies two items on the same card one after another", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [item({ amount: 5 }), item({ name: "Такси", amount: 12 })]);
    await service.commit(prepared.items);
    expect(cell(fake, "AH5")).toBe(1483);
  });

  it("does not move balances for planned entries or for another month", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [
      item({ column: "planned", block: "bill", name: "Rent" }),
      item({ date: "2027-01-03", name: "Пицца" }),
    ]);
    expect(prepared.items.map((p) => p.balance)).toEqual([undefined, undefined]);
    await service.commit(prepared.items);
    expect(cell(fake, "AH5")).toBe(1500);
  });

  it("blocks an unknown card instead of guessing", async () => {
    const { prepared } = await run(new Fake(), [item({ account: "Monzo" })]);
    expect(prepared.items[0]!.problem).toMatch(/Monzo.*UNICREDIT/);
  });

  it("leaves a formula tile alone and says so", async () => {
    const fake = new Fake();
    fake.tabs["Dec 2026"]!.formulas[4]![33] = "=SUM(A1:A3)";
    const { service, prepared } = await run(fake, [item({})]);
    expect(prepared.items[0]!.balance?.skip).toMatch(/формула/);
    await service.commit(prepared.items);
    expect(fake.tabs["Dec 2026"]!.formulas[4]![33]).toBe("=SUM(A1:A3)");
  });

  it("leaves TOTAL alone when it is a formula but still moves the card", async () => {
    const fake = new Fake();
    fake.tabs["Dec 2026"]!.formulas[4]![39] = "=SUM(AH5:AL5)";
    const { service, prepared } = await run(fake, [item({})]);
    await service.commit(prepared.items);
    expect(cell(fake, "AH5")).toBe(1495);
    expect(fake.tabs["Dec 2026"]!.formulas[4]![39]).toBe("=SUM(AH5:AL5)");
  });

  it("undo restores the balances", async () => {
    const fake = new Fake();
    const { service, prepared } = await run(fake, [item({ account: "Revolut" })]);
    const [written] = await service.commit(prepared.items);
    await service.undo(written!.tab, written!.changes);
    expect(cell(fake, "AL5")).toBe(1080);
    expect(cell(fake, "AN5")).toBe(3820.55);
  });
});

describe("debug report", () => {
  it("lists blocks with cells and the card tiles with addresses", async () => {
    const service = new BudgetSheetService(new Fake(), options);
    const report = await service.debugReport(now);
    expect(report).toContain("Текущая: Dec 2026");
    expect(report).toMatch(/expense: имя K22, план L22, факт M22, строки 24–/);
    expect(report).toContain("UNICREDIT AH5=1500");
    expect(report).toContain("TOTAL AN5=3820.55");
  });
});
