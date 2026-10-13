import { InlineKeyboard } from "grammy";
import { describe, expect, it } from "vitest";
import type { AccountBalanceView } from "../../src/domain/accounts.js";
import type { SpendReport } from "../../src/domain/reports.js";
import { formatClock, formatWhen } from "../../src/bot/ui/html.js";
import {
  balanceActionsKeyboard,
  categoriesKeyboard,
  MAIN_MENU,
  reconcileConfirmKeyboard,
  reportPeriodKeyboard,
} from "../../src/bot/ui/keyboards.js";
import {
  formatBalanceMessage,
  formatError,
  formatReconciliation,
  formatSpendReport,
  formatTransactionLine,
} from "../../src/bot/ui/screen.js";
import { showScreen } from "../../src/bot/ui/show.js";
import type { BotContext } from "../../src/bot/middleware/auth.js";

function account(overrides: Partial<AccountBalanceView> & Pick<AccountBalanceView, "name" | "amountMinor">): AccountBalanceView {
  return {
    accountId: overrides.accountId ?? overrides.name,
    name: overrides.name,
    type: overrides.type ?? "BANK",
    currency: overrides.currency ?? "EUR",
    amountMinor: overrides.amountMinor,
    pendingMinor: overrides.pendingMinor ?? 0n,
    availableMinor: overrides.availableMinor ?? overrides.amountMinor,
    confirmedMinor: overrides.confirmedMinor ?? null,
    confirmedAsOf: overrides.confirmedAsOf ?? null,
    accuracyStatus: overrides.accuracyStatus ?? "ESTIMATED",
    countsAsAsset: overrides.countsAsAsset ?? true,
    linkedFundingName: overrides.linkedFundingName ?? null,
  };
}

function callbacks(keyboard: InlineKeyboard): string[] {
  return keyboard.inline_keyboard.flatMap((row) =>
    row.flatMap((button) => ("callback_data" in button && button.callback_data ? [button.callback_data] : [])),
  );
}

describe("financial screens", () => {
  const now = new Date("2026-01-15T15:04:00.000Z");

  it("formats Rome clock time", () => {
    expect(formatClock(now, "Europe/Rome")).toBe("16:04");
    expect(formatWhen(now, "Europe/Rome")).toBe("15.01 16:04");
  });

  it("shows one shared status under a single total", () => {
    const text = formatBalanceMessage(
      [
        account({ name: "Revolut", amountMinor: 10_000n }),
        account({ name: "Cash", type: "CASH", amountMinor: 500n }),
      ],
      { now, timeZone: "Europe/Rome" },
    );

    expect(text).toContain("<b>€105.00</b>");
    expect(text.match(/<b>€/g)).toHaveLength(1);
    expect(text.indexOf("<b>€")).toBeLessThan(text.indexOf("Revolut"));
    expect(text.match(/Расчётный/g)).toHaveLength(1);
    expect(text).toContain("Обновлено 16:04");
    expect(text).toContain("Расчёт — не выписка банка.");
    expect(text).not.toContain("Сверен");
  });

  it("keeps a shared status once when currencies differ", () => {
    const text = formatBalanceMessage(
      [
        account({ name: "Euro", amountMinor: 100n, currency: "EUR" }),
        account({ name: "Dollar", amountMinor: 200n, currency: "USD" }),
      ],
      { now },
    );
    expect(text.match(/Расчётный/g)).toHaveLength(1);
    expect(text).toContain("<b>€1.00</b>");
    expect(text).toContain("<b>$2.00</b>");
  });

  it("shows different statuses on their own lines", () => {
    const text = formatBalanceMessage(
      [
        account({ name: "Ok", amountMinor: 100n, accuracyStatus: "ESTIMATED" }),
        account({
          name: "Gap",
          amountMinor: 200n,
          accuracyStatus: "DISCREPANCY",
          confirmedMinor: 150n,
        }),
      ],
      { now },
    );
    const pre = text.match(/<pre>([\s\S]*?)<\/pre>/)?.[1] ?? "";
    const amountRows = pre.split("\n\n").map((block) => block.split("\n")[0]!);
    expect(new Set(amountRows.map((row) => row.length)).size).toBe(1);
    expect(pre).toContain("🕒 Расчётный");
    expect(pre).toContain("⚠️ Требует сверки");
    expect(pre).toContain("банк €1.50");
    expect(text).not.toContain("· €");
  });

  it("does not turn a linked card into a second balance", () => {
    const text = formatBalanceMessage(
      [
        account({ name: "Bank", amountMinor: 10_000n }),
        account({
          name: "Visa",
          type: "CARD",
          amountMinor: 5_000n,
          countsAsAsset: false,
          linkedFundingName: "Bank",
        }),
      ],
      { now },
    );
    expect(text.match(/<b>€/g)).toHaveLength(1);
    expect(text).toContain("Visa");
    expect(text).toContain("привязана к Bank");
    expect(text).not.toContain("€50.00");
  });

  it("keeps amounts in one column with a blank line between accounts", () => {
    const text = formatBalanceMessage(
      [
        account({ name: "Crédit Agricole", amountMinor: 259_377n }),
        account({ name: "Revolut", amountMinor: 66_564n }),
        account({ name: "Unicredit", amountMinor: 827_535n }),
      ],
      { now },
    );
    const pre = text.match(/<pre>([\s\S]*?)<\/pre>/)?.[1];
    expect(pre).toBeTruthy();
    const rows = pre!.split("\n\n");
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((row) => row.length)).size).toBe(1);
    const decimals = rows.map((row) => row.length - row.lastIndexOf("."));
    expect(new Set(decimals).size).toBe(1);
    expect(rows[0]).toContain("Crédit Agricole");
    expect(rows[0]?.endsWith("€2 593.77")).toBe(true);
    expect(rows[1]?.endsWith("€665.64")).toBe(true);
    expect(rows[2]?.endsWith("€8 275.35")).toBe(true);
  });

  it("prints a bank figure only when it differs from the calculation", () => {
    const same = formatBalanceMessage(
      [
        account({
          name: "Bank",
          amountMinor: 10_000n,
          accuracyStatus: "VERIFIED",
          confirmedMinor: 10_000n,
        }),
      ],
      { now },
    );
    expect(same).toContain("Сверен");
    expect(same).not.toContain("банк €");
    expect(same).not.toContain("не выписка банка");

    const missing = formatBalanceMessage(
      [account({ name: "Bank", amountMinor: 10_000n, confirmedMinor: null })],
      { now },
    );
    expect(missing).not.toContain("банк €");
  });

  it("puts the spend total ahead of categories and keeps an empty period at zero", () => {
    const period = { from: now, to: now };
    const report: SpendReport = {
      currency: "EUR",
      totalMinor: 3_000n,
      operationCount: 2,
      byCategory: [
        { categoryId: "food", name: "Продукты", emoji: "🛒", totalMinor: 3_000n, count: 2 },
      ],
      periodLabel: "Сегодня",
      ...period,
    };
    const text = formatSpendReport(report);
    expect(text.indexOf("<b>€30.00</b>")).toBeLessThan(text.indexOf("Продукты"));
    expect(text).toContain("2 операции");

    const empty = formatSpendReport({
      ...report,
      totalMinor: 0n,
      operationCount: 0,
      byCategory: [],
    });
    expect(empty).toContain("<b>€0.00</b>");
    expect(empty).toContain("Операций нет");
    expect(empty).not.toContain("Продукты");
  });

  it("formats a transaction with category, amount, account and time", () => {
    const text = formatTransactionLine({
      type: "EXPENSE",
      amountMinor: 2480n,
      currency: "EUR",
      merchant: "Lidl <sale>",
      categoryName: "Продукты",
      categoryEmoji: "🛒",
      accountName: "Crédit",
      occurredAt: now,
      timeZone: "Europe/Rome",
    });
    expect(text).toContain("<b>−€24.80</b>");
    expect(text).toContain("Lidl &lt;sale&gt;");
    expect(text).toContain("🛒 Продукты");
    expect(text).toContain("Crédit");
    expect(text).toContain("15.01 16:04");
  });

  it("does not call a non-zero reconciliation verified", () => {
    const text = formatReconciliation({
      accountName: "Bank <1>",
      currency: "EUR",
      estimatedMinor: 10_000n,
      actualMinor: 9_000n,
      deltaMinor: -1000n,
    });
    expect(text).toContain("Bank &lt;1&gt;");
    expect(text).toContain("⚠️");
    expect(text).not.toContain("Сверен");
    expect(formatError("a < b")).toBe("<b>Не получилось</b>\na &lt; b");
  });
});

