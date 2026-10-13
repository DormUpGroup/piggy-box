import { describe, expect, it } from "vitest";
import {
  computeBalanceFromLedger,
  groupAssetBalances,
  isLateArrival,
  nextAccuracyAfterPost,
  presentAccuracy,
  selectBalanceAnchor,
  selectConfirmedSnapshot,
} from "../../src/finance/balance.js";
import {
  countsAsAssetAccount,
  externalIdempotencyKey,
  ledgerActionForExisting,
} from "../../src/finance/posting.js";

const at = (iso: string) => new Date(iso);

describe("point in time balance", () => {
  const opening = { amountMinor: 10_000n, asOf: at("2026-03-01T10:00:00Z"), source: "OPENING" as const };

  it("ignores a backdated entry already covered by the snapshot", () => {
    const result = computeBalanceFromLedger(opening, [
      { amountMinor: -2_500n, effectiveAt: at("2026-02-01T10:00:00Z") },
    ]);
    expect(result.amountMinor).toBe(10_000n);
    expect(result.accuracyStatus).toBe("VERIFIED");
  });

  it("adds a late arrival once without rewriting the confirmed snapshot", () => {
    const snapshot = {
      amountMinor: 8_000n,
      asOf: at("2026-03-05T00:00:00Z"),
      recordedAt: at("2026-03-05T12:00:00Z"),
      source: "USER_RECONCILE" as const,
    };
    const late = {
      amountMinor: -300n,
      effectiveAt: at("2026-03-02T00:00:00Z"),
      recordedAt: at("2026-03-06T00:00:00Z"),
    };
    expect(isLateArrival(late, snapshot)).toBe(true);
    const result = computeBalanceFromLedger(snapshot, [late], {
      confirmed: { amountMinor: snapshot.amountMinor, asOf: snapshot.asOf },
    });
    expect(result.amountMinor).toBe(7_700n);
    expect(result.confirmedMinor).toBe(8_000n);
    expect(result.accuracyStatus).toBe("ESTIMATED");
  });

  it("does not double-count an entry stored before the snapshot", () => {
    const snapshot = {
      amountMinor: 8_000n,
      asOf: at("2026-03-05T00:00:00Z"),
      recordedAt: at("2026-03-05T12:00:00Z"),
      source: "USER_RECONCILE" as const,
    };
    const known = {
      amountMinor: -300n,
      effectiveAt: at("2026-03-02T00:00:00Z"),
      recordedAt: at("2026-03-04T00:00:00Z"),
    };
    expect(isLateArrival(known, snapshot)).toBe(false);
    const result = computeBalanceFromLedger(snapshot, [known]);
    expect(result.amountMinor).toBe(8_000n);
    expect(result.accuracyStatus).toBe("VERIFIED");
  });

  it("excludes an entry stamped at the same instant as the snapshot", () => {
    const result = computeBalanceFromLedger(opening, [
      { amountMinor: -500n, effectiveAt: opening.asOf },
      { amountMinor: -200n, effectiveAt: at("2026-03-02T10:00:00Z") },
    ]);
    expect(result.amountMinor).toBe(9_800n);
  });

  it("stops at the requested instant", () => {
    const result = computeBalanceFromLedger(
      opening,
      [
        { amountMinor: -100n, effectiveAt: at("2026-03-02T10:00:00Z") },
        { amountMinor: -900n, effectiveAt: at("2026-03-05T10:00:00Z") },
      ],
      { asOf: at("2026-03-03T00:00:00Z") },
    );
    expect(result.amountMinor).toBe(9_900n);
    expect(result.accuracyStatus).toBe("ESTIMATED");
  });

  it("keeps pending out of the calculated balance and in the available balance", () => {
    const result = computeBalanceFromLedger(opening, [
      { amountMinor: -1_000n, effectiveAt: at("2026-03-02T10:00:00Z") },
      { amountMinor: -400n, effectiveAt: at("2026-03-02T11:00:00Z"), pending: true },
    ]);
    expect(result.amountMinor).toBe(9_000n);
    expect(result.pendingMinor).toBe(-400n);
    expect(result.availableMinor).toBe(8_600n);
  });

  it("does not present a calculated figure as the confirmed bank balance", () => {
    const result = computeBalanceFromLedger(
      { amountMinor: 8_000n, asOf: at("2026-03-04T00:00:00Z"), source: "USER_RECONCILE" },
      [{ amountMinor: -100n, effectiveAt: at("2026-03-05T00:00:00Z") }],
      {
        confirmed: { amountMinor: 8_000n, asOf: at("2026-03-04T00:00:00Z") },
      },
    );
    expect(result.amountMinor).toBe(7_900n);
    expect(result.confirmedMinor).toBe(8_000n);
    expect(result.accuracyStatus).toBe("ESTIMATED");
  });

  it("sums two equal posted amounts instead of collapsing them", () => {
    const result = computeBalanceFromLedger(null, [
      { amountMinor: -1_200n, effectiveAt: at("2026-04-01T00:00:00Z") },
      { amountMinor: -1_200n, effectiveAt: at("2026-04-01T00:01:00Z") },
    ]);
    expect(result.amountMinor).toBe(-2_400n);
  });
});

