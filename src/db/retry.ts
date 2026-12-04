/**
 * Retry for dropped database connections. Neon closes idle connections and scales to zero, so the
 * first query after a pause can fail even though the database is fine a moment later.
 */

const READ_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "$queryRaw",
  "$queryRawUnsafe",
]);

export function isReadOperation(operation: string): boolean {
  return READ_OPERATIONS.has(operation);
}

type ErrorLike = { code?: unknown; errorCode?: unknown; message?: unknown; name?: unknown };

function codeOf(error: unknown): string | undefined {
  const { code, errorCode } = (error ?? {}) as ErrorLike;
  if (typeof code === "string") return code;
  if (typeof errorCode === "string") return errorCode;
  return undefined;
}

function messageOf(error: unknown): string {
  const { message } = (error ?? {}) as ErrorLike;
  return typeof message === "string" ? message : "";
}

/**
 * P1001: the server could not be reached, so nothing was sent. Safe to retry anything.
 * P1017 / P2024 / a reset socket: the connection died or the pool was starved. The statement may
 * have run, so only reads are retried.
 */
export function isRetryableDbError(error: unknown, readOnly: boolean): boolean {
  const code = codeOf(error);
  if (code === "P1001") return true;
  if (!readOnly) return false;
  if (code === "P1017" || code === "P2024" || code === "P1002" || code === "P1008") return true;
  return /ConnectionReset|connection (was )?(closed|reset)|Server has closed the connection|kind: Closed|terminating connection/i.test(
    messageOf(error),
  );
}

export type RetryOptions = {
  readOnly: boolean;
  /** Waits before each retry. Length = number of retries. */
  delaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (error: unknown, attempt: number) => void;
};

const DEFAULT_DELAYS_MS = [300, 1000, 3000, 6000];

export async function retryDb<T>(run: () => Promise<T>, options: RetryOptions): Promise<T> {
  const delays = options.delaysMs ?? DEFAULT_DELAYS_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const delay = delays[attempt];
      if (delay === undefined || !isRetryableDbError(error, options.readOnly)) throw error;
      options.onRetry?.(error, attempt + 1);
      await sleep(delay);
    }
  }
}
