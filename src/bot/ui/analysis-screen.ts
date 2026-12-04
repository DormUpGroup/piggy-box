import type { Analysis } from "../../analysis/analyze.js";
import { FORECAST_MIN_ROWS, LOW_DATA_MIN_ROWS } from "../../analysis/analyze.js";
import { BILLS_CATEGORY } from "../../analysis/classify.js";
import { escapeHtml } from "./html.js";

const MONTH_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export function ruPlural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** 2026-12-04 -> "4 дек" (with the year when asked). */
export function longDate(iso: string, withYear = false): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return `${day} ${MONTH_SHORT[month - 1]}${withYear ? ` ${year}` : ""}`;
}

function shortDate(iso: string): string {
  const [, month, day] = iso.split("-");
  return `${day}.${month}`;
}

function money(amount: number, currency: string): string {
  const symbol = currency === "EUR" ? "€" : `${currency} `;
  return `${symbol}${amount.toFixed(2)}`;
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function periodLines(a: Analysis): string[] {
  const { period } = a;
  const days = `${a.daysElapsed} ${ruPlural(a.daysElapsed, "день", "дня", "дней")}`;
  const sameYear = period.from.slice(0, 4) === period.to.slice(0, 4);
  const range = `${longDate(period.from, !sameYear)} – ${longDate(period.to, true)}`;

  let upTo: string;
  if (period.kind === "month" && !period.isCurrentMonth) upTo = `месяц целиком, по ${shortDate(period.to)}`;
  else upTo = `по сегодня, ${shortDate(a.today)}`;

  const lines = [`Период: ${range}, ${days}.`, `Данные: ${upTo}.`];
  if (a.lastDate) lines.push(`Последняя трата с датой: ${shortDate(a.lastDate)}.`);

  const parts = [`${a.expenseCount} ${ruPlural(a.expenseCount, "трата", "траты", "трат")}`];
  if (a.billCount > 0) parts.push(`${a.billCount} ${ruPlural(a.billCount, "счёт", "счёта", "счетов")}`);
  lines.push(`Учтено записей: ${a.expenseCount + a.billCount} (${parts.join(", ")}).`);
  if (a.undatedCount > 0) {
    lines.push(`Без даты: ${a.undatedCount}. Они в суммах, но не влияют на темп по дням.`);
  }
  return lines;
}

export function formatAnalysis(a: Analysis, insights: string[], currency: string, missingTabs: string[] = [], notes: string[] = []): string {
  const lines: string[] = [`🔍 <b>Анализ трат · ${escapeHtml(a.period.label)}</b>`, "", ...periodLines(a).map(escapeHtml)];
  if (missingTabs.length > 0) lines.push(`⚠️ Нет вкладки: ${escapeHtml(missingTabs.join(", "))}.`);

  if (a.expenseCount + a.billCount === 0) {
    lines.push("", "За этот период записей нет. Анализировать нечего.");
    return lines.join("\n");
  }

  if (a.lowData) {
    lines.push(
      "",
      `⚠️ <b>Мало данных</b>: ${a.expenseCount} из ${LOW_DATA_MIN_ROWS} нужных расходов. Доли и темп пока случайны, выводов не делаю.`,
    );
  }

  lines.push("", `Всего потрачено: <b>${money(a.total, currency)}</b>`);
  if (a.billsTotal > 0) {
    lines.push(`из них обычные траты ${money(a.variableTotal, currency)}, счета ${money(a.billsTotal, currency)}`);
  }

  lines.push("", "<b>По категориям</b>");
  a.byCategory.slice(0, 7).forEach((item, index) => {
    const note = item.category === BILLS_CATEGORY ? "" : ` · ${item.count} ${ruPlural(item.count, "запись", "записи", "записей")}`;
    lines.push(`${index + 1}. ${escapeHtml(item.category)} — ${money(item.amount, currency)} · ${percent(item.share)}${note}`);
  });
  if (a.byCategory.length > 7) {
    const rest = a.byCategory.slice(7).reduce((sum, item) => sum + item.amount, 0);
    lines.push(`… ещё ${a.byCategory.length - 7}: ${money(rest, currency)}`);
  }

  if (a.largest.length > 0) {
    lines.push("", "<b>Крупнейшие траты</b>");
    for (const item of a.largest) {
      lines.push(`• ${escapeHtml(item.name)} — ${money(item.amount, currency)}${item.date ? ` (${shortDate(item.date)})` : ""}`);
    }
  }

  lines.push("", "<b>Темп</b>");
  lines.push(`В среднем ${money(a.dailyAvg, currency)} в день (обычные траты, без счетов).`);
  if (a.forecastVariable !== null) {
    const shaky = a.daysElapsed < 7 ? " Прогноз грубый: прошло меньше недели." : "";
    lines.push(`К концу месяца при таком темпе: ~${money(a.forecastVariable, currency)}.${shaky}`);
  } else if (a.period.kind === "month" && a.period.isCurrentMonth) {
    lines.push(`Прогноз до конца месяца появится после ${FORECAST_MIN_ROWS} трат.`);
  }
  if (a.planExpense > 0) {
    lines.push(`План на траты: ${money(a.planExpense, currency)}, потрачено ${money(a.variableTotal, currency)} (${percent(a.variableTotal / a.planExpense)}).`);
  }
  if (a.planBills > 0) {
    lines.push(`План по счетам: ${money(a.planBills, currency)}, оплачено ${money(a.billsTotal, currency)}.`);
  }
  if (a.prevToDate !== null) {
    const diff = a.variableTotal - a.prevToDate;
    const sign = diff >= 0 ? "+" : "−";
    const rel = a.prevToDate > 0 ? ` (${sign}${Math.round((Math.abs(diff) / a.prevToDate) * 100)}%)` : "";
    lines.push(`Прошлый месяц за те же дни: ${money(a.prevToDate, currency)}, сейчас ${money(a.variableTotal, currency)}${rel}.`);
  } else if (a.prevTotal !== null && a.period.kind === "month") {
    lines.push(`Прошлый месяц всего: ${money(a.prevTotal, currency)} (по дням сравнить нельзя, у трат нет дат).`);
  }

  if (insights.length > 0) {
    lines.push("", "<b>Наблюдения</b>");
    for (const text of insights) lines.push(`• ${escapeHtml(text)}`);
  }
  if (notes.length > 0) {
    lines.push("");
    for (const note of notes) lines.push(`<i>ℹ️ ${escapeHtml(note.replace(/`/g, ""))}</i>`);
  }
  return lines.join("\n");
}
