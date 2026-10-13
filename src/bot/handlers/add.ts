import {
  findAccountByNameHint,
  listAccounts,
  resolveDefaultAccount,
} from "../../domain/accounts.js";
import {
  createExpenseOrIncome,
  findCategoryByHint,
  listCategories,
  listTransactions,
  resolveRefundTarget,
} from "../../domain/transactions.js";
import { createTransfer } from "../../domain/transfers.js";
import { parseManualPhrase } from "../../finance/nl-parse.js";
import { formatMinor, parseAmountToMinor } from "../../finance/money.js";
import { getEnv } from "../../config/env.js";
import { escapeHtml, formatTransactionNotice } from "../formatters/messages.js";
import {
  addTypeKeyboard,
  accountsSelectKeyboard,
  categoriesKeyboard,
  confirmPostKeyboard,
  refundTargetKeyboard,
} from "../keyboards.js";
import { clearWizard, getSession, startWizard } from "../session.js";
import type { BotContext } from "../middleware/auth.js";
import { getUserSettings } from "../../domain/users.js";

export async function handleAddMenu(ctx: BotContext): Promise<void> {
  await ctx.reply("Что добавить?", { reply_markup: addTypeKeyboard() });
}

export async function handleAddTypeCallback(
  ctx: BotContext,
  kind: "expense" | "income" | "transfer" | "refund",
): Promise<void> {
  await ctx.answerCallbackQuery();
  if (kind === "transfer") {
    const accounts = (await listAccounts(ctx.dbUserId)).filter((account) => !account.fundingAccountId);
    if (accounts.length < 2) {
      await ctx.reply("Для перевода нужно минимум 2 счёта.");
      return;
    }
    startWizard(ctx.telegramUserId, "add_transfer", "from");
    await ctx.reply("С какого счёта перевести?", {
      reply_markup: accountsSelectKeyboard(accounts, "xfer_from"),
    });
    return;
  }

  if (kind === "refund") {
    startWizard(ctx.telegramUserId, "add_refund", "amount");
    await ctx.reply("Сумма возврата?\nНапример: <code>10.00</code>", { parse_mode: "HTML" });
    return;
  }

  startWizard(ctx.telegramUserId, kind === "expense" ? "add_expense" : "add_income", "amount");
  await ctx.reply(
    kind === "expense"
      ? "Сумма расхода?\nНапример: <code>24.80</code>"
      : "Сумма дохода?\nНапример: <code>150</code>",
    { parse_mode: "HTML" },
  );
}

export async function handleAddWizardText(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const session = getSession(ctx.telegramUserId);
  const wizard = session.wizard;
  if (!wizard) return false;

  if (wizard.kind === "add_expense" || wizard.kind === "add_income") {
    return handleExpenseIncomeWizard(ctx, text);
  }
  if (wizard.kind === "add_transfer") {
    return handleTransferWizard(ctx, text);
  }
  if (wizard.kind === "add_refund") {
    return handleRefundWizard(ctx, text);
  }
  return false;
}

