import type { BotContext } from "../middleware/auth.js";
import { listAccountBalances } from "../../domain/accounts.js";
import { formatBalanceMessage } from "../formatters/messages.js";

export async function handleBalance(ctx: BotContext): Promise<void> {
  const balances = await listAccountBalances(ctx.dbUserId);
  await ctx.reply(formatBalanceMessage(balances), { parse_mode: "HTML" });
}
