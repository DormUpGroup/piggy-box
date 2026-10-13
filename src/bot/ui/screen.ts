import type { AccountType, BalanceAccuracyStatus } from "@prisma/client";
import type { AccountBalanceView } from "../../domain/accounts.js";
import type { SpendReport } from "../../domain/reports.js";
import { groupAssetBalances, presentAccuracy } from "../../finance/balance.js";
import { formatMinor } from "../../finance/money.js";
import { escapeHtml, formatClock, formatWhen } from "./html.js";

export const ACCOUNT_TYPE_EMOJI: Record<AccountType, string> = {
  BANK: "🏦",
  CARD: "💳",
  CASH: "💵",
  WALLET: "👛",
  OTHER: "📂",
};

export function formatStart(): string {
  return [
    "🐷 <b>Piggy Box</b>",
    "",
    "Учёт денег в Telegram.",
    "Создайте счёт, затем записывайте операции.",
    "",
    "Начните с «💳 Счета».",
  ].join("\n");
}

export function formatHelp(): string {
  return [
    "🐷 <b>Piggy Box</b>",
    "",
    "<b>Меню</b>",
    "/balance — остатки",
    "/report — расходы",
    "/accounts — счета",
    "/add — новая операция",
    "/transactions — последние операции",
    "/reconcile — сверка с банком",
    "/sources — события на проверке",
    "/settings — настройки",
    "",
    "<b>Фразой</b>",
    "<code>Потратил 12 евро на обед</code>",
    "<code>Получил 150 евро</code>",
    "<code>Перевёл 200 евро с Revolut на Cash</code>",
    "<code>Вернули 10 евро</code>",
    "",
    "Переводы не входят в расходы.",
    "«Сверен» — только если остаток совпал со сверкой.",
  ].join("\n");
}

export function formatUnknownInput(): string {
  return [
    "<b>Не понял</b>",
    "Выберите пункт меню или напишите:",
    "<code>Потратил 12 евро на обед</code>",
    "",
    "/help",
  ].join("\n");
}

export function formatCancelled(): string {
  return "<b>Отменено</b>";
}

export function formatAccessDenied(): string {
  return "<b>Доступ закрыт</b>\nЭто личный бот.";
}

export function formatError(message: string): string {
  return `<b>Не получилось</b>\n${escapeHtml(message)}`;
}

export function formatSuccess(title: string, detail?: string): string {
  const lines = [`<b>${escapeHtml(title)}</b>`];
  if (detail) lines.push(escapeHtml(detail));
  return lines.join("\n");
}

export function formatPrompt(title: string, body?: string): string {
  if (!body) return `<b>${escapeHtml(title)}</b>`;
  return `<b>${escapeHtml(title)}</b>\n${body}`;
}

export function formatEmpty(title: string, next: string): string {
  return `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(next)}`;
}

export function formatBalanceMessage(
  balances: AccountBalanceView[],
  options?: { now?: Date; timeZone?: string },
): string {
  if (balances.length === 0) {
    return formatEmpty("Баланс", "Счетов пока нет. Откройте «💳 Счета» и создайте первый.");
  }

  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone ?? "Europe/Rome";
  const groups = groupAssetBalances(balances);
  const lines: string[] = ["<b>Баланс</b>", ""];
  const assets = balances.filter((account) => account.countsAsAsset);
  const presentations = assets.map((account) => presentAccuracy(account));
  const uniform =
    presentations.length > 0 &&
    presentations.every((item) => item.label === presentations[0]?.label);
  const anyUnconfirmed = presentations.some((item) => !item.bankConfirmed);

  if (uniform && presentations[0] && groups.size > 1) {
    lines.push(`${presentations[0].emoji} ${presentations[0].label}`, "");
  }

  for (const [currency, group] of groups) {
    lines.push(formatMinor(group.totalMinor, currency, { html: true }));
    if (uniform && presentations[0] && groups.size === 1) {
      lines.push(`${presentations[0].emoji} ${presentations[0].label}`);
    }
    lines.push("");
    lines.push(formatBalanceAccountBlock(group.accounts, uniform));
    lines.push("");
  }

  lines.push(`Обновлено ${formatClock(now, timeZone)}`);
  if (anyUnconfirmed) {
    lines.push("<i>Расчёт — не выписка банка.</i>");
  }

  return lines.join("\n");
}

const BALANCE_COLUMN_GAP = 3;

function formatBalanceAccountBlock(accounts: AccountBalanceView[], uniform: boolean): string {
  const rows = accounts.map((account) => balanceAccountRow(account, uniform));
  const withAmount = rows.filter((row) => row.amount !== null);
  const labelWidth = Math.max(0, ...withAmount.map((row) => displayWidth(row.label)));
  const amountWidth = Math.max(0, ...withAmount.map((row) => displayWidth(row.amount!)));

  const blocks = rows.map((row) => {
    const lines: string[] = [];
    if (row.amount === null) {
      lines.push(row.label);
    } else {
      lines.push(
        `${padRight(row.label, labelWidth)}${" ".repeat(BALANCE_COLUMN_GAP)}${padLeft(row.amount, amountWidth)}`,
      );
    }
    lines.push(...row.details);
    return lines.join("\n");
  });

  return `<pre>${escapeHtml(blocks.join("\n\n"))}</pre>`;
}

