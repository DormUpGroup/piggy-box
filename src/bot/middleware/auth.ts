import type { Context, MiddlewareFn } from "grammy";
import { getEnv } from "../../config/env.js";
import { ensureUser } from "../../domain/users.js";

export type BotContext = Context & {
  dbUserId: string;
  telegramUserId: number;
};

export function authMiddleware(): MiddlewareFn<BotContext> {
  const allowed = new Set(getEnv().ALLOWED_TELEGRAM_USER_IDS.map(String));

  return async (ctx, next) => {
    const from = ctx.from;
    if (!from) return;

    const telegramId = BigInt(from.id);
    if (!allowed.has(telegramId.toString())) {
      await ctx.reply("⛔ Доступ запрещён. Этот бот персональный.");
      return;
    }

    const displayName = [from.first_name, from.last_name].filter(Boolean).join(" ");
    const user = await ensureUser(telegramId, displayName || undefined);
    ctx.dbUserId = user.id;
    ctx.telegramUserId = from.id;
    await next();
  };
}
