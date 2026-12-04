import type { BudgetIntent, BudgetItem, ParseContext } from "../ai/budget-intent.js";
import type { SheetsClient } from "./client.js";
import { detectAccountBalances, detectLayout, existingNames, type AccountBalance, type CellValue, type Grid, type MonthLayout } from "./layout.js";
import { planWrite, PlanError, sameCellValue, type CellChange } from "./plan.js";
import { summarizeMonth, type MonthSummary } from "./summary.js";
import { resolveTab, tabNameForDate, todayIso } from "./tabs.js";

export type BudgetServiceOptions = {
  timeZone: string;
  currency: string;
  accounts: string[];
  /** Range read from each month tab. The template fits in A1:BB200. */
  readRange?: string;
};

export type PreparedItem = {
  item: BudgetItem;
  tab: string | null;
  /** Why this item cannot be written. Shown in the preview; confirm stays off while any item has one. */
  problem?: string;
};

export type Prepared = {
  intent: BudgetIntent;
  items: PreparedItem[];
};

export type WrittenItem = {
  item: BudgetItem;
  tab: string;
  label: string;
  changes: CellChange[];
};

export type Parser = (text: string, ctx: ParseContext) => Promise<BudgetIntent>;

type TabState = { layout: MonthLayout; values: Grid; formulas: Grid };

export class BudgetSheetService {
  private readonly readRange: string;

  constructor(
    private readonly client: SheetsClient,
    private readonly options: BudgetServiceOptions,
  ) {
    this.readRange = options.readRange ?? "A1:BB200";
  }

  private async loadTab(tab: string): Promise<TabState> {
    const { values, formulas } = await this.client.readTab(tab, this.readRange);
    return { layout: detectLayout(values), values, formulas };
  }

  async prepare(text: string, parse: Parser, now: Date = new Date()): Promise<Prepared> {
    const today = todayIso(this.options.timeZone, now);
    const tabs = await this.client.listTabs();
    const currentTab = resolveTab(today, tabs);
    const current = currentTab ? await this.loadTab(currentTab) : null;

    const intent = await parse(text, {
      today,
      timeZone: this.options.timeZone,
      currency: this.options.currency,
      accounts: this.options.accounts,
      existingNames: current ? existingNames(current.layout, current.values) : {},
    });

    const layouts = new Map<string, MonthLayout>();
    if (currentTab && current) layouts.set(currentTab, current.layout);

    const items: PreparedItem[] = [];
    for (const item of intent.items) {
      const tab = resolveTab(item.date, tabs);
      if (!tab) {
        items.push({ item, tab: null, problem: `Нет вкладки «${tabNameForDate(item.date)}»` });
        continue;
      }
      if (item.currency !== this.options.currency) {
        items.push({ item, tab, problem: `Таблица в ${this.options.currency}, а сумма в ${item.currency}` });
        continue;
      }
      let layout = layouts.get(tab);
      if (!layout) {
        layout = (await this.loadTab(tab)).layout;
        layouts.set(tab, layout);
      }
      if (!layout[item.block]) {
        items.push({ item, tab, problem: `На вкладке «${tab}» не найден блок ${item.block.toUpperCase()}` });
        continue;
      }
      items.push({ item, tab });
    }
    return { intent, items };
  }

  /** Totals for the month of `now`, read from the sheet. */
  async monthSummary(now: Date = new Date()): Promise<{ tab: string; summary: MonthSummary }> {
    const today = todayIso(this.options.timeZone, now);
    const tab = resolveTab(today, await this.client.listTabs());
    if (!tab) throw new PlanError(`Нет вкладки «${tabNameForDate(today)}».`);
    const state = await this.loadTab(tab);
    return { tab, summary: summarizeMonth(state.layout, state.values) };
  }

  /** Card balances from the tiles at the top of the current month tab. */
  async accountBalances(now: Date = new Date()): Promise<{ tab: string; balances: AccountBalance[] }> {
    const today = todayIso(this.options.timeZone, now);
    const tab = resolveTab(today, await this.client.listTabs());
    if (!tab) throw new PlanError(`Нет вкладки «${tabNameForDate(today)}».`);
    const { values } = await this.client.readTab(tab, this.readRange);
    const balances = detectAccountBalances(values);
    if (balances.length === 0) {
      throw new PlanError("Не нашёл блок с остатками по картам вверху вкладки (UNICREDIT, REVOLUT, TOTAL…).");
    }
    return { tab, balances };
  }

  /** Re-reads each tab right before writing, so the plan reflects manual edits made since the preview. */
  async commit(items: PreparedItem[]): Promise<WrittenItem[]> {
    const byTab = new Map<string, BudgetItem[]>();
    for (const prepared of items) {
      if (prepared.problem || !prepared.tab) throw new PlanError(prepared.problem ?? "Нет вкладки");
      byTab.set(prepared.tab, [...(byTab.get(prepared.tab) ?? []), prepared.item]);
    }

    const written: WrittenItem[] = [];
    for (const [tab, tabItems] of byTab) {
      const state = await this.loadTab(tab);
      const tabWritten: WrittenItem[] = [];
      for (const item of tabItems) {
        const block = state.layout[item.block];
        if (!block) throw new PlanError(`На вкладке «${tab}» не найден блок ${item.block.toUpperCase()}`);
        const plan = planWrite(block, state.values, state.formulas, {
          block: item.block,
          name: item.name,
          amountCents: Math.round(item.amount * 100),
          date: item.date,
          column: item.column,
        });
        // Apply to the local copy so the next item in the same message sees this row as taken.
        for (const change of plan.changes) {
          setCell(state.values, change.row, change.col, change.after);
          setCell(state.formulas, change.row, change.col, change.after);
        }
        tabWritten.push({ item, tab, label: plan.label, changes: plan.changes });
      }
      await this.client.writeCells(
        tab,
        tabWritten.flatMap((entry) => entry.changes.map((change) => ({ a1: change.a1, value: change.after }))),
      );
      written.push(...tabWritten);
    }
    return written;
  }

  /** Restores the cells a write changed, unless someone edited them since. */
  async undo(tab: string, changes: CellChange[]): Promise<void> {
    const checked = changes.filter((change) => change.kind !== "date");
    const current = await this.client.readCells(
      tab,
      checked.map((change) => change.a1),
    );
    const edited = checked.filter((change, index) => !sameCellValue(current[index] ?? null, change.after));
    if (edited.length > 0) {
      throw new PlanError(
        `Ячейки ${edited.map((change) => change.a1).join(", ")} уже изменены вручную. Откати руками.`,
      );
    }
    await this.client.writeCells(
      tab,
      changes.map((change) => ({ a1: change.a1, value: restoreValue(change.before, change.kind) })),
    );
  }
}

function setCell(grid: Grid, row: number, col: number, value: CellValue): void {
  while (grid.length <= row) grid.push([]);
  const line = grid[row]!;
  while (line.length <= col) line.push(null);
  line[col] = value;
}

function restoreValue(before: CellValue, kind: CellChange["kind"]): string | number | boolean {
  if (before === null) return kind === "checkbox" ? false : "";
  return before;
}
