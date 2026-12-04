import type { Analysis } from "../../analysis/analyze.js";
import { FORECAST_MIN_ROWS, LOW_DATA_MIN_ROWS } from "../../analysis/analyze.js";
import { BILLS_CATEGORY } from "../../analysis/classify.js";
import { escapeHtml } from "./html.js";
import { bar, clip, DIVIDER, money, percentText, pre } from "./style.js";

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

const CATEGORY_LOOK: Record<string, { icon: string; short: string }> = {
  "Еда и кафе": { icon: "🍕", short: "Еда, кафе" },
  Продукты: { icon: "🛒", short: "Продукты" },
  Транспорт: { icon: "🚌", short: "Транспорт" },
  "Жильё и коммуналка": { icon: "🏠", short: "Жильё" },
  Здоровье: { icon: "💊", short: "Здоровье" },
  Покупки: { icon: "👕", short: "Покупки" },
  Развлечения: { icon: "🎬", short: "Досуг" },
  "Подписки и связь": { icon: "📱", short: "Подписки" },
  Путешествия: { icon: "🧳", short: "Поездки" },
  Учёба: { icon: "📚", short: "Учёба" },
  Спорт: { icon: "⚽", short: "Спорт" },
  Другое: { icon: "📦", short: "Другое" },
  [BILLS_CATEGORY]: { icon: "🧾", short: "Счета" },
};

function lookOf(category: string): { icon: string; short: string } {
  return CATEGORY_LOOK[category] ?? { icon: "📦", short: clip(category, 11) };
}

/** "1–4 дек 2026", "28 ноя – 4 дек 2026". */
export function rangeLabel(a: Analysis): string {
  const [fy, fm, fd] = a.period.from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = a.period.to.split("-").map(Number) as [number, number, number];
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTH_SHORT[tm - 1]} ${ty}`;
  if (fy === ty) return `${fd} ${MONTH_SHORT[fm - 1]} – ${td} ${MONTH_SHORT[tm - 1]} ${ty}`;
  return `${longDate(a.period.from, true)} – ${longDate(a.period.to, true)}`;
}

function headerLines(a: Analysis): string[] {
  const days = `${a.daysElapsed} ${ruPlural(a.daysElapsed, "день", "дня", "дней")}`;
  const upTo = a.period.kind === "month" && !a.period.isCurrentMonth ? `весь месяц, по ${shortDate(a.period.to)}` : `по сегодня (${shortDate(a.today)})`;
  const parts = [`${a.expenseCount} ${ruPlural(a.expenseCount, "трата", "траты", "трат")}`];
  if (a.billCount > 0) parts.push(`${a.billCount} ${ruPlural(a.billCount, "счёт", "счёта", "счетов")}`);
  const rows = `${a.expenseCount + a.billCount} ${ruPlural(a.expenseCount + a.billCount, "запись", "записи", "записей")}`;
  const second = [`${rows}: ${parts.join(", ")}`];
  if (a.lastDate) second.push(`последняя трата ${shortDate(a.lastDate)}`);
  if (a.undatedCount > 0) second.push(`без даты: ${a.undatedCount}`);
  return [`<i>📅 ${escapeHtml(rangeLabel(a))} · ${days} · данные ${escapeHtml(upTo)}</i>`, `<i>🧾 ${escapeHtml(second.join(" · "))}</i>`];
}

export function formatAnalysis(a: Analysis, insights: string[], currency: string, missingTabs: string[] = [], notes: string[] = []): string {
  const m = (amount: number) => money(amount, currency);
  const lines: string[] = [`🔍 <b>Анализ трат · ${escapeHtml(a.period.label)}</b>`, "", ...headerLines(a)];
  if (missingTabs.length > 0) lines.push("", `⚠️ Нет вкладки: ${escapeHtml(missingTabs.join(", "))}.`);

  if (a.expenseCount + a.billCount === 0) {
    lines.push(DIVIDER, "За этот период записей нет. Анализировать нечего.");
    return lines.join("\n");
  }

  if (a.lowData) {
    lines.push("", `⚠️ <b>Мало данных:</b> ${a.expenseCount} из ${LOW_DATA_MIN_ROWS} расходов, доли и темп пока случайны.`);
  }

  lines.push(DIVIDER, `💸 <b>Потрачено ${m(a.total)}</b>`);
  if (a.billsTotal > 0) lines.push(`обычные ${m(a.variableTotal)} · счета ${m(a.billsTotal)}`);

  const shown = a.byCategory.slice(0, 7);
  const nameWidth = Math.max(...shown.map((item) => lookOf(item.category).short.length));
  const amountWidth = Math.max(...shown.map((item) => m(item.amount).length));
  lines.push(DIVIDER, "📂 <b>Категории</b>");
  lines.push(
    pre(
      shown.map((item) => {
        const look = lookOf(item.category);
        return `${look.icon} ${look.short.padEnd(nameWidth)} ${m(item.amount).padStart(amountWidth)} ${bar(item.share)} ${percentText(item.share).padStart(4)}`;
      }),
    ),
  );
  if (a.byCategory.length > shown.length) {
    const rest = a.byCategory.slice(shown.length).reduce((sum, item) => sum + item.amount, 0);
    lines.push(`<i>ещё ${a.byCategory.length - shown.length}: ${m(rest)}</i>`);
  }

  if (a.largest.length > 0) {
    lines.push(DIVIDER, "🏆 <b>Крупнейшие траты</b>");
    a.largest.forEach((item, index) => {
      if (index > 0) lines.push("");
      lines.push(`${index + 1}. ${escapeHtml(item.name)} — ${m(item.amount)}${item.date ? ` · ${shortDate(item.date)}` : ""}`);
    });
  }

  lines.push(DIVIDER, "⏱ <b>Темп</b>");
  let pace = `${m(a.dailyAvg)} в день (без счетов)`;
  if (a.forecastVariable !== null) {
    pace += ` · к концу месяца ~${m(a.forecastVariable)}${a.daysElapsed < 7 ? " (грубо)" : ""}`;
  } else if (a.period.kind === "month" && a.period.isCurrentMonth) {
    pace += ` · прогноз после ${FORECAST_MIN_ROWS} трат`;
  }
  lines.push(pace);
  if (a.planExpense > 0) lines.push(`План на траты ${m(a.planExpense)} · потрачено ${percentText(a.variableTotal / a.planExpense)}`);
  if (a.planBills > 0) lines.push(`План по счетам ${m(a.planBills)} · оплачено ${m(a.billsTotal)}`);
  if (a.prevToDate !== null) {
    const diff = a.variableTotal - a.prevToDate;
    const rel = a.prevToDate > 0 ? ` (${diff >= 0 ? "+" : "−"}${Math.round((Math.abs(diff) / a.prevToDate) * 100)}%)` : "";
    lines.push(`Прошлый месяц за те же дни ${m(a.prevToDate)} → сейчас ${m(a.variableTotal)}${rel}`);
  } else if (a.prevTotal !== null && a.period.kind === "month") {
    lines.push(`Прошлый месяц всего ${m(a.prevTotal)} (по дням не сравнить: нет дат)`);
  }

  if (insights.length > 0) {
    lines.push(DIVIDER, "💡 <b>Наблюдения</b>");
    insights.forEach((text, index) => {
      if (index > 0) lines.push("");
      lines.push(`• ${escapeHtml(text)}`);
    });
  }
  if (notes.length > 0) {
    lines.push("");
    for (const note of notes) lines.push(`<i>ℹ️ ${escapeHtml(note.replace(/`/g, ""))}</i>`);
  }
  return lines.join("\n");
}
