import { describe, expect, it } from "vitest";
import { parseUserDateTime, zonedDateTimeToUtc } from "../../src/finance/time.js";

describe("Europe/Rome instants", () => {
  it("converts winter and summer civil time to UTC", () => {
    expect(
      zonedDateTimeToUtc({ year: 2026, month: 1, day: 15, hour: 12, minute: 0 }, "Europe/Rome").toISOString(),
    ).toBe("2026-01-15T11:00:00.000Z");
    expect(
      zonedDateTimeToUtc({ year: 2026, month: 7, day: 15, hour: 12, minute: 0 }, "Europe/Rome").toISOString(),
    ).toBe("2026-07-15T10:00:00.000Z");
  });

  it("treats a date without a clock as the end of that local day", () => {
    const end = parseUserDateTime("15.01.2026", "Europe/Rome");
    expect(end.toISOString()).toBe("2026-01-15T22:59:59.000Z");
  });

  it("accepts now as the current instant", () => {
    const now = new Date("2026-04-01T12:00:00.000Z");
    expect(parseUserDateTime("-", "Europe/Rome", now)).toBe(now);
    expect(parseUserDateTime("сейчас", "Europe/Rome", now)).toBe(now);
  });
});