describe("snapshot selection", () => {
  const snapshots = [
    { amountMinor: 1n, asOf: at("2026-01-01T00:00:00Z"), source: "OPENING" },
    { amountMinor: 2n, asOf: at("2026-02-01T00:00:00Z"), source: "USER_RECONCILE" },
    { amountMinor: 3n, asOf: at("2026-03-01T00:00:00Z"), source: "STATEMENT" },
  ];

  it("uses the latest snapshot at or before the query time", () => {
    expect(selectBalanceAnchor(snapshots, at("2026-02-15T00:00:00Z"))?.amountMinor).toBe(2n);
    expect(selectBalanceAnchor(snapshots, at("2025-12-01T00:00:00Z"))).toBeNull();
  });

  it("treats only reconciliation and statement snapshots as confirmed bank balances", () => {
    expect(selectConfirmedSnapshot(snapshots, at("2026-01-15T00:00:00Z"))).toBeNull();
    expect(selectConfirmedSnapshot(snapshots, at("2026-02-15T00:00:00Z"))?.amountMinor).toBe(2n);
  });
});

describe("accuracy updates", () => {
  it("does not clear a discrepancy when a new entry is posted", () => {
    expect(nextAccuracyAfterPost("DISCREPANCY", new Date("2026-01-01"), new Date("2026-02-01"))).toBe(
      "DISCREPANCY",
    );
  });

  it("marks a newly posted historical entry as estimated instead of hiding it", () => {
    const asOf = at("2026-03-01T00:00:00Z");
    expect(nextAccuracyAfterPost("VERIFIED", asOf, asOf)).toBe("ESTIMATED");
    expect(nextAccuracyAfterPost("VERIFIED", asOf, at("2026-02-01T00:00:00Z"))).toBe("ESTIMATED");
    expect(nextAccuracyAfterPost("VERIFIED", asOf, at("2026-03-02T00:00:00Z"))).toBe("ESTIMATED");
  });
});

describe("asset totals and idempotency", () => {
  it("skips a linked card in the currency total", () => {
    const grouped = groupAssetBalances([
      {
        currency: "EUR",
        amountMinor: 8_000n,
        countsAsAsset: true,
      },
      {
        currency: "EUR",
        amountMinor: 8_000n,
        countsAsAsset: false,
      },
    ]);
    expect(grouped.get("EUR")?.totalMinor).toBe(8_000n);
    expect(grouped.get("EUR")?.accounts).toHaveLength(2);
    expect(countsAsAssetAccount("bank-id")).toBe(false);
    expect(countsAsAssetAccount(null)).toBe(true);
  });

  it("blocks a second posting only when an external id is present", () => {
    expect(externalIdempotencyKey(undefined)).toBeNull();
    expect(externalIdempotencyKey("  ")).toBeNull();
    expect(externalIdempotencyKey(" evt-1 ")).toBe("evt-1");
    expect(ledgerActionForExisting(0)).toBe("create");
    expect(ledgerActionForExisting(1)).toBe("skip");
  });
});
