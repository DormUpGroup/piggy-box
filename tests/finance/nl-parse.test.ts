import { describe, expect, it } from "vitest";
import { parseManualPhrase } from "../../src/finance/nl-parse.js";

describe("parseManualPhrase", () => {
  it("parses expense", () => {
    const result = parseManualPhrase("Потратил 12 евро наличными на обед", "EUR");
    expect(result?.kind).toBe("expense");
    if (result?.kind === "expense") {
      expect(result.amountMinor).toBe(1200n);
      expect(result.currency).toBe("EUR");
      expect(result.merchantText).toMatch(/обед/i);
    }
  });

  it("parses income", () => {
    const result = parseManualPhrase("Получил 150 евро", "EUR");
    expect(result?.kind).toBe("income");
    if (result?.kind === "income") {
      expect(result.amountMinor).toBe(15000n);
    }
  });

  it("parses transfer", () => {
    const result = parseManualPhrase("Перевёл 200 евро с Revolut на Crédit Agricole", "EUR");
    expect(result?.kind).toBe("transfer");
    if (result?.kind === "transfer") {
      expect(result.amountMinor).toBe(20000n);
      expect(result.fromHint).toMatch(/Revolut/i);
      expect(result.toHint).toMatch(/Agricole/i);
    }
  });

  it("parses a refund instead of income", () => {
    const result = parseManualPhrase("Вернули 10 евро за обед", "EUR");
    expect(result?.kind).toBe("refund");
    if (result?.kind === "refund") {
      expect(result.amountMinor).toBe(1000n);
      expect(result.currency).toBe("EUR");
    }
  });

  it("returns null for unknown text", () => {
    expect(parseManualPhrase("привет", "EUR")).toBeNull();
  });
});
