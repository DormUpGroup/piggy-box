export function zonedDateTimeToUtc(
  parts: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second?: number;
    ms?: number;
  },
  timeZone: string,
): Date {
  const utcGuess = new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second ?? 0,
      parts.ms ?? 0,
    ),
  );
  const adjusted = new Date(utcGuess.getTime() - timeZoneOffsetMs(utcGuess, timeZone));
  return new Date(utcGuess.getTime() - timeZoneOffsetMs(adjusted, timeZone));
}

/**
 * `DD.MM.YYYY` is the end of that civil day in the user's timezone.
 * `DD.MM.YYYY HH:mm` is that minute. `-` / `сейчас` is `now`.
 */
export function parseUserDateTime(input: string, timeZone: string, now = new Date()): Date {
  const trimmed = input.trim();
  if (/^(?:-|сейчас|now)$/i.test(trimmed)) return now;

  const match = trimmed.match(
    /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/,
  );
  if (!match) {
    throw new Error("Дата: ДД.ММ.ГГГГ или ДД.ММ.ГГГГ ЧЧ:ММ. «-» — текущий момент");
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hasTime = match[4] !== undefined;
  const hour = hasTime ? Number(match[4]) : 23;
  const minute = hasTime ? Number(match[5]) : 59;
  const second = hasTime ? 0 : 59;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error("Некорректная дата");
  }

  const result = zonedDateTimeToUtc({ year, month, day, hour, minute, second }, timeZone);
  const check = zonedParts(result, timeZone);
  if (check.year !== year || check.month !== month || check.day !== day) {
    throw new Error("Такого локального времени нет в этом часовом поясе");
  }
  return result;
}

function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "0";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(
    Number(get("year")),
    Number(get("month")) - 1,
    Number(get("day")),
    hour,
    Number(get("minute")),
    Number(get("second")),
  );
  return asUtc - date.getTime();
}
