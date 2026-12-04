import { Bot } from "grammy";
import type { AccountType } from "@prisma/client";
import { getEnv } from "../config/env.js";
import { authMiddleware, type BotContext } from "./middleware/auth.js";
import { MAIN_MENU, mainMenuKeyboard } from "./keyboards.js";
import {
  formatCancelled,
  formatError,
  formatHelp,
  formatStart,
  formatUnknownInput,
} from "./formatters/messages.js";
import { clearWizard, parseAccountTypeCallback } from "./session.js";
import { handleBalance } from "./handlers/balance.js";
import {
  handleAccountCreateStart,
  handleAccounts,
  handleAccountTypeCallback,
  handleAccountWizardText,
  handleFundingCallback,
} from "./handlers/accounts.js";
import {
  handleAddConfirm,
  handleAddMenu,
  handleAddTypeCallback,
  handleAddWizardText,
  handleRefundTargetCallback,
  handleTransferAccountCallback,
  tryHandleNaturalLanguage,
} from "./handlers/add.js";
import { handleReportMenu, handleReportPeriod } from "./handlers/report.js";
import {
  handleReconcileAccountCallback,
  handleReconcileConfirm,
  handleReconcileDismiss,
  handleReconcileMenu,
  handleReconcileWizardText,
} from "./handlers/reconcile.js";
import { handleCategoryCallback, handleTransactions } from "./handlers/transactions.js";
import { handleSettings, tryHandleSettingsText } from "./handlers/settings.js";
import { formatSheetHelp, formatSheetStart, SHEET_MENU, sheetMenuKeyboard } from "./ui/budget-screen.js";
import { handleReviewBind, handleReviewPick, handleSources } from "./handlers/sources.js";
import {
  handleBudgetCancel,
  handleAnalysis,
  handleBudgetBalances,
  handleBudgetConfirm,
  handleBudgetDebug,
  handleBudgetRenameStart,
  handleBudgetText,
  handleBudgetSummary,
  handleBudgetUndo,
  handleBudgetUndoLast,
  handleBudgetVoice,
  isBudgetSheetEnabled,
} from "./handlers/budget.js";

