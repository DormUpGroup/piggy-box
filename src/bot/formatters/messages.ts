import type { AccountType, BalanceAccuracyStatus } from "@prisma/client";
import type { AccountBalanceView } from "../../domain/accounts.js";
import { groupBalancesByCurrency } from "../../domain/accounts.js";
import { accuracyEmoji, accuracyLabel } from "../../finance/balance.js";
import { formatMinor } from "../../finance/money.js";
import type { SpendReport } from "../../domain/reports.js";

const ACCOUNT_TYPE_EMOJI: Record<AccountType, string> = {
  BANK: "🏦",
  CARD: "💳",
  CASH: "💵",
  WALLET: "👛",
  OTHER: "📂",
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatBalanceMessage(balances: AccountBalanceView[]): string {
  if (balances.length === 0) {
    return "💰 <b>Мои финансы</b>\n\nСчетов пока нет.\nСоздайте первый через «💳 Счета».";
  }

  const groups = groupBalancesByCurrency(balances);
  const lines: string[] = ["💰 <b>Мои финансы</b>", ""];

  for (const [currency, group] of groups) {
    lines.push(`Всего (${currency}): ${formatMinor(group.totalMinor, currency, { html: true })}`);
    lines.push("");
    for (const account of group.accounts) {
      const emoji = ACCOUNT_TYPE_EMOJI[account.type];
      const status = `${accuracyEmoji(account.accuracyStatus)} ${accuracyLabel(account.accuracyStatus)}`;
      lines.push(
        `${emoji} <b>${escapeHtml(account.name)}</b> — ${formatMinor(account.amountMinor, account.currency)}`,
      );
      lines.push(`   ${status}`);
    }
    lines.push("");
  }

  const updated = new Date();
  lines.push(
    `Обновлено: сегодня, ${pad(updated.getHours())}:${pad(updated.getMinutes())}`,
  );
  lines.push("");
  lines.push("<i>Расчётный остаток ≠ подтверждённый банковский.</i>");

  return lines.join("\n");
}

export function formatTransactionNotice(input: {
  merchant?: string;
  amountMinor: bigint;
  currency: string;
  signed: "expense" | "income" | "transfer" | "adjustment";
  categoryName?: string;
  categoryEmoji?: string;
  accountName: string;
  accountType: AccountType;
  balanceMinor: bigint;
  balanceStatus: BalanceAccuracyStatus;
}): string {
  const title = input.merchant
    ? `${input.categoryEmoji ?? "🧾"} <b>${escapeHtml(input.merchant)}</b>`
    : `${input.categoryEmoji ?? "🧾"} <b>Операция</b>`;

  let amountLine: string;
  if (input.signed === "expense") {
    amountLine = formatMinor(-input.amountMinor, input.currency, { signed: true, html: true });
  } else if (input.signed === "income") {
    amountLine = formatMinor(input.amountMinor, input.currency, { signed: true, html: true });
  } else if (input.signed === "adjustment") {
    amountLine = `Корректировка: ${formatMinor(input.amountMinor, input.currency, { signed: true, html: true })}`;
  } else {
    amountLine = `Перевод: ${formatMinor(input.amountMinor, input.currency, { html: true })}`;
  }

  const lines = [title, "", amountLine];

  if (input.categoryName) {
    lines.push(`Категория: ${escapeHtml(input.categoryName)}`);
  }

  lines.push(
    `${ACCOUNT_TYPE_EMOJI[input.accountType]} ${escapeHtml(input.accountName)}`,
  );
  lines.push(
    `💰 Остаток: ${formatMinor(input.balanceMinor, input.currency)} ${accuracyEmoji(input.balanceStatus)}`,
  );

  return lines.join("\n");
}

export function formatAccountsList(balances: AccountBalanceView[]): string {
  if (balances.length === 0) {
    return "💳 <b>Счета</b>\n\nПока пусто. Нажмите «➕ Создать счёт».";
  }

  const lines = ["💳 <b>Счета</b>", ""];
  for (const a of balances) {
    lines.push(
      `${ACCOUNT_TYPE_EMOJI[a.type]} <b>${escapeHtml(a.name)}</b> (${a.currency})`,
    );
    lines.push(
      `   ${formatMinor(a.amountMinor, a.currency)} · ${accuracyEmoji(a.accuracyStatus)} ${accuracyLabel(a.accuracyStatus)}`,
    );
  }
  return lines.join("\n");
}

export function formatSpendReport(report: SpendReport): string {
  const lines = [
    "📊 <b>Расходы</b>",
    "",
    `Период: ${escapeHtml(report.periodLabel)}`,
    "",
  ];

  if (report.operationCount === 0) {
    lines.push("Операций за период нет.");
    return lines.join("\n");
  }

  for (const cat of report.byCategory) {
    lines.push(
      `${cat.emoji} ${escapeHtml(cat.name)}: ${formatMinor(cat.totalMinor, report.currency)}`,
    );
  }

  lines.push("");
  lines.push(`<b>Всего: ${formatMinor(report.totalMinor, report.currency)}</b>`);
  lines.push(`Операций: ${report.operationCount}`);

  return lines.join("\n");
}

export function formatReconciliation(input: {
  accountName: string;
  currency: string;
  estimatedMinor: bigint;
  actualMinor: bigint;
  deltaMinor: bigint;
}): string {
  const lines = [
    `🏦 <b>Сверка ${escapeHtml(input.accountName)}</b>`,
    "",
    `Расчётный баланс: ${formatMinor(input.estimatedMinor, input.currency)}`,
    `Фактический баланс: ${formatMinor(input.actualMinor, input.currency)}`,
    "",
  ];

  if (input.deltaMinor === 0n) {
    lines.push("✅ Расхождений нет. Баланс сверен.");
  } else {
    lines.push(
      `⚠️ Расхождение: ${formatMinor(input.deltaMinor, input.currency, { signed: true })}`,
    );
    lines.push("");
    lines.push("Подтвердите корректировку или отмените.");
  }

  return lines.join("\n");
}

export function formatHelp(): string {
  return [
    "🐷 <b>FinanceBot</b> — личный бухгалтер",
    "",
    "<b>Команды</b>",
    "/balance — балансы",
    "/accounts — счета",
    "/add — добавить операцию",
    "/transactions — последние операции",
    "/report — отчёт по расходам",
    "/reconcile — сверка",
    "/settings — настройки",
    "/help — справка",
    "",
    "<b>Быстрый ввод</b>",
    "<code>Потратил 12 евро на обед</code>",
    "<code>Получил 150 евро</code>",
    "<code>Перевёл 200 евро с Revolut на Cash</code>",
    "",
    "Phase 1: ручной учёт. Автоуведомления и AI — позже.",
  ].join("\n");
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

export { ACCOUNT_TYPE_EMOJI };
