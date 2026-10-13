import { buildSpendReport, resolvePeriod, type PeriodPreset } from "../../domain/reports.js";
import { formatSpendReport } from "../formatters/messages.js";
import { reportPeriodKeyboard } from "../keyboards.js";
import type { BotContext } from "../middleware/auth.js";
import { prisma } from "../../db/prisma.js";

export async function handleReportMenu(ctx: BotContext): Promise<void> {
  await ctx.reply("📊 За какой период показать расходы?", {
    reply_markup: reportPeriodKeyboard(),
  });
}

export async function handleReportPeriod(
  ctx: BotContext,
  preset: PeriodPreset,
): Promise<void> {
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery();
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.dbUserId } });
  const period = resolvePeriod(preset, user.timezone);
  const reports = await buildSpendReport({
    userId: ctx.dbUserId,
    from: period.from,
    to: period.to,
    periodLabel: period.label,
  });

  for (const report of reports) {
    await ctx.reply(formatSpendReport(report), { parse_mode: "HTML" });
  }
}
