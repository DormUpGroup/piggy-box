import { listAccounts } from "../../domain/accounts.js";
import { getUserTimezone } from "../../domain/users.js";
import {
  confirmAdjustment,
  dismissReconciliation,
  startReconciliation,
} from "../../domain/reconciliation.js";
import { parseAmountToMinor } from "../../finance/money.js";
import { parseUserDateTime } from "../../finance/time.js";
import {
  escapeHtml,
  formatEmpty,
  formatError,
  formatPrompt,
  formatReconciliation,
  formatSuccess,
  formatTransactionNotice,
} from "../formatters/messages.js";
import {
  accountsSelectKeyboard,
  reconcileConfirmKeyboard,
} from "../keyboards.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import type { BotContext } from "../middleware/auth.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleReconcileMenu(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  const accounts = (await listAccounts(ctx.dbUserId)).filter((account) => !account.fundingAccountId);
  if (accounts.length === 0) {
    await showScreen(ctx, formatEmpty("Сверка", "Сначала создайте счёт в «💳 Счета»."));
    return;
  }
  startWizard(ctx.telegramUserId, "reconcile", "account");
  await showScreen(
    ctx,
    formatPrompt("Какой счёт"),
    accountsSelectKeyboard(accounts, "recon_acc"),
  );
}

export async function handleReconcileAccountCallback(
  ctx: BotContext,
  accountId: string,
): Promise<void> {
  const session = getSession(ctx.telegramUserId);
  if (!session.wizard || session.wizard.kind !== "reconcile") {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }
  await ctx.answerCallbackQuery();
  session.wizard.data.accountId = accountId;
  session.wizard.step = "actual";
  const account = (await listAccounts(ctx.dbUserId)).find((a) => a.id === accountId);
  await showScreen(
    ctx,
    formatPrompt(
      "Фактический остаток",
      `${escapeHtml(account?.name ?? "Счёт")} · ${escapeHtml(account?.currency ?? "")}\nНапример: <code>819.20</code>`,
    ),
  );
}

export async function handleReconcileWizardText(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const wizard = getSession(ctx.telegramUserId).wizard;
  if (!wizard || wizard.kind !== "reconcile" || (wizard.step !== "actual" && wizard.step !== "asof")) {
    return false;
  }

  try {
    const accounts = await listAccounts(ctx.dbUserId);
    const account = accounts.find((a) => a.id === wizard.data.accountId);
    if (!account) throw new Error("Счёт не найден");

    if (wizard.step === "actual") {
      const actualMinor = parseAmountToMinor(text, account.currency);
      wizard.data.actualMinor = actualMinor.toString();
      wizard.step = "asof";
      await ctx.reply(
        formatPrompt(
          "На какой момент",
          "<code>13.10.2026 18:30</code> или «-» для текущего времени",
        ),
        { parse_mode: "HTML" },
      );
      return true;
    }

    const asOf = parseUserDateTime(text, await getUserTimezone(ctx.dbUserId));
    const actualMinor = BigInt(wizard.data.actualMinor!);
    const result = await startReconciliation({
      userId: ctx.dbUserId,
      accountId: account.id,
      actualMinor,
      asOf,
    });

    clearWizard(ctx.telegramUserId);

    const message = formatReconciliation({
      accountName: account.name,
      currency: account.currency,
      estimatedMinor: result.estimatedMinor,
      actualMinor: result.actualMinor,
      deltaMinor: result.deltaMinor,
      asOfLabel: text.trim() === "-" ? "сейчас" : text.trim(),
      pendingCount: result.pendingCount,
      laterCount: result.laterCount,
    });

    if (result.deltaMinor === 0n) {
      await ctx.reply(message, { parse_mode: "HTML" });
    } else {
      await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: reconcileConfirmKeyboard(result.reconciliation.id),
      });
    }
  } catch (error) {
    await ctx.reply(formatError(error instanceof Error ? error.message : "Ошибка сверки"), {
      parse_mode: "HTML",
    });
  }
  return true;
}

export async function handleReconcileConfirm(
  ctx: BotContext,
  reconciliationId: string,
): Promise<void> {
  await ctx.answerCallbackQuery();
  try {
    const result = await confirmAdjustment({
      userId: ctx.dbUserId,
      reconciliationId,
    });
    await showScreen(
      ctx,
      `${formatTransactionNotice({
        merchant: "Корректировка баланса",
        amountMinor: result.reconciliation.deltaMinor,
        currency: result.account.currency,
        signed: "adjustment",
        accountName: result.account.name,
        accountType: result.account.type,
        balanceMinor: result.balance.amountMinor,
        balanceStatus: result.balance.accuracyStatus,
        confirmedMinor: result.balance.confirmedMinor,
      })}\n\n${formatSuccess("Сверка завершена")}`,
    );
  } catch (error) {
    await showScreen(ctx, formatError(error instanceof Error ? error.message : "Ошибка корректировки"));
  }
}

export async function handleReconcileDismiss(
  ctx: BotContext,
  reconciliationId: string,
): Promise<void> {
  await ctx.answerCallbackQuery();
  await dismissReconciliation(ctx.dbUserId, reconciliationId);
  await showScreen(
    ctx,
    formatSuccess("Расхождение оставлено", "Прошлые проводки не изменены. Статус счёта сохранён."),
  );
}
