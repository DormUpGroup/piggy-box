const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** ISO date (YYYY-MM-DD) to the template's tab name, e.g. 2026-12-04 -> "Dec 2026". */
export function tabNameForDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error(`Invalid date: ${isoDate}`);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`Invalid date: ${isoDate}`);
  return `${MONTHS[month - 1]} ${match[1]}`;
}

/** Finds the existing tab for a date, ignoring case and extra spaces. */
export function resolveTab(isoDate: string, tabs: string[]): string | null {
  const wanted = normalize(tabNameForDate(isoDate));
  return tabs.find((tab) => normalize(tab) === wanted) ?? null;
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Today's date as YYYY-MM-DD in a time zone. */
export function todayIso(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** 2026-12-03 -> "03.12". */
export function shortDate(isoDate: string): string {
  const [, month, day] = isoDate.split("-");
  return `${day}.${month}`;
}
