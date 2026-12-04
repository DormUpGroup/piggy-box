import { describe, expect, it } from "vitest";
import { isReadOperation, isRetryableDbError, retryDb } from "../src/db/retry.js";

const reset = Object.assign(new Error('Error in PostgreSQL connection: Error { kind: Io, cause: Some(Os { code: 10054, kind: ConnectionReset }) }'), {});
const known = (code: string) => Object.assign(new Error(code), { code });
const init = (errorCode: string) => Object.assign(new Error("Can't reach database server"), { errorCode });
const noSleep = async () => undefined;

describe("isRetryableDbError", () => {
  it("retries anything when the server was never reached (P1001)", () => {
    expect(isRetryableDbError(known("P1001"), false)).toBe(true);
    expect(isRetryableDbError(init("P1001"), false)).toBe(true);
  });
  it("retries dropped connections for reads only", () => {
    expect(isRetryableDbError(known("P1017"), true)).toBe(true);
    expect(isRetryableDbError(known("P1017"), false)).toBe(false);
    expect(isRetryableDbError(reset, true)).toBe(true);
    expect(isRetryableDbError(reset, false)).toBe(false);
    expect(isRetryableDbError(known("P2024"), true)).toBe(true);
  });
  it("never retries real query errors", () => {
    expect(isRetryableDbError(known("P2002"), true)).toBe(false);
    expect(isRetryableDbError(new Error("syntax error"), true)).toBe(false);
    expect(isRetryableDbError(undefined, true)).toBe(false);
  });
  it("knows which operations are reads", () => {
    expect(isReadOperation("findMany")).toBe(true);
    expect(isReadOperation("$queryRaw")).toBe(true);
    expect(isReadOperation("create")).toBe(false);
    expect(isReadOperation("upsert")).toBe(false);
  });
});

describe("retryDb", () => {
  it("succeeds after transient failures and reports each retry", async () => {
    let calls = 0;
    const retries: number[] = [];
    const result = await retryDb(
      async () => {
        calls += 1;
        if (calls < 3) throw reset;
        return "ok";
      },
      { readOnly: true, sleep: noSleep, onRetry: (_e, n) => retries.push(n) },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(retries).toEqual([1, 2]);
  });
  it("waits with growing delays", async () => {
    const waits: number[] = [];
    let calls = 0;
    await retryDb(
      async () => {
        calls += 1;
        if (calls < 3) throw known("P1001");
      },
      { readOnly: false, sleep: async (ms) => void waits.push(ms) },
    );
    expect(waits).toEqual([300, 1000]);
  });
  it("gives up after the last delay and throws the original error", async () => {
    let calls = 0;
    await expect(
      retryDb(async () => { calls += 1; throw reset; }, { readOnly: true, delaysMs: [1, 1], sleep: noSleep }),
    ).rejects.toBe(reset);
    expect(calls).toBe(3);
  });
  it("does not retry a write after a reset, nor a normal error", async () => {
    let calls = 0;
    await expect(retryDb(async () => { calls += 1; throw reset; }, { readOnly: false, sleep: noSleep })).rejects.toBe(reset);
    expect(calls).toBe(1);
    calls = 0;
    await expect(retryDb(async () => { calls += 1; throw known("P2002"); }, { readOnly: true, sleep: noSleep })).rejects.toThrow("P2002");
    expect(calls).toBe(1);
  });
});
