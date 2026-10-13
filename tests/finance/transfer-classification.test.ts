import { describe, expect, it } from "vitest";
import {
  isConsumerSpendType,
  isReportableIncomeType,
  isReportableSpendType,
} from "../../src/finance/balance.js";

describe("transfer and adjustment classification", () => {
  it("does not treat TRANSFER or ADJUSTMENT as consumer spend", () => {
    expect(isConsumerSpendType("TRANSFER")).toBe(false);
    expect(isConsumerSpendType("ADJUSTMENT")).toBe(false);
    expect(isReportableSpendType("TRANSFER")).toBe(false);
    expect(isReportableSpendType("ADJUSTMENT")).toBe(false);
  });

  it("treats INCOME as reportable income only", () => {
    expect(isReportableIncomeType("INCOME")).toBe(true);
    expect(isReportableIncomeType("TRANSFER")).toBe(false);
  });
});
