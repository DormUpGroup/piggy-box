import { getEnv } from "./config/env.js";
import { createBot } from "./bot/bot.js";
import { createHealthServer } from "./http/server.js";
import { prisma } from "./db/prisma.js";

async function main() {
  const env = getEnv();

  await prisma.$connect();
  console.log("Connected to database");

  createHealthServer(env.PORT);

  const bot = createBot();
  console.log("Starting Telegram bot (long polling)…");
  await bot.start({
    onStart: (info) => {
      console.log(`Bot @${info.username} is running`);
    },
  });
}

main().catch(async (error) => {
  console.error("Fatal startup error:", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});

async function shutdown() {
  console.log("Shutting down…");
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