describe("screen transitions", () => {
  it("keeps the reply-menu labels and short callback data", () => {
    expect(MAIN_MENU).toEqual({
      BALANCE: "💰 Баланс",
      REPORT: "📊 Аналитика",
      ACCOUNTS: "💳 Счета",
      ADD: "➕ Добавить",
      RECONCILE: "🎯 Сверка",
      SETTINGS: "⚙️ Настройки",
    });

    const data = [
      ...callbacks(balanceActionsKeyboard()),
      ...callbacks(reportPeriodKeyboard()),
      ...callbacks(reconcileConfirmKeyboard("c".repeat(25))),
      ...callbacks(
        categoriesKeyboard(
          [{ id: "c".repeat(25), emoji: "🛒", name: "Продукты" }],
          "t".repeat(25),
        ),
      ),
    ];
    expect(data).toEqual(
      expect.arrayContaining(["nav:report", "nav:accounts", "nav:add", "bal:refresh", "report:today", "nav:tx"]),
    );
    for (const value of data) {
      expect(Buffer.byteLength(value, "utf8")).toBeLessThanOrEqual(64);
    }
  });

  it("edits an inline screen and replies when the message is new", async () => {
    const edited: string[] = [];
    const replied: string[] = [];
    const callbackCtx = {
      callbackQuery: { id: "1" },
      editMessageText: async (text: string) => {
        edited.push(text);
      },
      reply: async (text: string) => {
        replied.push(text);
      },
    } as unknown as BotContext;
    await showScreen(callbackCtx, "<b>Баланс</b>", balanceActionsKeyboard());
    expect(edited).toEqual(["<b>Баланс</b>"]);
    expect(replied).toEqual([]);

    const messageCtx = {
      reply: async (text: string) => {
        replied.push(text);
      },
    } as unknown as BotContext;
    await showScreen(messageCtx, "<b>Баланс</b>", balanceActionsKeyboard());
    expect(replied).toEqual(["<b>Баланс</b>"]);
  });

  it("leaves an unchanged callback message in place", async () => {
    const ctx = {
      callbackQuery: { id: "1" },
      editMessageText: async () => {
        throw new Error("Bad Request: message is not modified");
      },
      reply: async () => {
        throw new Error("should not send a new message");
      },
    } as unknown as BotContext;
    await showScreen(ctx, "<b>Баланс</b>", new InlineKeyboard());
  });
});
