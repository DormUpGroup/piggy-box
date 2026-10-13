import { InlineKeyboard, Keyboard } from "grammy";
import type { BotContext } from "../middleware/auth.js";

export async function showScreen(
  ctx: BotContext,
  text: string,
  markup?: InlineKeyboard | Keyboard,
): Promise<void> {
  const replyKeyboard = markup instanceof Keyboard;
  if (ctx.callbackQuery && !replyKeyboard) {
    const inline = markup instanceof InlineKeyboard ? markup : new InlineKeyboard();
    try {
      await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: inline });
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("message is not modified")) return;
    }
  }

  await ctx.reply(text, {
    parse_mode: "HTML",
    ...(markup ? { reply_markup: markup } : {}),
  });
}

export async function answerLoading(ctx: BotContext, text = "Обновляю…"): Promise<void> {
  if (!ctx.callbackQuery) return;
  await ctx.answerCallbackQuery({ text });
}
