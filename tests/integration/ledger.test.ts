import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { destroyFinanceUser, integrationDatabaseUrl } from "./harness.js";

const testUrl = integrationDatabaseUrl();

describe.skipIf(!testUrl)("ledger integration", () => {
  let prisma: PrismaClient;
  let userId = "";
  let api: {
    createAccount: typeof import("../../src/domain/accounts.js").createAccount;
    listAccountBalances: typeof import("../../src/domain/accounts.js").listAccountBalances;
    computeAccountBalance: typeof import("../../src/domain/accounts.js").computeAccountBalance;
    groupBalancesByCurrency: typeof import("../../src/domain/accounts.js").groupBalancesByCurrency;
    createExpenseOrIncome: typeof import("../../src/domain/transactions.js").createExpenseOrIncome;
    postPendingTransaction: typeof import("../../src/domain/transactions.js").postPendingTransaction;
    correctTransaction: typeof import("../../src/domain/transactions.js").correctTransaction;
    listTransactions: typeof import("../../src/domain/transactions.js").listTransactions;
    createTransfer: typeof import("../../src/domain/transfers.js").createTransfer;
    startReconciliation: typeof import("../../src/domain/reconciliation.js").startReconciliation;
    confirmAdjustment: typeof import("../../src/domain/reconciliation.js").confirmAdjustment;
    dismissReconciliation: typeof import("../../src/domain/reconciliation.js").dismissReconciliation;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = testUrl;
    process.env.DIRECT_URL = process.env.TEST_DIRECT_URL ?? testUrl;
    const db = await import("../../src/db/prisma.js");
    const accounts = await import("../../src/domain/accounts.js");
    const transactions = await import("../../src/domain/transactions.js");
    const transfers = await import("../../src/domain/transfers.js");
    const reconciliation = await import("../../src/domain/reconciliation.js");
    prisma = db.prisma;
    api = {
      createAccount: accounts.createAccount,
      listAccountBalances: accounts.listAccountBalances,
      computeAccountBalance: accounts.computeAccountBalance,
      groupBalancesByCurrency: accounts.groupBalancesByCurrency,
      createExpenseOrIncome: transactions.createExpenseOrIncome,
      postPendingTransaction: transactions.postPendingTransaction,
      correctTransaction: transactions.correctTransaction,
      listTransactions: transactions.listTransactions,
      createTransfer: transfers.createTransfer,
      startReconciliation: reconciliation.startReconciliation,
      confirmAdjustment: reconciliation.confirmAdjustment,
      dismissReconciliation: reconciliation.dismissReconciliation,
    };

    const user = await prisma.user.create({
      data: {
        telegramId: BigInt(`${Date.now()}${Math.floor(Math.random() * 1000)}`),
        timezone: "Europe/Rome",
        locale: "ru",
        settings: { create: { defaultCurrency: "EUR" } },
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (!prisma || !userId) return;
    await destroyFinanceUser(prisma, userId);
    await prisma.$disconnect();
  });

  it("keeps opening history, transfers, refunds and equal manual payments", async () => {
    const bank = await api.createAccount({
      userId,
      name: `Bank ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 10_000n,
    });
    const cash = await api.createAccount({
      userId,
      name: `Cash ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 0n,
    });
    const wallet = await api.createAccount({
      userId,
      name: `Wallet ${userId}`,
      type: "WALLET",
      currency: "USD",
      openingBalanceMinor: 5_000n,
    });

    const openingSnapshots = await prisma.balanceSnapshot.count({
      where: { userId, source: "OPENING", accountId: cash.accountId, amountMinor: 0n },
    });
    expect(openingSnapshots).toBe(1);
    expect(bank.amountMinor).toBe(10_000n);
    expect(cash.amountMinor).toBe(0n);
    expect(wallet.amountMinor).toBe(5_000n);

    const lunch = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "EXPENSE",
      amountMinor: 1_000n,
      currency: "EUR",
      merchantText: "Lidl",
    });
    expect(lunch.balance.amountMinor).toBe(9_000n);
    expect(lunch.transaction.merchantId).toBeTruthy();

    const salary = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "INCOME",
      amountMinor: 2_000n,
      currency: "EUR",
    });
    expect(salary.balance.amountMinor).toBe(11_000n);

    const transfer = await api.createTransfer({
      userId,
      fromAccountId: bank.accountId,
      toAccountId: cash.accountId,
      amountMinor: 1_500n,
    });
    expect(transfer.fromBalance.amountMinor).toBe(9_500n);
    expect(transfer.toBalance.amountMinor).toBe(1_500n);

    const refund = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "REFUND",
      amountMinor: 400n,
      currency: "EUR",
      relatedTransactionId: lunch.transaction.id,
    });
    expect(refund.transaction.relatedTransactionId).toBe(lunch.transaction.id);
    expect(refund.balance.amountMinor).toBe(9_900n);
    const original = await prisma.transaction.findUniqueOrThrow({ where: { id: lunch.transaction.id } });
    expect(original.amountMinor).toBe(1_000n);
    expect(original.status).toBe("POSTED");

    await api.createExpenseOrIncome({
      userId,
      accountId: cash.accountId,
      type: "EXPENSE",
      amountMinor: 100n,
      currency: "EUR",
    });
    await api.createExpenseOrIncome({
      userId,
      accountId: cash.accountId,
      type: "EXPENSE",
      amountMinor: 100n,
      currency: "EUR",
    });
    const twins = await api.listTransactions(userId, {
      accountId: cash.accountId,
      type: "EXPENSE",
    });
    const equal = twins.filter((item) => item.amountMinor === 100n);
    expect(equal.length).toBe(2);

    const grouped = api.groupBalancesByCurrency(await api.listAccountBalances(userId));
    expect(grouped.get("USD")?.totalMinor).toBe(5_000n);
    expect(grouped.get("EUR")?.totalMinor).toBe(11_200n);
  });

  it("posts a pending expense once and ignores a repeated external id", async () => {
    const account = await api.createAccount({
      userId,
      name: `Pending ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 5_000n,
    });
    const pending = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 700n,
      currency: "EUR",
      status: "PENDING",
    });
    expect(pending.balance.amountMinor).toBe(5_000n);
    expect(pending.balance.availableMinor).toBe(4_300n);

    const firstPost = await api.postPendingTransaction(userId, pending.transaction.id);
    const secondPost = await api.postPendingTransaction(userId, pending.transaction.id);
    expect(firstPost.createdLedger).toBe(true);
    expect(secondPost.createdLedger).toBe(false);
    const legs = await prisma.ledgerEntry.count({ where: { transactionId: pending.transaction.id } });
    expect(legs).toBe(1);
    const posted = await api.listAccountBalances(userId);
    const view = posted.find((item) => item.accountId === account.accountId);
    expect(view?.amountMinor).toBe(4_300n);

    const tagged = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 50n,
      currency: "EUR",
      externalId: `evt-${userId}`,
      source: "BANK_APP",
    });
    const replay = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 50n,
      currency: "EUR",
      externalId: `evt-${userId}`,
      source: "BANK_APP",
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.transaction.id).toBe(tagged.transaction.id);
    expect(await prisma.ledgerEntry.count({ where: { transactionId: tagged.transaction.id } })).toBe(1);
  });

  it("records a discrepancy without rewriting the opening snapshot", async () => {
    const account = await api.createAccount({
      userId,
      name: `Reconcile ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 8_000n,
    });
    const opening = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: account.accountId, source: "OPENING" },
    });

    const started = await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: 7_500n,
      asOf: new Date(),
    });
    expect(started.deltaMinor).toBe(-500n);
    expect(started.reconciliation.status).toBe("OPEN");

    const confirmed = await api.confirmAdjustment({
      userId,
      reconciliationId: started.reconciliation.id,
      reason: "Пропущенная комиссия",
    });
    expect(confirmed.balance.amountMinor).toBe(7_500n);

    const openingAfter = await prisma.balanceSnapshot.findUniqueOrThrow({ where: { id: opening.id } });
    expect(openingAfter.amountMinor).toBe(8_000n);
    const stored = await prisma.account.findUniqueOrThrow({ where: { id: account.accountId } });
    expect(stored.lastReconciledAt).not.toBeNull();

    const mismatch = await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: 7_000n,
      asOf: new Date(),
    });
    await api.dismissReconciliation(userId, mismatch.reconciliation.id);
    const still = await prisma.account.findUniqueOrThrow({ where: { id: account.accountId } });
    expect(still.accuracyStatus).toBe("DISCREPANCY");
    const audit = await prisma.auditLog.findFirst({
      where: { userId, action: "reconciliation.dismiss", entityId: mismatch.reconciliation.id },
    });
    expect(audit).not.toBeNull();
  });

  it("corrects a later expense with a reversal and refuses a closed period", async () => {
    const account = await api.createAccount({
      userId,
      name: `Correct ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 4_000n,
    });
    const expense = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 800n,
      currency: "EUR",
    });
    const corrected = await api.correctTransaction({
      userId,
      transactionId: expense.transaction.id,
      amountMinor: 500n,
      reason: "Неверная сумма",
    });
    const original = await prisma.transaction.findUniqueOrThrow({ where: { id: expense.transaction.id } });
    expect(original.amountMinor).toBe(800n);
    expect(original.status).toBe("REVERSED");
    expect(corrected.replacement.amountMinor).toBe(500n);
    const balance = (await api.listAccountBalances(userId)).find(
      (item) => item.accountId === account.accountId,
    );
    expect(balance?.amountMinor).toBe(3_500n);

    const closedExpense = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 100n,
      currency: "EUR",
    });
    const asOf = new Date();
    const atClose = await api.computeAccountBalance(userId, account.accountId, asOf);
    await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: atClose.amountMinor,
      asOf,
    });
    await expect(
      api.correctTransaction({
        userId,
        transactionId: closedExpense.transaction.id,
        amountMinor: 50n,
        reason: "Слишком поздно",
      }),
    ).rejects.toThrow(/не переписывается|не новее/);
  });

  it("posts a linked card onto the bank account once", async () => {
    const bank = await api.createAccount({
      userId,
      name: `Funding ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 20_000n,
    });
    const card = await api.createAccount({
      userId,
      name: `Card ${userId}`,
      type: "CARD",
      currency: "EUR",
      openingBalanceMinor: 0n,
      fundingAccountId: bank.accountId,
    });
    expect(card.countsAsAsset).toBe(false);

    await api.createExpenseOrIncome({
      userId,
      accountId: card.accountId,
      type: "EXPENSE",
      amountMinor: 2_500n,
      currency: "EUR",
      merchantText: "Cafe",
    });

    const views = await api.listAccountBalances(userId);
    const bankView = views.find((item) => item.accountId === bank.accountId);
    const cardView = views.find((item) => item.accountId === card.accountId);
    expect(bankView?.amountMinor).toBe(17_500n);
    expect(cardView?.countsAsAsset).toBe(false);
    const eurAssets = views
      .filter((item) => item.currency === "EUR" && item.countsAsAsset)
      .reduce((sum, item) => sum + item.amountMinor, 0n);
    expect(api.groupBalancesByCurrency(views).get("EUR")?.totalMinor).toBe(eurAssets);
    expect(eurAssets).toBeGreaterThan(0n);
    expect(views.some((item) => item.accountId === card.accountId && item.countsAsAsset)).toBe(false);
    expect(await prisma.ledgerEntry.count({ where: { accountId: card.accountId } })).toBe(0);
  });
});
