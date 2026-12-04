export function isPollingConflict(error: unknown): boolean {
  const e = error as { error_code?: number; message?: string } | null;
  const message = e?.message ?? "";
  return e?.error_code === 409 || (/409/.test(message) && /Conflict/i.test(message));
}

export type Startable = { start(options: { onStart: (info: { username: string }) => void }): Promise<void> };

/**
 * During a redeploy the old container can still be polling for a few seconds, and Telegram answers
 * the new one with 409 (Conflict). Wait and try again instead of crashing into a restart loop.
 */
export async function startPollingWithRetry(
  bot: Startable,
  options: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void>; log?: (message: string) => void } = {},
): Promise<void> {
  const attempts = options.attempts ?? 12;
  const delayMs = options.delayMs ?? 5000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? ((message: string) => console.warn(message));
  for (let attempt = 1; ; attempt += 1) {
    try {
      await bot.start({ onStart: (info) => console.log(`Bot @${info.username} is running`) });
      return;
    } catch (error) {
      if (!isPollingConflict(error) || attempt >= attempts) throw error;
      log(`Telegram 409: another instance is still polling. Retry ${attempt}/${attempts} in ${delayMs / 1000} s.`);
      await sleep(delayMs);
    }
  }
}
