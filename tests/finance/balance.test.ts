import { describe, expect, it } from "vitest";
import {
  computeBalanceFromLedger,
  isConsumerSpendType,
  isReportableSpendType,
  presentAccuracy,
} from "../../src/finance/balance.js";

describe("computeBalanceFromLedger", () => {
  it("returns UNKNOWN with no snapshot and no entries", () => {
    const result = computeBalanceFromLedger(null, []);
    expect(result.amountMinor).toBe(0n);
    expect(result.accuracyStatus).toBe("UNKNOWN");
  });

  it("sums ledger when no snapshot (ESTIMATED)", () => {
    const result = computeBalanceFromLedger(null, [
      { amountMinor: 10000n, effectiveAt: new Date("2026-01-01") },
      { amountMinor: -2500n, effectiveAt: new Date("2026-01-02") },
    ]);
    expect(result.amountMinor).toBe(7500n);
    expect(result.accuracyStatus).toBe("ESTIMATED");
  });

  it("VERIFIED when snapshot and no later entries", () => {
    const asOf = new Date("2026-01-10T12:00:00Z");
    const result = computeBalanceFromLedger(
      { amountMinor: 80000n, asOf },
      [{ amountMinor: -1000n, effectiveAt: new Date("2026-01-09T12:00:00Z") }],
    );
    expect(result.amountMinor).toBe(80000n);
    expect(result.accuracyStatus).toBe("VERIFIED");
  });

  it("ESTIMATED when entries after snapshot", () => {
    const asOf = new Date("2026-01-10T12:00:00Z");
    const result = computeBalanceFromLedger(
      { amountMinor: 80000n, asOf },
      [{ amountMinor: -2480n, effectiveAt: new Date("2026-01-11T12:00:00Z") }],
    );
    expect(result.amountMinor).toBe(77520n);
    expect(result.accuracyStatus).toBe("ESTIMATED");
  });

  it("marks DISCREPANCY when requested", () => {
    const result = computeBalanceFromLedger(
      { amountMinor: 100n, asOf: new Date() },
      [],
      { discrepancy: true },
    );
    expect(result.accuracyStatus).toBe("DISCREPANCY");
  });
});

describe("presented accuracy", () => {
  it("does not call an opening or calculated balance verified", () => {
    expect(
      presentAccuracy({ accuracyStatus: "VERIFIED", confirmedMinor: null, amountMinor: 1000n }).bankConfirmed,
    ).toBe(false);
    expect(
      presentAccuracy({ accuracyStatus: "ESTIMATED", confirmedMinor: 1000n, amountMinor: 900n }).label,
    ).toBe("Расчётный");
  });

  it("shows verified only when the bank figure still matches", () => {
    const shown = presentAccuracy({
      accuracyStatus: "VERIFIED",
      confirmedMinor: 1000n,
      amountMinor: 1000n,
    });
    expect(shown.bankConfirmed).toBe(true);
    expect(shown.emoji).toBe("✅");
  });
});

describe("report classification", () => {
  it("excludes transfers and adjustments from consumer spend", () => {
    expect(isConsumerSpendType("EXPENSE")).toBe(true);
    expect(isConsumerSpendType("TRANSFER")).toBe(false);
    expect(isConsumerSpendType("ADJUSTMENT")).toBe(false);
    expect(isReportableSpendType("REFUND")).toBe(true);
    expect(isReportableSpendType("ADJUSTMENT")).toBe(false);
  });
});
