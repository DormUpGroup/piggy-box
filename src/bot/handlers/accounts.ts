import type { AccountType } from "@prisma/client";
import { createAccount, listAccountBalances, listAccounts } from "../../domain/accounts.js";
import { parseAmountToMinor } from "../../finance/money.js";
import { getEnv } from "../../config/env.js";
import {
  formatAccountsList,
  formatBalanceMessage,
  formatError,
  formatPrompt,
  formatSuccess,
} from "../formatters/messages.js";
import {
  accountTypeKeyboard,
  accountsActionsKeyboard,
  fundingAccountKeyboard,
} from "../keyboards.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import type { BotContext } from "../middleware/auth.js";
import { answerLoading, showScreen } from "../ui/show.js";

export async function handleAccounts(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  const balances = await listAccountBalances(ctx.dbUserId);
  await showScreen(ctx, formatAccountsList(balances), accountsActionsKeyboard());
}

export async function handleAccountCreateStart(ctx: BotContext): Promise<void> {
  await answerLoading(ctx);
  startWizard(ctx.telegramUserId, "create_account", "name");
  await showScreen(ctx, formatPrompt("Название счёта", "Например: <code>Crédit Agricole</code>"));
}

export async function handleAccountWizardText(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const session = getSession(ctx.telegramUserId);
  const wizard = session.wizard;
  if (!wizard || wizard.kind !== "create_account") return false;

  if (wizard.step === "name") {
    wizard.data.name = text.trim();
    wizard.step = "type";
    await ctx.reply(formatPrompt("Тип счёта"), {
      parse_mode: "HTML",
      reply_markup: accountTypeKeyboard(),
    });
    return true;
  }

  if (wizard.step === "currency") {
    const currency = text.trim().toUpperCase() || getEnv().DEFAULT_CURRENCY;
    if (!/^[A-Z]{3}$/.test(currency)) {
      await ctx.reply(formatError("Валюта — три буквы, например EUR"), { parse_mode: "HTML" });
      return true;
    }
    wizard.data.currency = currency;
    wizard.step = "opening";
    await ctx.reply(
      formatPrompt(`Начальный баланс, ${currency}`, "Например: <code>834.20</code> или <code>0</code>"),
      { parse_mode: "HTML" },
    );
    return true;
  }

  if (wizard.step === "opening") {
    try {
      const currency = wizard.data.currency ?? getEnv().DEFAULT_CURRENCY;
      const opening = parseAmountToMinor(text, currency);
      const type = (wizard.data.type as AccountType) ?? "OTHER";
      const created = await createAccount({
        userId: ctx.dbUserId,
        name: wizard.data.name!,
        type,
        currency,
        openingBalanceMinor: opening,
        ...(wizard.data.fundingAccountId
          ? { fundingAccountId: wizard.data.fundingAccountId }
          : {}),
      });
      clearWizard(ctx.telegramUserId);
      const balances = await listAccountBalances(ctx.dbUserId);
      await ctx.reply(
        `${formatSuccess("Счёт создан", created.name)}\n\n${formatBalanceMessage(balances)}`,
        { parse_mode: "HTML" },
      );
    } catch (error) {
      await ctx.reply(formatError(error instanceof Error ? error.message : "Ошибка создания счёта"), {
        parse_mode: "HTML",
      });
    }
    return true;
  }

  return false;
}

export async function handleAccountTypeCallback(
  ctx: BotContext,
  type: AccountType,
): Promise<void> {
  const session = getSession(ctx.telegramUserId);
  if (!session.wizard || session.wizard.kind !== "create_account") {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }
  session.wizard.data.type = type;
  await ctx.answerCallbackQuery();

  if (type === "CARD") {
    const fundable = (await listAccounts(ctx.dbUserId)).filter(
      (account) =>
        (account.type === "BANK" || account.type === "WALLET") && !account.fundingAccountId,
    );
    if (fundable.length > 0) {
      session.wizard.step = "funding";
      await ctx.reply(
        formatPrompt("Счёт карты", "Списания пойдут на него и не задвоят баланс."),
        { parse_mode: "HTML", reply_markup: fundingAccountKeyboard(fundable) },
      );
      return;
    }
  }

  session.wizard.step = "currency";
  await askCurrency(ctx);
}

async function askCurrency(ctx: BotContext): Promise<void> {
  const currency = getEnv().DEFAULT_CURRENCY;
  await ctx.reply(
    formatPrompt("Валюта", `По умолчанию <code>${currency}</code>. Код: EUR, USD или ILS.`),
    { parse_mode: "HTML" },
  );
}

export async function handleFundingCallback(
  ctx: BotContext,
  fundingAccountId: string | null,
): Promise<void> {
  const session = getSession(ctx.telegramUserId);
  if (!session.wizard || session.wizard.kind !== "create_account") {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }
  await ctx.answerCallbackQuery();
  if (fundingAccountId) {
    session.wizard.data.fundingAccountId = fundingAccountId;
  } else {
    delete session.wizard.data.fundingAccountId;
  }
  session.wizard.step = "currency";
  await askCurrency(ctx);
}
