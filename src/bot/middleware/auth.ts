import type { Context, MiddlewareFn } from "grammy";
import { getEnv } from "../../config/env.js";
import { ensureUser } from "../../domain/users.js";
import { formatAccessDenied } from "../formatters/messages.js";

export type BotContext = Context & {
  dbUserId: string;
  telegramUserId: number;
};

/**
 * Runs before every handler (commands, text, voice, buttons). Only allowlisted people get through,
 * and only in a private chat with the bot: in a group the replies (balances, analysis) would be
 * visible to everyone in it.
 */
export function authMiddleware(): MiddlewareFn<BotContext> {
  const allowed = new Set(getEnv().ALLOWED_TELEGRAM_USER_IDS.map(String));

  return async (ctx, next) => {
    const from = ctx.from;
    if (!from || from.is_bot) return;

    if (ctx.chat?.type !== "private") return;

    if (!allowed.has(String(from.id))) {
      // Answer a stranger once per message, never per button press, and say nothing else.
      if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => undefined);
      else if (ctx.message) await ctx.reply(formatAccessDenied(), { parse_mode: "HTML" }).catch(() => undefined);
      return;
    }

    const displayName = [from.first_name, from.last_name].filter(Boolean).join(" ");
    const user = await ensureUser(BigInt(from.id), displayName || undefined);
    ctx.dbUserId = user.id;
    ctx.telegramUserId = from.id;
    await next();
  };
}