export function createBot(): Bot<BotContext> {
  const env = getEnv();
  const bot = new Bot<BotContext>(env.TELEGRAM_BOT_TOKEN);

  bot.use(authMiddleware());

  const sheetMode = isBudgetSheetEnabled();
  if (sheetMode) {
    // The budget lives in the Google Sheet. The old ledger commands are not registered, so nothing
    // can be written to Postgres by mistake. Remove the sheet variables to get them back.
    bot.command("start", async (ctx) => {
      await ctx.reply(formatSheetStart(), { parse_mode: "HTML", reply_markup: sheetMenuKeyboard() });
    });
    bot.command("help", async (ctx) => {
      await ctx.reply(formatSheetHelp(), { parse_mode: "HTML", reply_markup: sheetMenuKeyboard() });
    });
    bot.command("debug_sheet", (ctx) => handleBudgetDebug(ctx));
    bot.command("balance", (ctx) => handleBudgetBalances(ctx));
    bot.command("summary", (ctx) => handleBudgetSummary(ctx));
    bot.command("analysis", (ctx) => handleAnalysis(ctx, String(ctx.match ?? "")));
    bot.command("undo", (ctx) => handleBudgetUndoLast(ctx));
    bot.hears(SHEET_MENU.BALANCES, (ctx) => handleBudgetBalances(ctx));
    bot.hears(SHEET_MENU.SUMMARY, async (ctx) => {
      await handleBudgetSummary(ctx);
      await handleAnalysis(ctx, "");
    });
    bot.hears(SHEET_MENU.UNDO, (ctx) => handleBudgetUndoLast(ctx));
  } else {
    bot.command("start", async (ctx) => {
      await ctx.reply(formatStart(), { parse_mode: "HTML", reply_markup: mainMenuKeyboard() });
    });

    bot.command("help", async (ctx) => {
      await ctx.reply(formatHelp(), { parse_mode: "HTML" });
    });

    bot.command("balance", (ctx) => handleBalance(ctx));
    bot.command("accounts", (ctx) => handleAccounts(ctx));
    bot.command("add", (ctx) => handleAddMenu(ctx));
    bot.command("transactions", (ctx) => handleTransactions(ctx));
    bot.command("report", (ctx) => handleReportMenu(ctx));
    bot.command("reconcile", (ctx) => handleReconcileMenu(ctx));
    bot.command("settings", (ctx) => handleSettings(ctx));
    bot.command("sources", (ctx) => handleSources(ctx));

    bot.hears(MAIN_MENU.BALANCE, (ctx) => handleBalance(ctx));
    bot.hears(MAIN_MENU.ACCOUNTS, (ctx) => handleAccounts(ctx));
    bot.hears(MAIN_MENU.ADD, (ctx) => handleAddMenu(ctx));
    bot.hears(MAIN_MENU.REPORT, (ctx) => handleReportMenu(ctx));
    bot.hears(MAIN_MENU.RECONCILE, (ctx) => handleReconcileMenu(ctx));
    bot.hears(MAIN_MENU.SETTINGS, (ctx) => handleSettings(ctx));

    bot.callbackQuery("account:create", (ctx) => handleAccountCreateStart(ctx));
    bot.callbackQuery("account:refresh", (ctx) => handleAccounts(ctx));
    bot.callbackQuery("bal:refresh", (ctx) => handleBalance(ctx));
    bot.callbackQuery("nav:balance", (ctx) => handleBalance(ctx));
    bot.callbackQuery("nav:report", (ctx) => handleReportMenu(ctx));
    bot.callbackQuery("nav:accounts", (ctx) => handleAccounts(ctx));
    bot.callbackQuery("nav:add", (ctx) => handleAddMenu(ctx));
    bot.callbackQuery("nav:tx", (ctx) => handleTransactions(ctx));
    bot.callbackQuery("nav:reconcile", (ctx) => handleReconcileMenu(ctx));

    bot.callbackQuery(/^atype:/, async (ctx) => {
      const type = parseAccountTypeCallback(ctx.callbackQuery.data);
      if (!type) {
        await ctx.answerCallbackQuery({ text: "Неизвестный тип" });
        return;
      }
      await handleAccountTypeCallback(ctx, type as AccountType);
    });

    bot.callbackQuery("add:expense", (ctx) => handleAddTypeCallback(ctx, "expense"));
    bot.callbackQuery("add:income", (ctx) => handleAddTypeCallback(ctx, "income"));
    bot.callbackQuery("add:transfer", (ctx) => handleAddTypeCallback(ctx, "transfer"));
    bot.callbackQuery("add:refund", (ctx) => handleAddTypeCallback(ctx, "refund"));
    bot.callbackQuery("add:confirm", (ctx) => handleAddConfirm(ctx));

    bot.callbackQuery(/^fund:(.+)$/, async (ctx) => {
      const value = ctx.match![1]!;
      await handleFundingCallback(ctx, value === "skip" ? null : value);
    });

    bot.callbackQuery(/^refund_tx:(.+)$/, async (ctx) => {
      await handleRefundTargetCallback(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^xfer_from:(.+)$/, async (ctx) => {
      const id = ctx.match![1]!;
      await handleTransferAccountCallback(ctx, "from", id);
    });

    bot.callbackQuery(/^xfer_to:(.+)$/, async (ctx) => {
      const id = ctx.match![1]!;
      await handleTransferAccountCallback(ctx, "to", id);
    });

    bot.callbackQuery("report:today", (ctx) => handleReportPeriod(ctx, "today"));
    bot.callbackQuery("report:week", (ctx) => handleReportPeriod(ctx, "week"));
    bot.callbackQuery("report:month", (ctx) => handleReportPeriod(ctx, "month"));

    bot.callbackQuery(/^recon_acc:(.+)$/, async (ctx) => {
      await handleReconcileAccountCallback(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^recon:confirm:(.+)$/, async (ctx) => {
      await handleReconcileConfirm(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^recon:dismiss:(.+)$/, async (ctx) => {
      await handleReconcileDismiss(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^srce:(.+)$/, async (ctx) => {
      await handleReviewPick(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^srca:(.+)$/, async (ctx) => {
      await handleReviewBind(ctx, ctx.match![1]!);
    });

    bot.callbackQuery(/^cat:([^:]+):(.+)$/, async (ctx) => {
      await handleCategoryCallback(ctx, ctx.match![1]!, ctx.match![2]!);
    });
  }

  bot.callbackQuery(/^bud:ok:([a-f0-9]+)$/, (ctx) => handleBudgetConfirm(ctx, ctx.match![1]!));
  bot.callbackQuery(/^bud:ren:([a-f0-9]+):(\d+)$/, (ctx) => handleBudgetRenameStart(ctx, ctx.match![1]!, Number(ctx.match![2]!)));
  bot.callbackQuery(/^bud:no:([a-f0-9]+)$/, (ctx) => handleBudgetCancel(ctx, ctx.match![1]!));
  bot.callbackQuery(/^bud:undo:([a-f0-9]+)$/, (ctx) => handleBudgetUndo(ctx, ctx.match![1]!));

  bot.callbackQuery("cancel", async (ctx) => {
    clearWizard(ctx.telegramUserId);
    await ctx.answerCallbackQuery({ text: "Отменено" });
    await ctx.editMessageText(formatCancelled(), { parse_mode: "HTML" }).catch(async () => {
      await ctx.reply(formatCancelled(), { parse_mode: "HTML" });
    });
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;

    if (sheetMode) {
      // DeepSeek replaces the regex phrase parser when the sheet is configured.
      await handleBudgetText(ctx, text);
      return;
    }
    if (await handleAccountWizardText(ctx, text)) return;
    if (await handleAddWizardText(ctx, text)) return;
    if (await handleReconcileWizardText(ctx, text)) return;
    if (await tryHandleSettingsText(ctx, text)) return;
    if (await tryHandleNaturalLanguage(ctx, text)) return;

    await ctx.reply(formatUnknownInput(), { parse_mode: "HTML" });
  });

  bot.on(["message:voice", "message:audio"], async (ctx) => {
    if (!isBudgetSheetEnabled()) {
      await ctx.reply("Голосовые работают, когда подключена Google-таблица.");
      return;
    }
    await handleBudgetVoice(ctx);
  });

  bot.catch(async (err) => {
    console.error("Bot error:", err.error);
    try {
      await err.ctx.reply(formatError("Попробуйте ещё раз или откройте /help."), {
        parse_mode: "HTML",
      });
    } catch {
      // The chat may already be gone.
    }
  });

  return bot;
}
