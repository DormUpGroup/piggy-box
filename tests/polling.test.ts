import { describe, expect, it } from "vitest";
import { isPollingConflict, startPollingWithRetry } from "../src/polling.js";

const conflict = Object.assign(new Error("Call to 'getUpdates' failed! (409: Conflict: terminated by other getUpdates request)"), { error_code: 409 });

describe("isPollingConflict", () => {
  it("recognises Telegram 409", () => {
    expect(isPollingConflict(conflict)).toBe(true);
    expect(isPollingConflict(new Error("409 Conflict"))).toBe(true);
    expect(isPollingConflict(new Error("401 Unauthorized"))).toBe(false);
    expect(isPollingConflict(undefined)).toBe(false);
  });
});

describe("startPollingWithRetry", () => {
  it("waits out a 409 from the old instance and then runs", async () => {
    let calls = 0;
    const waits: number[] = [];
    await startPollingWithRetry(
      { async start() { calls += 1; if (calls < 3) throw conflict; } },
      { sleep: async (ms) => void waits.push(ms), delayMs: 5000, log: () => undefined },
    );
    expect(calls).toBe(3);
    expect(waits).toEqual([5000, 5000]);
  });
  it("gives up after the attempts and rethrows", async () => {
    let calls = 0;
    await expect(
      startPollingWithRetry({ async start() { calls += 1; throw conflict; } }, { attempts: 3, sleep: async () => undefined, log: () => undefined }),
    ).rejects.toBe(conflict);
    expect(calls).toBe(3);
  });
  it("does not retry other errors, such as a bad token", async () => {
    let calls = 0;
    const bad = Object.assign(new Error("401: Unauthorized"), { error_code: 401 });
    await expect(startPollingWithRetry({ async start() { calls += 1; throw bad; } }, { sleep: async () => undefined })).rejects.toBe(bad);
    expect(calls).toBe(1);
  });
});
