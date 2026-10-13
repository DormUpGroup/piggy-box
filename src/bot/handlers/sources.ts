import { InlineKeyboard } from "grammy";
import { listAccounts } from "../../domain/accounts.js";
import {
  bindReviewToAccount,
  ingestEventSchema,
  listOpenReviews,
} from "../../domain/ingestion.js";
import {
  escapeHtml,
  formatEmpty,
  formatError,
  formatPrompt,
  formatReviewList,
  formatSuccess,
} from "../formatters/messages.js";
import type { BotContext } from "../middleware/auth.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleSources(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  const events = await listOpenReviews(ctx.dbUserId);
  if (events.length === 0) {
    await showScreen(ctx, formatReviewList([]));
    return;
  }

  const keyboard = new InlineKeyboard();
  const items = events.map((event) => {
    const summary = summarizePayload(event.payload);
    keyboard.text(clip(summary), `srce:${event.id}`).row();
    return { summary, reason: event.reviewReason ?? "нужна проверка" };
  });
  await showScreen(ctx, formatReviewList(items), keyboard);
}

export async function handleReviewPick(ctx: BotContext, eventId: string): Promise<void> {
  await answerLoading(ctx, "Открываю…");
  const events = await listOpenReviews(ctx.dbUserId);
  const event = events.find((item) => item.id === eventId);
  if (!event) {
    await showScreen(ctx, formatEmpty("На проверке", "Это событие уже закрыто."));
    return;
  }
  const accounts = await listAccounts(ctx.dbUserId);
  if (accounts.length === 0) {
    await showScreen(ctx, formatEmpty("Нет счёта", "Сначала создайте его в «💳 Счета»."));
    return;
  }
  startWizard(ctx.telegramUserId, "bind_source", "account", { eventId });
  const keyboard = new InlineKeyboard();
  for (const account of accounts) {
    keyboard.text(clip(account.name), `srca:${account.id}`).row();
  }
  keyboard.text("Отмена", "cancel");
  const payload = ingestEventSchema.safeParse(event.payload);
  const key = payload.success ? payload.data.accountKey : "источник";
  await showScreen(
    ctx,
    formatPrompt("Привязать источник", escapeHtml(key)),
    keyboard,
  );
}

export async function handleReviewBind(ctx: BotContext, accountId: string): Promise<void> {
  await answerLoading(ctx, "Провожу…");
  const wizard = getSession(ctx.telegramUserId).wizard;
  if (wizard?.kind !== "bind_source" || !wizard.data.eventId) {
    await showScreen(ctx, formatError("Сначала выберите событие: /sources"));
    return;
  }
  const eventId = wizard.data.eventId;
  clearWizard(ctx.telegramUserId);
  const result = await bindReviewToAccount({
    userId: ctx.dbUserId,
    eventId,
    accountId,
    notify: async ({ telegramUserId, text }) => {
      await ctx.api.sendMessage(telegramUserId.toString(), text, { parse_mode: "HTML" });
    },
  });
  if (result.status === "POSTED" && !result.replay) {
    await showScreen(
      ctx,
      formatSuccess("Событие проведено", "Повтор того же уведомления вторую проводку не создаст."),
    );
    return;
  }
  if (result.status === "DUPLICATE") {
    await showScreen(
      ctx,
      formatSuccess("Уже в леджере", "Вторая проводка не создана."),
    );
    return;
  }
  await showScreen(ctx, formatError(result.reviewReason ?? "Событие осталось на проверке."));
}

function summarizePayload(payload: unknown): string {
  const parsed = ingestEventSchema.safeParse(payload);
  if (!parsed.success) return "Событие";
  const merchant = parsed.data.merchant ?? parsed.data.accountKey;
  return merchant.slice(0, 40);
}

function clip(label: string): string {
  return label.length > 30 ? `${label.slice(0, 29)}…` : label;
}
