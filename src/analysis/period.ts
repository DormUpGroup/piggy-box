export type Period = {
  kind: "month" | "week";
  /** YYYY-MM-DD, inclusive */
  from: string;
  to: string;
  label: string;
  /** Month tabs the period touches. */
  months: { year: number; month: number }[];
  isCurrentMonth: boolean;
};

const MONTH_NAMES_RU = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
];

const MONTH_STEMS: [string, number][] = [
  ["янв", 1], ["фев", 2], ["мар", 3], ["апр", 4], ["май", 5], ["мая", 5], ["июн", 6],
  ["июл", 7], ["авг", 8], ["сен", 9], ["окт", 10], ["ноя", 11], ["дек", 12],
  ["jan", 1], ["feb", 2], ["mar", 3], ["apr", 4], ["may", 5], ["jun", 6],
  ["jul", 7], ["aug", 8], ["sep", 9], ["oct", 10], ["nov", 11], ["dec", 12],
  ["gen", 1], ["mag", 5], ["giu", 6], ["lug", 7], ["ago", 8], ["set", 9], ["ott", 10], ["dic", 12],
];

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseIso(iso: string): { year: number; month: number; day: number } {
  const [year, month, day] = iso.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

export function addDays(iso: string, delta: number): string {
  const { year, month, day } = parseIso(iso);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function monthPeriod(year: number, month: number, today: string): Period {
  const t = parseIso(today);
  const isCurrentMonth = t.year === year && t.month === month;
  return {
    kind: "month",
    from: isoDate(year, month, 1),
    to: isCurrentMonth ? today : isoDate(year, month, daysInMonth(year, month)),
    label: `${MONTH_NAMES_RU[month - 1]} ${year}`,
    months: [{ year, month }],
    isCurrentMonth,
  };
}

/**
 * Period from free text: "", "за неделю", "за ноябрь", "прошлый месяц". Month names in Russian,
 * English and Italian. A month later than the current one means last year's.
 */
export function parsePeriod(text: string, today: string): Period {
  const lower = text.toLowerCase();
  const t = parseIso(today);

  if (/недел|week|settimana|7\s*(дн|day)/.test(lower)) {
    const from = addDays(today, -6);
    const a = parseIso(from);
    const months = [{ year: a.year, month: a.month }];
    if (a.year !== t.year || a.month !== t.month) months.push({ year: t.year, month: t.month });
    const fmt = (iso: string) => `${pad2(parseIso(iso).day)}.${pad2(parseIso(iso).month)}`;
    return {
      kind: "week",
      from,
      to: today,
      label: `последние 7 дней (${fmt(from)}–${fmt(today)})`,
      months,
      isCurrentMonth: false,
    };
  }

  if (/прошл\S*\s+месяц|last\s+month|mese\s+scorso/.test(lower)) {
    const month = t.month === 1 ? 12 : t.month - 1;
    const year = t.month === 1 ? t.year - 1 : t.year;
    return monthPeriod(year, month, today);
  }

  for (const token of lower.split(/[^a-zа-яё]+/).filter((word) => word.length >= 3)) {
    const hit = MONTH_STEMS.find(([stem]) => token.startsWith(stem));
    if (!hit) continue;
    const month = hit[1];
    const year = month > t.month ? t.year - 1 : t.year;
    return monthPeriod(year, month, today);
  }

  return monthPeriod(t.year, t.month, today);
}

/** Month before (year, month). */
export function previousMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}
