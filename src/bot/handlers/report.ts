import { buildSpendReport, resolvePeriod, type PeriodPreset } from "../../domain/reports.js";
import { prisma } from "../../db/prisma.js";
import { formatEmpty, formatSpendReport } from "../formatters/messages.js";
import { reportPeriodKeyboard } from "../keyboards.js";
import type { BotContext } from "../middleware/auth.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleReportMenu(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  await showScreen(
    ctx,
    formatEmpty("Расходы", "Выберите период: сегодня, неделя или месяц."),
    reportPeriodKeyboard(),
  );
}

export async function handleReportPeriod(
  ctx: BotContext,
  preset: PeriodPreset,
): Promise<void> {
  await answerLoading(ctx, "Считаю…");

  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.dbUserId } });
  const period = resolvePeriod(preset, user.timezone);
  const reports = await buildSpendReport({
    userId: ctx.dbUserId,
    from: period.from,
    to: period.to,
    periodLabel: period.label,
  });

  const [first, ...rest] = reports;
  if (!first) return;
  await showScreen(ctx, formatSpendReport(first), reportPeriodKeyboard());
  for (const report of rest) {
    await ctx.reply(formatSpendReport(report), {
      parse_mode: "HTML",
      reply_markup: reportPeriodKeyboard(),
    });
  }
}
