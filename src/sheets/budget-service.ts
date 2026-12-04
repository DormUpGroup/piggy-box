import type { BudgetIntent, BudgetItem, ParseContext } from "../ai/budget-intent.js";
import type { SheetsClient } from "./client.js";
import { extractEntries, sumPlanned, type SpendEntry } from "../analysis/entries.js";
import { pad2 } from "../analysis/period.js";
import { cellA1 } from "./a1.js";
import { BALANCE_SIGN, matchCard, planBalanceChanges, previewBalance, type BalancePreview } from "./cards.js";
import { BLOCK_KINDS, detectAccountBalances, detectLayout, existingNames, type AccountBalance, type CellValue, type Grid, type MonthLayout } from "./layout.js";
import { planWrite, PlanError, sameCellValue, type CellChange } from "./plan.js";
import { summarizeMonth, type MonthSummary } from "./summary.js";
import { resolveTab, tabNameForDate, todayIso } from "./tabs.js";

export type BudgetServiceOptions = {
  timeZone: string;
  currency: string;
  accounts: string[];
  /** Card charged when the message names none. Matched against the header tiles by name. */
  defaultAccount?: string;
  /** Range read from each month tab. The template fits in A1:BB200. */
  readRange?: string;
};

export type PreparedItem = {
  item: BudgetItem;
  tab: string | null;
  /** How the card balance tile will move. Absent when there is nothing to update. */
  balance?: BalancePreview;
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

type TabState = { layout: MonthLayout; values: Grid; formulas: Grid; tiles: AccountBalance[] };

export class BudgetSheetService {
  private readonly readRange: string;

  constructor(
    private readonly client: SheetsClient,
    private readonly options: BudgetServiceOptions,
  ) {
    this.readRange = options.readRange ?? "A1:BB200";
  }

  private async loadTab(tab: string): Promise<TabState> {
    const [{ values, formulas }, merges] = await Promise.all([
      this.client.readTab(tab, this.readRange),
      this.client.readMerges(tab),
    ]);
    return { layout: detectLayout(values, merges), values, formulas, tiles: detectAccountBalances(values, merges) };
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
      accounts: current && current.tiles.length > 0 ? current.tiles.filter((t) => !t.isTotal).map((t) => t.name) : this.options.accounts,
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
      items.push(this.withBalance({ item, tab }, tab === currentTab ? current : null));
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

  /**
   * Card balances only move for entries on the current month tab. Each month tab has its own tiles,
   * and the bot does not guess how they carry over.
   */
  private withBalance(prepared: PreparedItem, state: TabState | null): PreparedItem {
    const { item } = prepared;
    if (!state || state.tiles.length === 0 || item.column !== "actual") return prepared;

    const card = matchCard(item.account || this.options.defaultAccount, state.tiles);
    if (!card) {
      if (item.account) {
        const known = state.tiles.filter((tile) => !tile.isTotal).map((tile) => tile.name).join(", ");
        return { ...prepared, problem: `Не нашёл карту «${item.account}» в шапке таблицы (там: ${known})` };
      }
      return prepared;
    }
    const delta = Math.round(BALANCE_SIGN[item.block] * item.amount * 100) / 100;
    return { ...prepared, balance: previewBalance(card, delta, state.values, state.formulas) };
  }

  /** Paid expenses and bills of one month, or null when the tab does not exist. */
  async readSpending(
    year: number,
    month: number,
  ): Promise<{ tab: string; entries: SpendEntry[]; planExpense: number; planBills: number } | null> {
    const tab = resolveTab(`${year}-${pad2(month)}-01`, await this.client.listTabs());
    if (!tab) return null;
    const state = await this.loadTab(tab);
    return {
      tab,
      entries: extractEntries(state.layout, state.values, year),
      planExpense: sumPlanned(state.layout.expense, state.values),
      planBills: sumPlanned(state.layout.bill, state.values),
    };
  }

  /** What the bot found on the current tab, for /debug_sheet. */
  async debugReport(now: Date = new Date()): Promise<string> {
    const today = todayIso(this.options.timeZone, now);
    const tabs = await this.client.listTabs();
    const tab = resolveTab(today, tabs);
    const lines = [`Вкладки: ${tabs.join(", ")}`, `Текущая: ${tab ?? `нет «${tabNameForDate(today)}»`}`];
    if (!tab) return lines.join("\n");
    const state = await this.loadTab(tab);
    for (const kind of BLOCK_KINDS) {
      const block = state.layout[kind];
      lines.push(
        block
          ? `${kind}: имя ${cellA1(block.headerRow, block.nameCol)}, план ${cellA1(block.headerRow, block.plannedCol)}, факт ${cellA1(block.headerRow, block.actualCol)}, строки ${block.firstDataRow + 1}–${block.lastDataRow + 1}`
          : `${kind}: НЕ НАЙДЕН`,
      );
    }
    lines.push(
      state.tiles.length > 0
        ? `Плитки: ${state.tiles.map((tile) => `${tile.name} ${cellA1(tile.row, tile.col)}=${tile.amount}`).join("; ")}`
        : "Плитки с остатками: НЕ НАЙДЕНЫ",
    );
    return lines.join("\n");
  }

  /** Card balances from the tiles at the top of the current month tab. */
  async accountBalances(now: Date = new Date()): Promise<{ tab: string; balances: AccountBalance[] }> {
    const today = todayIso(this.options.timeZone, now);
    const tab = resolveTab(today, await this.client.listTabs());
    if (!tab) throw new PlanError(`Нет вкладки «${tabNameForDate(today)}».`);
    const { tiles: balances } = await this.loadTab(tab);
    if (balances.length === 0) {
      throw new PlanError("Не нашёл блок с остатками по картам вверху вкладки (UNICREDIT, REVOLUT, TOTAL…).");
    }
    return { tab, balances };
  }

  /** Re-reads each tab right before writing, so the plan reflects manual edits made since the preview. */
  async commit(items: PreparedItem[]): Promise<WrittenItem[]> {
    const byTab = new Map<string, PreparedItem[]>();
    for (const prepared of items) {
      if (prepared.problem || !prepared.tab) throw new PlanError(prepared.problem ?? "Нет вкладки");
      byTab.set(prepared.tab, [...(byTab.get(prepared.tab) ?? []), prepared]);
    }

    const written: WrittenItem[] = [];
    for (const [tab, tabItems] of byTab) {
      const state = await this.loadTab(tab);
      const tabWritten: WrittenItem[] = [];
      for (const prepared of tabItems) {
        const item = prepared.item;
        const block = state.layout[item.block];
        if (!block) throw new PlanError(`На вкладке «${tab}» не найден блок ${item.block.toUpperCase()}`);
        const plan = planWrite(block, state.values, state.formulas, {
          block: item.block,
          name: item.name,
          amountCents: Math.round(item.amount * 100),
          date: item.date,
          column: item.column,
        });
        const changes = [...plan.changes];
        if (prepared.balance && !prepared.balance.skip) {
          const tile = state.tiles.find((candidate) => !candidate.isTotal && candidate.name === prepared.balance!.card);
          if (tile) changes.push(...planBalanceChanges(state.tiles, tile, prepared.balance.delta, state.values, state.formulas));
        }
        // Apply to the local copy so the next item in the same message sees this row as taken.
        for (const change of changes) {
          setCell(state.values, change.row, change.col, change.after);
          setCell(state.formulas, change.row, change.col, change.after);
        }
        tabWritten.push({ item, tab, label: plan.label, changes });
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
