import type { AccountType } from "@prisma/client";
import { createAccount, listAccountBalances, listAccounts } from "../../domain/accounts.js";
import { parseAmountToMinor } from "../../finance/money.js";
import { getEnv } from "../../config/env.js";
import {
  formatAccountsList,
  formatBalanceMessage,
} from "../formatters/messages.js";
import {
  accountTypeKeyboard,
  accountsActionsKeyboard,
  fundingAccountKeyboard,
} from "../keyboards.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import type { BotContext } from "../middleware/auth.js";

export async function handleAccounts(ctx: BotContext): Promise<void> {
  const balances = await listAccountBalances(ctx.dbUserId);
  await ctx.reply(formatAccountsList(balances), {
    parse_mode: "HTML",
    reply_markup: accountsActionsKeyboard(),
  });
}

export async function handleAccountCreateStart(ctx: BotContext): Promise<void> {
  startWizard(ctx.telegramUserId, "create_account", "name");
  await ctx.reply("Как назвать счёт?\nНапример: <code>Crédit Agricole</code>", {
    parse_mode: "HTML",
  });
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
    await ctx.reply("Выберите тип счёта:", {
      reply_markup: accountTypeKeyboard(),
    });
    return true;
  }

  if (wizard.step === "currency") {
    const currency = text.trim().toUpperCase() || getEnv().DEFAULT_CURRENCY;
    if (!/^[A-Z]{3}$/.test(currency)) {
      await ctx.reply("Валюта — три буквы, например EUR");
      return true;
    }
    wizard.data.currency = currency;
    wizard.step = "opening";
    await ctx.reply(
      `Начальный баланс в ${currency}?\nНапример: <code>834.20</code> или <code>0</code>`,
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
        `✅ Счёт <b>${created.name}</b> создан.\n\n${formatBalanceMessage(balances)}`,
        { parse_mode: "HTML" },
      );
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Ошибка создания счёта");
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
        "К какому счёту привязать карту? Списания пойдут на него и не задвоят баланс.",
        { reply_markup: fundingAccountKeyboard(fundable) },
      );
      return;
    }
  }

  session.wizard.step = "currency";
  await ctx.reply(
    `Валюта? По умолчанию <code>${getEnv().DEFAULT_CURRENCY}</code>\nОтправьте код (EUR, USD, ILS) или «${getEnv().DEFAULT_CURRENCY}»`,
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
  await ctx.reply(
    `Валюта? По умолчанию <code>${getEnv().DEFAULT_CURRENCY}</code>\nОтправьте код (EUR, USD, ILS) или «${getEnv().DEFAULT_CURRENCY}»`,
    { parse_mode: "HTML" },
  );
}
