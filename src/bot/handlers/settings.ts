import { prisma } from "../../db/prisma.js";
import { listAccounts } from "../../domain/accounts.js";
import { formatError, formatSettings, formatSuccess } from "../formatters/messages.js";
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
    formatSettings({
      locale: user.locale,
      timezone: user.timezone,
      currency: user.settings?.defaultCurrency ?? getEnv().DEFAULT_CURRENCY,
      defaultAccount: defaultAccount?.name ?? "не задан",
    }),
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
    await ctx.reply(formatSuccess("Валюта", currency), { parse_mode: "HTML" });
    return true;
  }

  const tzMatch = text.match(/^час(?:овой пояс)?\s+(\S+)$/i);
  if (tzMatch) {
    const timezone = tzMatch[1]!;
    try {
      Intl.DateTimeFormat("en-GB", { timeZone: timezone });
    } catch {
      await ctx.reply(formatError("Неизвестный часовой пояс. Пример: Europe/Rome"), {
        parse_mode: "HTML",
      });
      return true;
    }
    await prisma.user.update({
      where: { id: ctx.dbUserId },
      data: { timezone },
    });
    await ctx.reply(formatSuccess("Часовой пояс", timezone), { parse_mode: "HTML" });
    return true;
  }

  return false;
}
