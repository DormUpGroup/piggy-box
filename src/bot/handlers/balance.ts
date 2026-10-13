import { listAccountBalances } from "../../domain/accounts.js";
import { getUserTimezone } from "../../domain/users.js";
import { formatBalanceMessage } from "../formatters/messages.js";
import { balanceActionsKeyboard } from "../keyboards.js";
import type { BotContext } from "../middleware/auth.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleBalance(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  const [balances, timeZone] = await Promise.all([
    listAccountBalances(ctx.dbUserId),
    getUserTimezone(ctx.dbUserId),
  ]);
  await showScreen(
    ctx,
    formatBalanceMessage(balances, { timeZone }),
    balanceActionsKeyboard(),
  );
}
