import type { AccountType, BalanceAccuracyStatus } from "@prisma/client";
import type { AccountBalanceView } from "../../domain/accounts.js";
import { groupBalancesByCurrency } from "../../domain/accounts.js";
import { presentAccuracy } from "../../finance/balance.js";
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
    return "🐷 <b>Piggy Box</b>\n\nСчетов пока нет.\nСоздайте первый через «💳 Счета».";
  }

  const groups = groupBalancesByCurrency(balances);
  const lines: string[] = ["🐷 <b>Piggy Box</b>", ""];

  for (const [currency, group] of groups) {
    lines.push(`<b>Всего ${currency}</b>`);
    lines.push(formatMinor(group.totalMinor, currency, { html: true }));
    lines.push("");
    for (const account of group.accounts) {
      const emoji = ACCOUNT_TYPE_EMOJI[account.type];
      if (!account.countsAsAsset) {
        const funding = account.linkedFundingName
          ? `привязана к ${escapeHtml(account.linkedFundingName)}`
          : "привязана к другому счёту";
        lines.push(`${emoji} <b>${escapeHtml(account.name)}</b> — ${funding}`);
        lines.push("   В итоге валюты не суммируется");
        continue;
      }
      const status = presentAccuracy(account);
      lines.push(
        `${emoji} <b>${escapeHtml(account.name)}</b>`,
      );
      lines.push(`   ${formatMinor(account.amountMinor, account.currency, { html: true })}`);
      lines.push(`   ${status.emoji} ${status.label}`);
      if (account.pendingMinor !== 0n) {
        lines.push(
          `   Ожидает: ${formatMinor(account.pendingMinor, account.currency, { signed: true, html: true })}`,
        );
        lines.push(`   Доступно: ${formatMinor(account.availableMinor, account.currency, { html: true })}`);
      }
      if (
        account.confirmedMinor !== null &&
        account.confirmedAsOf &&
        account.confirmedMinor !== account.amountMinor
      ) {
        lines.push(
          `   Банк: ${formatMinor(account.confirmedMinor, account.currency, { html: true })}`,
        );
      }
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
  confirmedMinor?: bigint | null;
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
  const shown = presentAccuracy({
    accuracyStatus: input.balanceStatus,
    confirmedMinor: input.confirmedMinor ?? null,
    amountMinor: input.balanceMinor,
  });
  lines.push(
    `💰 Остаток: ${formatMinor(input.balanceMinor, input.currency, { html: true })} ${shown.emoji} ${shown.label}`,
  );

  return lines.join("\n");
}

export function formatAccountsList(balances: AccountBalanceView[]): string {
  if (balances.length === 0) {
    return "💳 <b>Счета</b>\n\nПока пусто.\nНажмите «➕ Создать счёт», чтобы добавить банк, карту или наличные.";
  }

  const lines = ["💳 <b>Счета</b>", ""];
  for (const account of balances) {
    lines.push(
      `${ACCOUNT_TYPE_EMOJI[account.type]} <b>${escapeHtml(account.name)}</b> (${account.currency})`,
    );
    if (!account.countsAsAsset) {
      lines.push(
        `   Привязана к ${escapeHtml(account.linkedFundingName ?? "счёту")}, в итоге не суммируется`,
      );
      continue;
    }
    const shown = presentAccuracy(account);
    lines.push(
      `   ${formatMinor(account.amountMinor, account.currency, { html: true })} · ${shown.emoji} ${shown.label}`,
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
      `${cat.emoji} ${escapeHtml(cat.name)}: ${formatMinor(cat.totalMinor, report.currency, { html: true })}`,
    );
  }

  lines.push("");
  lines.push(`Всего: ${formatMinor(report.totalMinor, report.currency, { html: true })}`);
  lines.push(`Операций: ${report.operationCount}`);

  return lines.join("\n");
}

export function formatReconciliation(input: {
  accountName: string;
  currency: string;
  estimatedMinor: bigint;
  actualMinor: bigint;
  deltaMinor: bigint;
  asOfLabel?: string;
  pendingCount?: number;
  laterCount?: number;
}): string {
  const lines = [`🏦 <b>Сверка ${escapeHtml(input.accountName)}</b>`, ""];
  if (input.asOfLabel) lines.push(`На момент: ${escapeHtml(input.asOfLabel)}`);
  lines.push(
    `Расчёт: ${formatMinor(input.estimatedMinor, input.currency, { html: true })}`,
    `Факт: ${formatMinor(input.actualMinor, input.currency, { html: true })}`,
    "",
  );

  if (input.deltaMinor === 0n) {
    lines.push("✅ Расхождений нет. Баланс сверен.");
  } else {
    lines.push(
      `⚠️ Расхождение: ${formatMinor(input.deltaMinor, input.currency, { signed: true, html: true })}`,
    );
    lines.push("");
    lines.push("Подтвердите корректировку или отмените. Леджер сам не переписывается.");
  }

  if (input.pendingCount) {
    lines.push(`Ожидающих операций на этот момент: ${input.pendingCount}`);
  }
  if (input.laterCount) {
    lines.push(`Операций позже этого момента: ${input.laterCount}. В эту сверку они не входят.`);
  }

  return lines.join("\n");
}

export function formatHelp(): string {
  return [
    "🐷 <b>Piggy Box</b>",
    "Личный учёт денег в Telegram.",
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
    "<code>Вернули 10 евро</code>",
    "",
    "Переводы в расходы не входят.",
    "«Сверен» появляется только после сверки с банком.",
  ].join("\n");
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

export { ACCOUNT_TYPE_EMOJI };
