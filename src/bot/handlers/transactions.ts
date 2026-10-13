import { listRecentTransactions, updateTransactionCategory } from "../../domain/transactions.js";
import { escapeHtml } from "../formatters/messages.js";
import { formatMinor } from "../../finance/money.js";
import type { BotContext } from "../middleware/auth.js";

export async function handleTransactions(ctx: BotContext): Promise<void> {
  const items = await listRecentTransactions(ctx.dbUserId, 15);
  if (items.length === 0) {
    await ctx.reply(
      "📋 <b>Операции</b>\n\nПока пусто.\nНажмите «➕ Добавить» или напишите: <code>Потратил 12 евро на обед</code>",
      { parse_mode: "HTML" },
    );
    return;
  }

  const lines = ["📋 <b>Последние операции</b>", ""];
  for (const tx of items) {
    const sign =
      tx.type === "EXPENSE" || (tx.type === "TRANSFER" && !tx.counterpartyAccountId)
        ? "−"
        : tx.type === "INCOME" || tx.type === "REFUND"
          ? "+"
          : tx.type === "TRANSFER"
            ? "↔"
            : "±";
    const label = tx.merchantText ?? tx.type;
    const cat = tx.category ? `${tx.category.emoji} ` : "";
    lines.push(
      `${sign} ${formatMinor(tx.amountMinor, tx.currency, { html: true })} · ${cat}${escapeHtml(label)}`,
    );
    lines.push(`   ${escapeHtml(tx.account.name)} · ${tx.occurredAt.toISOString().slice(0, 10)}`);
  }

  await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
}

export async function handleCategoryCallback(
  ctx: BotContext,
  transactionId: string,
  categoryId: string,
): Promise<void> {
  await ctx.answerCallbackQuery({ text: "Категория сохранена" });
  const updated = await updateTransactionCategory(ctx.dbUserId, transactionId, categoryId);
  await ctx.reply(
    `✏️ Категория: ${updated.category?.emoji ?? ""} ${updated.category?.name ?? ""}`,
  );
}
