import { InlineKeyboard } from "grammy";
import type { BudgetItem } from "../../ai/budget-intent.js";
import type { PreparedItem, WrittenItem } from "../../sheets/budget-service.js";
import type { BlockKind } from "../../sheets/layout.js";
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

export function budgetConfirmKeyboard(pendingId: string, canConfirm: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (canConfirm) keyboard.text("✅ Записать", `bud:ok:${pendingId}`);
  return keyboard.text("✖️ Отмена", `bud:no:${pendingId}`);
}

export function budgetUndoKeyboard(batchId: string): InlineKeyboard {
  return new InlineKeyboard().text("↩️ Откатить", `bud:undo:${batchId}`);
}
