import { prisma } from "../../db/prisma.js";
import { listAccounts } from "../../domain/accounts.js";
import { escapeHtml } from "../formatters/messages.js";
import type { BotContext } from "../middleware/auth.js";
import { getEnv } from "../../config/env.js";

export async function handleSettings(ctx: BotContext): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: ctx.dbUserId },
    include: { settings: true },
  });
  const accounts = await listAccounts(ctx.dbUserId);
  const defaultAccount = accounts.find((a) => a.id === user.settings?.defaultAccountId);

  await ctx.reply(
    [
      "🐷 <b>Piggy Box</b>",
      "⚙️ <b>Настройки</b>",
      "",
      `Язык: ${escapeHtml(user.locale)}`,
      `Часовой пояс: ${escapeHtml(user.timezone)}`,
      `Валюта по умолчанию: ${escapeHtml(user.settings?.defaultCurrency ?? getEnv().DEFAULT_CURRENCY)}`,
      `Счёт по умолчанию: ${escapeHtml(defaultAccount?.name ?? "не задан")}`,
      "",
      "Изменение настроек текстом:",
      "<code>валюта EUR</code>",
      "<code>час Europe/Rome</code>",
    ].join("\n"),
    { parse_mode: "HTML" },
  );
}

export async function tryHandleSettingsText(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const currencyMatch = text.match(/^валюта\s+([A-Za-z]{3})$/i);
  if (currencyMatch) {
    const currency = currencyMatch[1]!.toUpperCase();
    await prisma.userSettings.update({
      where: { userId: ctx.dbUserId },
      data: { defaultCurrency: currency },
    });
    await ctx.reply(`✅ Валюта по умолчанию: ${currency}`);
    return true;
  }

  const tzMatch = text.match(/^час(?:овой пояс)?\s+(\S+)$/i);
  if (tzMatch) {
    const timezone = tzMatch[1]!;
    await prisma.user.update({
      where: { id: ctx.dbUserId },
      data: { timezone },
    });
    await ctx.reply(`✅ Часовой пояс: ${timezone}`);
    return true;
  }

  return false;
}
