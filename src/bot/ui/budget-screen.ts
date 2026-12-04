import { InlineKeyboard, Keyboard } from "grammy";
import type { BudgetItem } from "../../ai/budget-intent.js";
import type { PreparedItem, WrittenItem } from "../../sheets/budget-service.js";
import type { BlockKind } from "../../sheets/layout.js";
import type { BalancePreview } from "../../sheets/cards.js";
import type { AccountBalance } from "../../sheets/layout.js";
import type { MonthSummary } from "../../sheets/summary.js";
import { escapeHtml } from "./html.js";

const BLOCK_LABEL: Record<BlockKind, string> = {
  income: "➕ Доход",
  expense: "➖ Расход",
  bill: "🧾 Счёт",
  savings: "🏦 Накопления",
  debt: "💳 Долг",
};

export function formatMoney(amount: number, currency: string): string {
  const symbol = currency === "EUR" ? "€" : `${currency} `;
  return `${symbol}${amount.toFixed(2)}`;
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function itemLine(item: BudgetItem): string {
  const plan = item.column === "planned" ? " (план)" : "";
  return `${BLOCK_LABEL[item.block]}${plan} · <b>${escapeHtml(item.name)}</b> — ${formatMoney(item.amount, item.currency)}`;
}

function formatBalanceLine(balance: BalancePreview, currency: string): string {
  const sign = balance.delta >= 0 ? "+" : "−";
  const move = `${sign}${formatMoney(Math.abs(balance.delta), currency)}`;
  if (balance.skip) return `💳 ${escapeHtml(balance.card)} ${move} · ${escapeHtml(balance.skip)}`;
  return `💳 ${escapeHtml(balance.card)} ${move} · ${formatMoney(balance.before ?? 0, currency)} → ${formatMoney(balance.after ?? 0, currency)}`;
}

export function hasProblems(items: PreparedItem[]): boolean {
  return items.some((item) => Boolean(item.problem));
}

export function formatBudgetPreview(items: PreparedItem[], transcript?: string): string {
  const lines: string[] = [];
  if (transcript) lines.push(`🎙 <i>«${escapeHtml(transcript)}»</i>`, "");
  lines.push("<b>Проверь перед записью</b>", "");
  items.forEach((prepared, index) => {
    const { item } = prepared;
    const meta = [`📅 ${formatDate(item.date)}`, prepared.tab ? `вкладка ${escapeHtml(prepared.tab)}` : null];
    if (item.account) meta.push(`счёт ${escapeHtml(item.account)}`);
    lines.push(`${index + 1}. ${itemLine(item)}`);
    lines.push(`    ${meta.filter(Boolean).join(" · ")}`);
    if (prepared.balance) lines.push(`    ${formatBalanceLine(prepared.balance, item.currency)}`);
    if (prepared.problem) lines.push(`    ⚠️ ${escapeHtml(prepared.problem)}`);
  });
  if (hasProblems(items)) {
    lines.push("", "Исправь сообщение и отправь заново.");
  }
  return lines.join("\n");
}

export function formatBudgetWritten(written: WrittenItem[]): string {
  const lines = ["✅ <b>Записано в таблицу</b>", ""];
  for (const entry of written) {
    const cells = entry.changes.map((change) => change.a1).join(", ");
    lines.push(`${itemLine(entry.item)}`);
    lines.push(`    ${escapeHtml(entry.tab)} · «${escapeHtml(entry.label)}» · ${cells}`);
  }
  return lines.join("\n");
}

export function budgetConfirmKeyboard(pendingId: string, canConfirm: boolean, itemCount = 1): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (canConfirm) keyboard.text("✅ Записать", `bud:ok:${pendingId}`);
  keyboard.text("✖️ Отмена", `bud:no:${pendingId}`).row();
  if (itemCount === 1) {
    keyboard.text("✏️ Изменить название", `bud:ren:${pendingId}:0`);
  } else {
    for (let i = 0; i < Math.min(itemCount, 8); i += 1) keyboard.text(`✏️ ${i + 1}`, `bud:ren:${pendingId}:${i}`);
  }
  return keyboard;
}

export function budgetUndoKeyboard(batchId: string): InlineKeyboard {
  return new InlineKeyboard().text("↩️ Откатить", `bud:undo:${batchId}`);
}

export const SHEET_MENU = {
  BALANCES: "💳 Балансы",
  SUMMARY: "📊 Итоги месяца",
  UNDO: "↩️ Откатить последнее",
} as const;

export function sheetMenuKeyboard(): Keyboard {
  return new Keyboard().text(SHEET_MENU.BALANCES).text(SHEET_MENU.SUMMARY).row().text(SHEET_MENU.UNDO).resized().persistent();
}

export function formatSheetStart(): string {
  return [
    "🐷 <b>Piggy Box</b>",
    "",
    "Пиши или наговаривай траты, доходы, счета и накопления. Я покажу разбор и запишу в таблицу после «✅ Записать».",
    "",
    "Примеры в /help.",
  ].join("\n");
}

export function formatSheetHelp(): string {
  return [
    "🐷 <b>Piggy Box</b>",
    "",
    "<b>Текстом или голосом</b>",
    "<code>5 евро паскуччи</code>",
    "<code>вчера такси 12 евро</code>",
    "<code>3 декабря кофе 3.50 и круассан 2</code>",
    "<code>оплатил интернет 9.90</code>",
    "<code>пришла стипендия 800</code>",
    "<code>отложил 100 на отпуск</code>",
    "<code>запланируй аренду 650</code>",
    "",
    "Дата берётся из фразы, иначе сегодня. Вкладка месяца выбирается по дате.",
    "",
    "<b>Меню</b>",
    `${SHEET_MENU.BALANCES} или /balance — остатки по картам из шапки таблицы`,
    `${SHEET_MENU.SUMMARY} или /summary — план и факт по блокам и анализ трат`,
    "/analysis или «анализ за неделю», «анализ за ноябрь» — на что ушли деньги за период",
    `${SHEET_MENU.UNDO} или /undo — вернуть ячейки как были`,
  ].join("\n");
}

export function formatMonthSummary(tab: string, summary: MonthSummary, currency: string): string {
  const rows: [string, BlockKind][] = [
    ["Доходы", "income"],
    ["Расходы", "expense"],
    ["Счета", "bill"],
    ["Накопления", "savings"],
    ["Долги", "debt"],
  ];
  const lines = [`📊 <b>${escapeHtml(tab)}</b>`, "", "<i>план → факт</i>"];
  for (const [label, kind] of rows) {
    const totals = summary[kind];
    lines.push(
      totals
        ? `${label}: ${formatMoney(totals.planned, currency)} → <b>${formatMoney(totals.actual, currency)}</b>`
        : `${label}: блок не найден`,
    );
  }
  if (summary.left !== null) lines.push("", `Остаток (доходы − всё потраченное): <b>${formatMoney(summary.left, currency)}</b>`);
  return lines.join("\n");
}

export function formatAccountBalances(tab: string, balances: AccountBalance[], currency: string): string {
  const lines = [`💳 <b>Балансы</b> · ${escapeHtml(tab)}`, ""];
  for (const balance of balances.filter((item) => !item.isTotal)) {
    lines.push(`${escapeHtml(balance.name)}: <b>${formatMoney(balance.amount, currency)}</b>`);
  }
  const total = balances.find((item) => item.isTotal);
  if (total) lines.push("", `Всего: <b>${formatMoney(total.amount, currency)}</b>`);
  lines.push("", "<i>Цифры берутся из шапки таблицы как есть.</i>");
  return lines.join("\n");
}