async function handleExpenseIncomeWizard(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const wizard = getSession(ctx.telegramUserId).wizard!;
  const settings = await getUserSettings(ctx.dbUserId);
  const currency = settings.defaultCurrency || getEnv().DEFAULT_CURRENCY;
  const isExpense = wizard.kind === "add_expense";

  if (wizard.step === "amount") {
    try {
      wizard.data.amountMinor = parseAmountToMinor(text, currency).toString();
      wizard.data.currency = currency;
      wizard.step = "merchant";
      await ctx.reply(
        isExpense
          ? "На что потратили? (магазин / описание)\nИли «-» чтобы пропустить"
          : "Откуда доход / описание?\nИли «-» чтобы пропустить",
      );
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Неверная сумма");
    }
    return true;
  }

  if (wizard.step === "merchant") {
    wizard.data.merchant = text === "-" ? "" : text.trim();
    wizard.step = "category_hint";
    await ctx.reply(
      "Категория? Например: продукты, кафе, транспорт\nИли «-» чтобы пропустить",
    );
    return true;
  }

  if (wizard.step === "confirm") {
    await ctx.reply("Нажмите «Записать» или «Отмена».");
    return true;
  }

  if (wizard.step === "category_hint") {
    if (text !== "-") {
      const cat = await findCategoryByHint(ctx.dbUserId, text);
      if (!cat) {
        await ctx.reply("Категория не найдена. Попробуйте ещё раз или «-»");
        return true;
      }
      wizard.data.categoryId = cat.id;
      wizard.data.categoryName = cat.name;
      wizard.data.categoryEmoji = cat.emoji;
    }

    wizard.step = "confirm";
    const amount = formatMinor(BigInt(wizard.data.amountMinor!), wizard.data.currency!, { html: true });
    await ctx.reply(
      [
        isExpense ? "➖ <b>Записать расход?</b>" : "➕ <b>Записать доход?</b>",
        "",
        amount,
        wizard.data.merchant ? escapeHtml(wizard.data.merchant) : "Без описания",
        wizard.data.categoryName
          ? `${wizard.data.categoryEmoji ?? ""} ${escapeHtml(wizard.data.categoryName)}`
          : "Категория позже",
      ].join("\n"),
      { parse_mode: "HTML", reply_markup: confirmPostKeyboard() },
    );
    return true;
  }

  return false;
}

export async function handleAddConfirm(ctx: BotContext): Promise<void> {
  const wizard = getSession(ctx.telegramUserId).wizard;
  if (!wizard || wizard.step !== "confirm" || (wizard.kind !== "add_expense" && wizard.kind !== "add_income")) {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }
  await ctx.answerCallbackQuery();
  const isExpense = wizard.kind === "add_expense";
  try {
    const result = await createExpenseOrIncome({
      userId: ctx.dbUserId,
      type: isExpense ? "EXPENSE" : "INCOME",
      amountMinor: BigInt(wizard.data.amountMinor!),
      currency: wizard.data.currency!,
      merchantText: wizard.data.merchant || undefined,
      ...(wizard.data.categoryId ? { categoryId: wizard.data.categoryId } : {}),
    });
    clearWizard(ctx.telegramUserId);
    const categories = await listCategories(ctx.dbUserId);
    await ctx.reply(
      formatTransactionNotice({
        merchant: result.transaction.merchantText ?? undefined,
        amountMinor: result.transaction.amountMinor,
        currency: result.transaction.currency,
        signed: isExpense ? "expense" : "income",
        categoryName: wizard.data.categoryName,
        categoryEmoji: wizard.data.categoryEmoji,
        accountName: result.account.name,
        accountType: result.account.type,
        balanceMinor: result.balance.amountMinor,
        balanceStatus: result.balance.accuracyStatus,
        confirmedMinor: result.balance.confirmedMinor,
      }),
      {
        parse_mode: "HTML",
        reply_markup: wizard.data.categoryId
          ? undefined
          : categoriesKeyboard(
              categories.slice(0, 12).map((category) => ({
                id: category.id,
                emoji: category.emoji,
                name: category.name,
              })),
              result.transaction.id,
            ),
      },
    );
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Не удалось записать операцию");
  }
}