function balanceAccountRow(
  account: AccountBalanceView,
  uniform: boolean,
): { label: string; amount: string | null; details: string[] } {
  const emoji = ACCOUNT_TYPE_EMOJI[account.type];
  if (!account.countsAsAsset) {
    const funding = account.linkedFundingName
      ? `привязана к ${account.linkedFundingName}`
      : "привязана к другому счёту";
    return {
      label: `${emoji} ${account.name}`,
      amount: null,
      details: [`   ${funding}`],
    };
  }

  const details: string[] = [];
  if (!uniform) {
    const shown = presentAccuracy(account);
    details.push(`   ${shown.emoji} ${shown.label}`);
  }
  if (account.pendingMinor !== 0n) {
    details.push(
      `   ожидает ${formatMinor(account.pendingMinor, account.currency, { signed: true })} · доступно ${formatMinor(account.availableMinor, account.currency)}`,
    );
  }
  if (account.confirmedMinor !== null && account.confirmedMinor !== account.amountMinor) {
    details.push(`   банк ${formatMinor(account.confirmedMinor, account.currency)}`);
  }

  return {
    label: `${emoji} ${account.name}`,
    amount: formatMinor(account.amountMinor, account.currency),
    details,
  };
}

/** Monospace column width: one emoji cell is two columns, a variation selector is none. */
function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code === 0xfe0e || code === 0xfe0f || code === 0x200d) continue;
    width += code > 0xffff || (code >= 0x2300 && code <= 0x27bf) ? 2 : 1;
  }
  return width;
}

function padRight(text: string, width: number): string {
  const extra = width - displayWidth(text);
  return extra > 0 ? `${text}${" ".repeat(extra)}` : text;
}

function padLeft(text: string, width: number): string {
  const extra = width - displayWidth(text);
  return extra > 0 ? `${" ".repeat(extra)}${text}` : text;
}

export function formatAccountsList(balances: AccountBalanceView[]): string {
  if (balances.length === 0) {
    return formatEmpty("Счета", "Пока пусто. Нажмите «Создать счёт».");
  }

  const lines = ["<b>Счета</b>", ""];
  for (const account of balances) {
    const emoji = ACCOUNT_TYPE_EMOJI[account.type];
    if (!account.countsAsAsset) {
      lines.push(
        `${emoji} <b>${escapeHtml(account.name)}</b> · ${account.currency}`,
      );
      lines.push(
        `привязана к ${escapeHtml(account.linkedFundingName ?? "счёту")}, в итоге не суммируется`,
      );
      continue;
    }
    const shown = presentAccuracy(account);
    lines.push(`${emoji} <b>${escapeHtml(account.name)}</b> · ${account.currency}`);
    lines.push(
      `${formatMinor(account.amountMinor, account.currency, { html: true })} · ${shown.emoji} ${shown.label}`,
    );
  }
  return lines.join("\n");
}

export function formatSpendReport(report: SpendReport): string {
  const lines = ["<b>Расходы</b>", escapeHtml(report.periodLabel), ""];
  lines.push(formatMinor(report.totalMinor, report.currency, { html: true }));

  if (report.operationCount === 0) {
    lines.push("Операций нет");
    lines.push("");
    lines.push("Добавьте расход через «➕ Добавить».");
    return lines.join("\n");
  }

  lines.push(operationsLabel(report.operationCount));
  lines.push("");
  for (const category of report.byCategory) {
    lines.push(
      `${category.emoji} ${escapeHtml(category.name)} · ${formatMinor(category.totalMinor, report.currency)}`,
    );
  }
  return lines.join("\n");
}

export function formatTransactionLine(input: {
  type: string;
  amountMinor: bigint;
  currency: string;
  merchant?: string | null;
  categoryName?: string | null;
  categoryEmoji?: string | null;
  accountName: string;
  occurredAt: Date;
  timeZone?: string;
}): string {
  const amount =
    input.type === "EXPENSE"
      ? formatMinor(-input.amountMinor, input.currency, { signed: true, html: true })
      : input.type === "INCOME" || input.type === "REFUND"
        ? formatMinor(input.amountMinor, input.currency, { signed: true, html: true })
        : formatMinor(input.amountMinor, input.currency, { html: true });
  const when = formatWhen(input.occurredAt, input.timeZone ?? "Europe/Rome");
  const category = input.categoryName
    ? `${input.categoryEmoji ?? "📂"} ${escapeHtml(input.categoryName)}`
    : null;
  const headline = input.merchant?.trim()
    ? escapeHtml(input.merchant.trim())
    : (category ?? escapeHtml(input.type));
  const details = [
    input.merchant?.trim() ? category : null,
    escapeHtml(input.accountName),
    when,
  ].filter((part): part is string => Boolean(part));
  return `${amount}\n${headline}\n${details.join(" · ")}`;
}

function operationsLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} операция`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} операции`;
  return `${count} операций`;
}

export function formatTransactionList(
  lines: string[],
  empty = false,
): string {
  if (empty) {
    return formatEmpty("Операции", "Пока пусто. Нажмите «➕ Добавить» или напишите: Потратил 12 евро на обед");
  }
  return ["<b>Операции</b>", "", ...lines].join("\n\n");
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
  const title = input.merchant ? escapeHtml(input.merchant) : "Операция";
  const emoji =
    input.signed === "expense"
      ? "➖"
      : input.signed === "income"
        ? "➕"
        : input.signed === "transfer"
          ? "💸"
          : "⚖️";
  let amount = formatMinor(input.amountMinor, input.currency, { html: true });
  if (input.signed === "expense") {
    amount = formatMinor(-input.amountMinor, input.currency, { signed: true, html: true });
  } else if (input.signed === "income") {
    amount = formatMinor(input.amountMinor, input.currency, { signed: true, html: true });
  } else if (input.signed === "adjustment") {
    amount = formatMinor(input.amountMinor, input.currency, { signed: true, html: true });
  }

  const shown = presentAccuracy({
    accuracyStatus: input.balanceStatus,
    confirmedMinor: input.confirmedMinor ?? null,
    amountMinor: input.balanceMinor,
  });

  const lines = [`${emoji} <b>${title}</b>`, "", amount];
  if (input.categoryName) {
    lines.push(`${input.categoryEmoji ?? "📂"} ${escapeHtml(input.categoryName)}`);
  }
  lines.push(`${ACCOUNT_TYPE_EMOJI[input.accountType]} ${escapeHtml(input.accountName)}`);
  lines.push(
    `Остаток ${formatMinor(input.balanceMinor, input.currency)} · ${shown.emoji} ${shown.label}`,
  );
  return lines.join("\n");
}

export function formatTransferResult(input: {
  amountMinor: bigint;
  currency: string;
  fromName: string;
  toName: string;
  fromMinor: bigint;
  toMinor: bigint;
}): string {
  return [
    "💸 <b>Перевод</b>",
    "",
    formatMinor(input.amountMinor, input.currency, { html: true }),
    `${escapeHtml(input.fromName)} → ${escapeHtml(input.toName)}`,
    "",
    `${escapeHtml(input.fromName)} ${formatMinor(input.fromMinor, input.currency)}`,
    `${escapeHtml(input.toName)} ${formatMinor(input.toMinor, input.currency)}`,
  ].join("\n");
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
  const lines = [`<b>Сверка</b>`, escapeHtml(input.accountName)];
  if (input.asOfLabel) lines.push(escapeHtml(input.asOfLabel));
  lines.push(
    "",
    `Расчёт ${formatMinor(input.estimatedMinor, input.currency)}`,
    `Факт ${formatMinor(input.actualMinor, input.currency, { html: true })}`,
    "",
  );

  if (input.deltaMinor === 0n) {
    lines.push("✅ Совпало. Это сверка с банком.");
  } else {
    lines.push(
      `⚠️ ${formatMinor(input.deltaMinor, input.currency, { signed: true, html: true })}`,
    );
    lines.push("Подтвердите корректировку или оставьте расхождение. Прошлые проводки не стираются.");
  }

  if (input.pendingCount) {
    lines.push(`Ожидает на этот момент: ${input.pendingCount}`);
  }
  if (input.laterCount) {
    lines.push(`Позже этого момента: ${input.laterCount}. В сверку не входят.`);
  }

  return lines.join("\n");
}

export function formatSettings(input: {
  locale: string;
  timezone: string;
  currency: string;
  defaultAccount: string;
}): string {
  return [
    "<b>Настройки</b>",
    "",
    `Язык · ${escapeHtml(input.locale)}`,
    `Часовой пояс · ${escapeHtml(input.timezone)}`,
    `Валюта · ${escapeHtml(input.currency)}`,
    `Счёт · ${escapeHtml(input.defaultAccount)}`,
    "",
    "Напишите <code>валюта EUR</code>",
    "или <code>час Europe/Rome</code>",
    "",
    "События без счёта: /sources",
  ].join("\n");
}

export function formatReviewList(
  items: Array<{ summary: string; reason: string }>,
): string {
  if (items.length === 0) {
    return formatEmpty("На проверке", "Новых событий нет.");
  }
  const lines = ["<b>На проверке</b>", "Выберите событие и привяжите его к счёту.", ""];
  for (const item of items) {
    lines.push(`• ${escapeHtml(item.summary)}`);
    lines.push(escapeHtml(item.reason));
  }
  return lines.join("\n");
}
