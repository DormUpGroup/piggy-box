import { listAccounts } from "../../domain/accounts.js";
import { getUserTimezone } from "../../domain/users.js";
import {
  confirmAdjustment,
  dismissReconciliation,
  startReconciliation,
} from "../../domain/reconciliation.js";
import { parseAmountToMinor } from "../../finance/money.js";
import { parseUserDateTime } from "../../finance/time.js";
import { formatReconciliation, formatTransactionNotice } from "../formatters/messages.js";
import {
  accountsSelectKeyboard,
  reconcileConfirmKeyboard,
} from "../keyboards.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import type { BotContext } from "../middleware/auth.js";

export async function handleReconcileMenu(ctx: BotContext): Promise<void> {
  const accounts = (await listAccounts(ctx.dbUserId)).filter((account) => !account.fundingAccountId);
  if (accounts.length === 0) {
    await ctx.reply("Сначала создайте счёт (/accounts)");
    return;
  }
  startWizard(ctx.telegramUserId, "reconcile", "account");
  await ctx.reply("Какой счёт сверить?", {
    reply_markup: accountsSelectKeyboard(accounts, "recon_acc"),
  });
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
  await ctx.reply(
    `Фактический баланс счета <b>${account?.name ?? ""}</b> (${account?.currency ?? ""})?\nНапример: <code>819.20</code>`,
    { parse_mode: "HTML" },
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
        "На какой момент этот остаток?\n<code>13.10.2026 18:30</code> или «-» для текущего времени",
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
    await ctx.reply(error instanceof Error ? error.message : "Ошибка сверки");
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
    await ctx.reply(
      formatTransactionNotice({
        merchant: "Корректировка баланса",
        amountMinor: result.reconciliation.deltaMinor,
        currency: result.account.currency,
        signed: "adjustment",
        accountName: result.account.name,
        accountType: result.account.type,
        balanceMinor: result.balance.amountMinor,
        balanceStatus: result.balance.accuracyStatus,
      }) + "\n\n✅ Сверка завершена.",
      { parse_mode: "HTML" },
    );
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Ошибка корректировки");
  }
}

export async function handleReconcileDismiss(
  ctx: BotContext,
  reconciliationId: string,
): Promise<void> {
  await ctx.answerCallbackQuery();
  await dismissReconciliation(ctx.dbUserId, reconciliationId);
  await ctx.reply("Сверка отменена. Расхождение сохранено в статусе счёта.");
}