async function handleTransferWizard(ctx: BotContext, text: string): Promise<boolean> {
  const wizard = getSession(ctx.telegramUserId).wizard!;
  if (wizard.step !== "amount") return false;

  try {
    const fromId = wizard.data.fromId!;
    const toId = wizard.data.toId!;
    const accounts = await listAccounts(ctx.dbUserId);
    const from = accounts.find((a) => a.id === fromId);
    if (!from) throw new Error("Счёт не найден");

    const amountMinor = parseAmountToMinor(text, from.currency);
    const result = await createTransfer({
      userId: ctx.dbUserId,
      fromAccountId: fromId,
      toAccountId: toId,
      amountMinor,
    });
    clearWizard(ctx.telegramUserId);
    await ctx.reply(
      [
        "💸 <b>Перевод</b>",
        "",
        formatMinor(amountMinor, from.currency, { html: true }),
        `${result.from.name} → ${result.to.name}`,
        "",
        `Остаток ${result.from.name}: ${formatMinor(result.fromBalance.amountMinor, result.from.currency)}`,
        `Остаток ${result.to.name}: ${formatMinor(result.toBalance.amountMinor, result.to.currency)}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Ошибка перевода");
  }
  return true;
}

async function handleRefundWizard(ctx: BotContext, text: string): Promise<boolean> {
  const wizard = getSession(ctx.telegramUserId).wizard!;
  const settings = await getUserSettings(ctx.dbUserId);
  const currency = settings.defaultCurrency || getEnv().DEFAULT_CURRENCY;

  if (wizard.step === "amount") {
    try {
      wizard.data.amountMinor = parseAmountToMinor(text, currency).toString();
      wizard.data.currency = currency;
      wizard.step = "merchant";
      await ctx.reply("Откуда возврат?\nИли «-» чтобы пропустить");
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Неверная сумма");
    }
    return true;
  }

  if (wizard.step === "merchant") {
    wizard.data.merchant = text === "-" ? "" : text.trim();
    wizard.step = "target";
    const expenses = await listTransactions(ctx.dbUserId, {
      type: "EXPENSE",
      status: "POSTED",
      currency,
      limit: 5,
    });
    if (expenses.length === 0) {
      clearWizard(ctx.telegramUserId);
      await ctx.reply("Нет проведённого расхода, к которому можно привязать возврат.");
      return true;
    }
    await ctx.reply("Какой расход возвращаем?", {
      reply_markup: refundTargetKeyboard(
        expenses.map((expense) => ({
          id: expense.id,
          label: `${(expense.merchantText ?? expense.account.name).slice(0, 20)} ${formatMinor(expense.amountMinor, expense.currency)}`,
        })),
      ),
    });
    return true;
  }

  if (wizard.step === "target") {
    await ctx.reply("Выберите расход кнопкой.");
    return true;
  }

  return false;
}

export async function handleRefundTargetCallback(
  ctx: BotContext,
  transactionId: string,
): Promise<void> {
  const session = getSession(ctx.telegramUserId);
  if (!session.wizard || session.wizard.kind !== "add_refund") {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }
  await ctx.answerCallbackQuery();
  try {
    const result = await createExpenseOrIncome({
      userId: ctx.dbUserId,
      type: "REFUND",
      amountMinor: BigInt(session.wizard.data.amountMinor!),
      currency: session.wizard.data.currency!,
      merchantText: session.wizard.data.merchant || undefined,
      relatedTransactionId: transactionId,
    });
    clearWizard(ctx.telegramUserId);
    await ctx.reply(
      formatTransactionNotice({
        merchant: result.transaction.merchantText ?? "Возврат",
        amountMinor: result.transaction.amountMinor,
        currency: result.transaction.currency,
        signed: "income",
        accountName: result.account.name,
        accountType: result.account.type,
        balanceMinor: result.balance.amountMinor,
        balanceStatus: result.balance.accuracyStatus,
      }),
      { parse_mode: "HTML" },
    );
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Ошибка возврата");
  }
}

export async function handleTransferAccountCallback(
  ctx: BotContext,
  role: "from" | "to",
  accountId: string,
): Promise<void> {
  const session = getSession(ctx.telegramUserId);
  if (!session.wizard || session.wizard.kind !== "add_transfer") {
    await ctx.answerCallbackQuery({ text: "Сессия истекла" });
    return;
  }

  await ctx.answerCallbackQuery();
  if (role === "from") {
    session.wizard.data.fromId = accountId;
    session.wizard.step = "to";
    const accounts = (await listAccounts(ctx.dbUserId)).filter(
      (account) => account.id !== accountId && !account.fundingAccountId,
    );
    await ctx.reply("На какой счёт?", {
      reply_markup: accountsSelectKeyboard(accounts, "xfer_to"),
    });
    return;
  }

  session.wizard.data.toId = accountId;
  session.wizard.step = "amount";
  await ctx.reply("Сумма перевода?");
}

export async function tryHandleNaturalLanguage(
  ctx: BotContext,
  text: string,
): Promise<boolean> {
  const settings = await getUserSettings(ctx.dbUserId);
  const parsed = parseManualPhrase(text, settings.defaultCurrency || getEnv().DEFAULT_CURRENCY);
  if (!parsed) return false;

  try {
    if (parsed.kind === "refund") {
      const target = await resolveRefundTarget(ctx.dbUserId, parsed.amountMinor, parsed.currency);
      if (target.kind === "none") {
        await ctx.reply("Не нашёл проведённый расход на эту сумму. Выберите его в «Добавить → Возврат».");
        return true;
      }
      if (target.kind === "many") {
        await ctx.reply("Несколько расходов на эту сумму. Выберите нужный в «Добавить → Возврат».");
        return true;
      }
      const result = await createExpenseOrIncome({
        userId: ctx.dbUserId,
        type: "REFUND",
        amountMinor: parsed.amountMinor,
        currency: parsed.currency,
        merchantText: parsed.merchantText,
        relatedTransactionId: target.transactionId,
        notes: parsed.rawNote,
      });
      await ctx.reply(
        formatTransactionNotice({
          merchant: result.transaction.merchantText ?? "Возврат",
          amountMinor: result.transaction.amountMinor,
          currency: result.transaction.currency,
          signed: "income",
          accountName: result.account.name,
          accountType: result.account.type,
          balanceMinor: result.balance.amountMinor,
          balanceStatus: result.balance.accuracyStatus,
        }),
        { parse_mode: "HTML" },
      );
      return true;
    }

    if (parsed.kind === "expense" || parsed.kind === "income") {
      let account = await resolveDefaultAccount(ctx.dbUserId, parsed.currency);
      if (!account) {
        await ctx.reply("Сначала создайте счёт (/accounts)");
        return true;
      }

      const categoryHint = parsed.merchantText;
      const category = categoryHint
        ? await findCategoryByHint(ctx.dbUserId, categoryHint)
        : null;

      const result = await createExpenseOrIncome({
        userId: ctx.dbUserId,
        accountId: account.id,
        type: parsed.kind === "expense" ? "EXPENSE" : "INCOME",
        amountMinor: parsed.amountMinor,
        currency: parsed.currency,
        merchantText: parsed.merchantText,
        categoryId: category?.id,
        notes: parsed.rawNote,
      });

      // Refresh account object in case resolve returned plain account
      account = result.account;

      await ctx.reply(
        formatTransactionNotice({
          merchant: result.transaction.merchantText ?? undefined,
          amountMinor: result.transaction.amountMinor,
          currency: result.transaction.currency,
          signed: parsed.kind,
          categoryName: category?.name,
          categoryEmoji: category?.emoji,
          accountName: account.name,
          accountType: account.type,
          balanceMinor: result.balance.amountMinor,
          balanceStatus: result.balance.accuracyStatus,
        }),
        { parse_mode: "HTML" },
      );
      return true;
    }

    if (parsed.kind === "transfer") {
      if (!parsed.fromHint || !parsed.toHint) {
        await ctx.reply("Укажите счета: «Перевёл 200 евро с Revolut на Cash»");
        return true;
      }
      const from = await findAccountByNameHint(ctx.dbUserId, parsed.fromHint);
      const to = await findAccountByNameHint(ctx.dbUserId, parsed.toHint);
      if (!from || !to) {
        await ctx.reply("Не нашёл один из счетов. Проверьте /accounts");
        return true;
      }
      const result = await createTransfer({
        userId: ctx.dbUserId,
        fromAccountId: from.id,
        toAccountId: to.id,
        amountMinor: parsed.amountMinor,
        notes: parsed.rawNote,
      });
      await ctx.reply(
        [
          "💸 <b>Перевод</b>",
          "",
          formatMinor(parsed.amountMinor, parsed.currency, { html: true }),
          `${result.from.name} → ${result.to.name}`,
        ].join("\n"),
        { parse_mode: "HTML" },
      );
      return true;
    }
  } catch (error) {
    await ctx.reply(error instanceof Error ? error.message : "Не удалось распознать операцию");
    return true;
  }

  return false;
}
