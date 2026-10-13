import { describe, expect, it } from "vitest";
import {
  formatMinor,
  parseAmountToMinor,
  getCurrencyDecimals,
} from "../../src/finance/money.js";

describe("parseAmountToMinor", () => {
  it("parses EUR with cents", () => {
    expect(parseAmountToMinor("24.80", "EUR")).toBe(2480n);
    expect(parseAmountToMinor("24,80", "EUR")).toBe(2480n);
    expect(parseAmountToMinor(12, "EUR")).toBe(1200n);
  });

  it("rejects too many decimals", () => {
    expect(() => parseAmountToMinor("1.234", "EUR")).toThrow();
  });

  it("supports JPY zero decimals", () => {
    expect(getCurrencyDecimals("JPY")).toBe(0);
    expect(parseAmountToMinor("1500", "JPY")).toBe(1500n);
  });
});

describe("formatMinor", () => {
  it("formats with currency symbol", () => {
    expect(formatMinor(2480n, "EUR")).toBe("€24.80");
    expect(formatMinor(-2480n, "EUR", { signed: true })).toBe("−€24.80");
    expect(formatMinor(150n, "EUR", { signed: true })).toBe("+€1.50");
  });
});
