import { listRecentTransactions, updateTransactionCategory } from "../../domain/transactions.js";
import { getUserTimezone } from "../../domain/users.js";
import { formatSuccess, formatTransactionLine, formatTransactionList } from "../formatters/messages.js";
import { transactionsKeyboard } from "../keyboards.js";
import type { BotContext } from "../middleware/auth.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleTransactions(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  const [items, timeZone] = await Promise.all([
    listRecentTransactions(ctx.dbUserId, 12),
    getUserTimezone(ctx.dbUserId),
  ]);
  if (items.length === 0) {
    await showScreen(ctx, formatTransactionList([], true), transactionsKeyboard());
    return;
  }

  const lines = items.map((tx) =>
    formatTransactionLine({
      type: tx.type,
      amountMinor: tx.amountMinor,
      currency: tx.currency,
      merchant: tx.merchantText,
      categoryName: tx.category?.name,
      categoryEmoji: tx.category?.emoji,
      accountName: tx.account.name,
      occurredAt: tx.occurredAt,
      timeZone,
    }),
  );
  await showScreen(ctx, formatTransactionList(lines), transactionsKeyboard());
}

export async function handleCategoryCallback(
  ctx: BotContext,
  transactionId: string,
  categoryId: string,
): Promise<void> {
  await ctx.answerCallbackQuery({ text: "Сохранено" });
  const updated = await updateTransactionCategory(ctx.dbUserId, transactionId, categoryId);
  const label = [updated.category?.emoji, updated.category?.name].filter(Boolean).join(" ");
  await showScreen(ctx, formatSuccess("Категория сохранена", label));
}
