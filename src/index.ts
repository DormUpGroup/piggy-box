import { getEnv } from "./config/env.js";
import { createBot } from "./bot/bot.js";
import { createHealthServer } from "./http/server.js";
import { prisma } from "./db/prisma.js";
import { retryDb } from "./db/retry.js";
import { startPollingWithRetry } from "./polling.js";

async function main() {
  const env = getEnv();

  await retryDb(() => prisma.$connect(), { readOnly: false, onRetry: (_e, n) => console.warn(`Database not reachable yet, retry ${n}`) });
  console.log("Connected to database");

  const bot = createBot();
  createHealthServer(env.PORT, {
    token: env.INGESTION_TOKEN,
    allowedTelegramUserIds: env.ALLOWED_TELEGRAM_USER_IDS,
    notify: async ({ telegramUserId, text }) => {
      await bot.api.sendMessage(telegramUserId.toString(), text, { parse_mode: "HTML" });
    },
  });
  console.log("Starting Telegram bot (long polling)…");
  if (env.DB_KEEPALIVE_MINUTES > 0) {
    const keepalive = setInterval(() => {
      void prisma.$queryRaw`SELECT 1`.catch((error) => console.warn("Keepalive ping failed:", errorSummary(error)));
    }, env.DB_KEEPALIVE_MINUTES * 60 * 1000);
    keepalive.unref();
  }

  runningBot = bot;
  await startPollingWithRetry(bot);
}

let runningBot: { stop(): Promise<void> } | null = null;

async function shutdown(signal: string) {
  console.log(`Shutting down (${signal})…`);
  // Release Telegram polling first, so the next instance does not hit a 409.
  await runningBot?.stop().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

function errorSummary(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message.split("\n")[0]}` : String(error);
}

// A dropped database connection or a bug in one handler must not stop the bot.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection (continuing):", reason);
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception (continuing):", error);
});
