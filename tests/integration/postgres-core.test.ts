import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import type { PrismaClient } from "@prisma/client";
import { destroyFinanceUser, integrationDatabaseUrl } from "./harness.js";

const testUrl = integrationDatabaseUrl();

describe.skipIf(!testUrl)("postgresql ledger", () => {
  let prisma: PrismaClient;
  let userId = "";
  let telegramId = 0n;
  let api: {
    createAccount: typeof import("../../src/domain/accounts.js").createAccount;
    computeAccountBalance: typeof import("../../src/domain/accounts.js").computeAccountBalance;
    createExpenseOrIncome: typeof import("../../src/domain/transactions.js").createExpenseOrIncome;
    postPendingTransaction: typeof import("../../src/domain/transactions.js").postPendingTransaction;
    correctTransaction: typeof import("../../src/domain/transactions.js").correctTransaction;
    createTransfer: typeof import("../../src/domain/transfers.js").createTransfer;
    startReconciliation: typeof import("../../src/domain/reconciliation.js").startReconciliation;
    buildSpendReport: typeof import("../../src/domain/reports.js").buildSpendReport;
    ingestSourceEvent: typeof import("../../src/domain/ingestion.js").ingestSourceEvent;
    mapAccountSource: typeof import("../../src/domain/ingestion.js").mapAccountSource;
    mockPurchaseEvent: typeof import("../../src/domain/ingestion.js").mockPurchaseEvent;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = testUrl;
    process.env.DIRECT_URL = process.env.TEST_DIRECT_URL ?? testUrl;
    const db = await import("../../src/db/prisma.js");
    const accounts = await import("../../src/domain/accounts.js");
    const transactions = await import("../../src/domain/transactions.js");
    const transfers = await import("../../src/domain/transfers.js");
    const reconciliation = await import("../../src/domain/reconciliation.js");
    const reports = await import("../../src/domain/reports.js");
    const ingestion = await import("../../src/domain/ingestion.js");
    prisma = db.prisma;
    api = {
      createAccount: accounts.createAccount,
      computeAccountBalance: accounts.computeAccountBalance,
      createExpenseOrIncome: transactions.createExpenseOrIncome,
      postPendingTransaction: transactions.postPendingTransaction,
      correctTransaction: transactions.correctTransaction,
      createTransfer: transfers.createTransfer,
      startReconciliation: reconciliation.startReconciliation,
      buildSpendReport: reports.buildSpendReport,
      ingestSourceEvent: ingestion.ingestSourceEvent,
      mapAccountSource: ingestion.mapAccountSource,
      mockPurchaseEvent: ingestion.mockPurchaseEvent,
    };

    telegramId = BigInt(`${Date.now()}${Math.floor(Math.random() * 1000)}`);
    const user = await prisma.user.create({
      data: {
        telegramId,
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

  it("posts one pending transaction when two requests race", async () => {
    const account = await api.createAccount({
      userId,
      name: `Race ${userId}`,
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

    const results = await Promise.allSettled([
      api.postPendingTransaction(userId, pending.transaction.id),
      api.postPendingTransaction(userId, pending.transaction.id),
    ]);
    const created = results.filter(
      (result) => result.status === "fulfilled" && result.value.createdLedger,
    );
    expect(created).toHaveLength(1);
    expect(await prisma.ledgerEntry.count({ where: { transactionId: pending.transaction.id } })).toBe(1);
    const balance = await api.computeAccountBalance(userId, account.accountId);
    expect(balance.amountMinor).toBe(4_300n);
  });

  it("keeps one posting for a repeated external event and two for equal manual payments", async () => {
    const account = await api.createAccount({
      userId,
      name: `Dup ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 9_000n,
    });
    const externalId = `ext-${userId}-dup`;
    const first = api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 250n,
      currency: "EUR",
      externalId,
      source: "BANK_APP",
    });
    const second = api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 250n,
      currency: "EUR",
      externalId,
      source: "BANK_APP",
    });
    const [left, right] = await Promise.all([first, second]);
    expect(left.transaction.id).toBe(right.transaction.id);
    expect([left.idempotentReplay, right.idempotentReplay].filter(Boolean)).toHaveLength(1);
    expect(await prisma.ledgerEntry.count({ where: { transactionId: left.transaction.id } })).toBe(1);

    await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 250n,
      currency: "EUR",
    });
    await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 250n,
      currency: "EUR",
    });
    const manual = await prisma.transaction.count({
      where: { userId, accountId: account.accountId, externalId: null, amountMinor: 250n },
    });
    expect(manual).toBe(2);
    const balance = await api.computeAccountBalance(userId, account.accountId);
    expect(balance.amountMinor).toBe(9_000n - 250n - 250n - 250n);
  });

  it("moves money between accounts and rolls back a failed pair of legs", async () => {
    const bank = await api.createAccount({
      userId,
      name: `From ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 8_000n,
    });
    const cash = await api.createAccount({
      userId,
      name: `To ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 100n,
    });
    const transfer = await api.createTransfer({
      userId,
      fromAccountId: bank.accountId,
      toAccountId: cash.accountId,
      amountMinor: 1_500n,
    });
    expect(transfer.fromBalance.amountMinor).toBe(6_500n);
    expect(transfer.toBalance.amountMinor).toBe(1_600n);
    expect(await prisma.ledgerEntry.count({ where: { transactionId: transfer.transaction.id } })).toBe(2);

    const transactionsBefore = await prisma.transaction.count({ where: { userId } });
    const legsBefore = await prisma.ledgerEntry.count({ where: { userId } });
    await expect(
      prisma.$transaction(async (tx) => {
        const created = await tx.transaction.create({
          data: {
            userId,
            accountId: bank.accountId,
            counterpartyAccountId: cash.accountId,
            type: "TRANSFER",
            status: "POSTED",
            amountMinor: 400n,
            currency: "EUR",
            occurredAt: new Date(),
          },
        });
        await tx.ledgerEntry.create({
          data: {
            userId,
            accountId: bank.accountId,
            transactionId: created.id,
            amountMinor: -400n,
            currency: "EUR",
            effectiveAt: new Date(),
          },
        });
        throw new Error("forced failure");
      }),
    ).rejects.toThrow(/forced failure/);

    expect(await prisma.transaction.count({ where: { userId } })).toBe(transactionsBefore);
    expect(await prisma.ledgerEntry.count({ where: { userId } })).toBe(legsBefore);
    expect((await api.computeAccountBalance(userId, bank.accountId)).amountMinor).toBe(6_500n);
  });

  it("refunds part of an expense and can reverse a later correction", async () => {
    const account = await api.createAccount({
      userId,
      name: `Refund ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 4_000n,
    });
    const expense = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 1_000n,
      currency: "EUR",
    });
    const refund = await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "REFUND",
      amountMinor: 400n,
      currency: "EUR",
      relatedTransactionId: expense.transaction.id,
    });
    expect(refund.balance.amountMinor).toBe(3_400n);
    const corrected = await api.correctTransaction({
      userId,
      transactionId: refund.transaction.id,
      amountMinor: 250n,
      reason: "Частичный возврат",
    });
    expect(corrected.replacement.amountMinor).toBe(250n);
    const balance = await api.computeAccountBalance(userId, account.accountId);
    expect(balance.amountMinor).toBe(3_250n);
  });

  it("reads a historical balance from the opening snapshot", async () => {
    const account = await api.createAccount({
      userId,
      name: `History ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 12_000n,
    });
    const opening = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: account.accountId, source: "OPENING" },
    });
    const openingAsOf = new Date("2026-02-01T00:00:00.000Z");
    await prisma.balanceSnapshot.update({
      where: { id: opening.id },
      data: { asOf: openingAsOf, createdAt: openingAsOf },
    });
    const expenseAt = new Date("2026-02-01T01:00:00.000Z");
    await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 2_000n,
      currency: "EUR",
      occurredAt: expenseAt,
    });

    const before = await api.computeAccountBalance(userId, account.accountId, openingAsOf);
    const after = await api.computeAccountBalance(userId, account.accountId, expenseAt);
    expect(before.amountMinor).toBe(12_000n);
    expect(after.amountMinor).toBe(10_000n);
  });

  it("applies a backdated transaction discovered after reconciliation without rewriting the snapshot", async () => {
    const account = await api.createAccount({
      userId,
      name: `Late ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 20_000n,
    });
    const opening = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: account.accountId, source: "OPENING" },
    });
    const openingAsOf = new Date("2026-03-01T00:00:00.000Z");
    await prisma.balanceSnapshot.update({
      where: { id: opening.id },
      data: { asOf: openingAsOf, createdAt: openingAsOf },
    });
    const knownAt = new Date("2026-03-02T00:00:00.000Z");
    await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 1_000n,
      currency: "EUR",
      occurredAt: knownAt,
    });
    const reconcileAt = new Date("2026-03-03T00:00:00.000Z");
    const atReconcile = await api.computeAccountBalance(userId, account.accountId, reconcileAt);
    const started = await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: atReconcile.amountMinor,
      asOf: reconcileAt,
    });
    expect(started.deltaMinor).toBe(0n);

    const lateAt = new Date("2026-03-01T12:00:00.000Z");
    await api.createExpenseOrIncome({
      userId,
      accountId: account.accountId,
      type: "EXPENSE",
      amountMinor: 500n,
      currency: "EUR",
      occurredAt: lateAt,
      merchantText: "Опоздавший чек",
    });

    const snapshot = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: account.accountId, source: "USER_RECONCILE" },
    });
    expect(snapshot.amountMinor).toBe(19_000n);

    const current = await api.computeAccountBalance(userId, account.accountId);
    expect(current.amountMinor).toBe(18_500n);
    expect(current.confirmedMinor).toBe(19_000n);
    expect(current.accuracyStatus).toBe("ESTIMATED");

    const between = await api.computeAccountBalance(
      userId,
      account.accountId,
      new Date(lateAt.getTime() + 60_000),
    );
    expect(between.amountMinor).toBe(19_500n);
  });

  it("resolves a matching reconciliation and keeps a mismatch open", async () => {
    const account = await api.createAccount({
      userId,
      name: `Match ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 6_000n,
    });
    const now = await api.computeAccountBalance(userId, account.accountId);
    const matched = await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: now.amountMinor,
      asOf: new Date(),
    });
    expect(matched.deltaMinor).toBe(0n);
    expect(matched.reconciliation.status).toBe("RESOLVED");
    const verified = await prisma.account.findUniqueOrThrow({ where: { id: account.accountId } });
    expect(verified.accuracyStatus).toBe("VERIFIED");

    const mismatch = await api.startReconciliation({
      userId,
      accountId: account.accountId,
      actualMinor: now.amountMinor - 300n,
      asOf: new Date(),
    });
    expect(mismatch.deltaMinor).toBe(-300n);
    expect(mismatch.reconciliation.status).toBe("OPEN");
    const flagged = await prisma.account.findUniqueOrThrow({ where: { id: account.accountId } });
    expect(flagged.accuracyStatus).toBe("DISCREPANCY");
    const still = await api.computeAccountBalance(userId, account.accountId);
    expect(still.amountMinor).toBe(6_000n);
  });

  it("runs the bank and cash scenario through correction and excludes the transfer from spend", async () => {
    const bank = await api.createAccount({
      userId,
      name: `Scenario bank ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 100_000n,
    });
    const cash = await api.createAccount({
      userId,
      name: `Scenario cash ${userId}`,
      type: "CASH",
      currency: "EUR",
      openingBalanceMinor: 10_000n,
    });
    const bankOpening = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: bank.accountId, source: "OPENING" },
    });
    const cashOpening = await prisma.balanceSnapshot.findFirstOrThrow({
      where: { accountId: cash.accountId, source: "OPENING" },
    });
    const start = new Date("2026-04-01T08:00:00.000Z");
    await prisma.balanceSnapshot.update({
      where: { id: bankOpening.id },
      data: { asOf: start, createdAt: start },
    });
    await prisma.balanceSnapshot.update({
      where: { id: cashOpening.id },
      data: { asOf: start, createdAt: start },
    });
    const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);

    const lunch = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "EXPENSE",
      amountMinor: 2_500n,
      currency: "EUR",
      occurredAt: at(10),
      merchantText: "Обед",
    });
    await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "INCOME",
      amountMinor: 20_000n,
      currency: "EUR",
      occurredAt: at(20),
    });
    await api.createTransfer({
      userId,
      fromAccountId: bank.accountId,
      toAccountId: cash.accountId,
      amountMinor: 5_000n,
      occurredAt: at(30),
    });
    const pending = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "EXPENSE",
      amountMinor: 3_000n,
      currency: "EUR",
      status: "PENDING",
      occurredAt: at(40),
    });
    expect((await api.computeAccountBalance(userId, bank.accountId, at(40))).amountMinor).toBe(112_500n);

    const posted = await api.postPendingTransaction(userId, pending.transaction.id);
    const replay = await api.postPendingTransaction(userId, pending.transaction.id);
    expect(posted.createdLedger).toBe(true);
    expect(replay.createdLedger).toBe(false);

    await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "REFUND",
      amountMinor: 1_000n,
      currency: "EUR",
      relatedTransactionId: lunch.transaction.id,
      occurredAt: at(50),
    });

    const beforeClose = await api.computeAccountBalance(userId, bank.accountId, at(50));
    expect(beforeClose.amountMinor).toBe(110_500n);
    const closed = await api.startReconciliation({
      userId,
      accountId: bank.accountId,
      actualMinor: beforeClose.amountMinor,
      asOf: at(50),
    });
    expect(closed.deltaMinor).toBe(0n);

    const historical = await api.computeAccountBalance(userId, bank.accountId, start);
    expect(historical.amountMinor).toBe(100_000n);

    await expect(
      api.correctTransaction({
        userId,
        transactionId: lunch.transaction.id,
        amountMinor: 2_000n,
        reason: "Уже сверено",
      }),
    ).rejects.toThrow(/не переписывается|не новее/);

    const later = await api.createExpenseOrIncome({
      userId,
      accountId: bank.accountId,
      type: "EXPENSE",
      amountMinor: 500n,
      currency: "EUR",
      occurredAt: at(70),
    });
    const corrected = await api.correctTransaction({
      userId,
      transactionId: later.transaction.id,
      amountMinor: 200n,
      reason: "Неверная сумма",
    });
    const audit = await prisma.auditLog.findFirst({
      where: { userId, action: "transaction.correct", entityId: later.transaction.id },
    });
    expect(audit).not.toBeNull();
    expect(corrected.replacement.amountMinor).toBe(200n);

    const bankNow = await api.computeAccountBalance(userId, bank.accountId);
    const cashNow = await api.computeAccountBalance(userId, cash.accountId);
    expect(bankNow.amountMinor).toBe(110_300n);
    expect(cashNow.amountMinor).toBe(15_000n);

    const report = await api.buildSpendReport({
      userId,
      from: start,
      to: at(80),
      periodLabel: "scenario",
      accountId: bank.accountId,
      currency: "EUR",
    });
    expect(report[0]?.totalMinor).toBe(2_500n + 3_000n + 200n - 1_000n);
    const transferRows = await prisma.transaction.count({
      where: { userId, accountId: bank.accountId, type: "TRANSFER" },
    });
    expect(transferRows).toBe(1);
    expect(report[0]?.operationCount).toBe(4);
  });

  it("posts a mock purchase once and notifies Telegram", async () => {
    const bank = await api.createAccount({
      userId,
      name: `Ingest ${userId}`,
      type: "BANK",
      currency: "EUR",
      openingBalanceMinor: 50_000n,
    });
    await api.mapAccountSource({
      userId,
      accountId: bank.accountId,
      source: "MOCK",
      externalKey: "bank",
    });

    const notices: string[] = [];
    const event = api.mockPurchaseEvent({
      externalId: `mock-${userId}`,
      accountKey: "bank",
      amountMinor: 1_299n,
      merchant: "Lidl",
      telegramUserId: telegramId,
    });
    const posted = await api.ingestSourceEvent(event, {
      notify: async (notice) => {
        notices.push(notice.text);
      },
    });
    expect(posted.status).toBe("POSTED");
    expect(posted.balanceMinor).toBe("48701");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Lidl");

    const replay = await api.ingestSourceEvent(event, {
      notify: async (notice) => {
        notices.push(notice.text);
      },
    });
    expect(replay.replay).toBe(true);
    expect(replay.transactionId).toBe(posted.transactionId);
    expect(notices).toHaveLength(1);
    expect(await prisma.ledgerEntry.count({ where: { transactionId: posted.transactionId! } })).toBe(1);
    expect((await api.computeAccountBalance(userId, bank.accountId)).amountMinor).toBe(48_701n);

    const review = await api.ingestSourceEvent(
      api.mockPurchaseEvent({
        externalId: `mock-review-${userId}`,
        accountKey: "missing",
        amountMinor: 100n,
        merchant: "Unknown",
        telegramUserId: telegramId,
      }),
    );
    expect(review.status).toBe("NEEDS_REVIEW");
    expect(review.transactionId).toBeNull();

    const { handleIngestHttp } = await import("../../src/http/ingest.js");
    const server = createServer((req, res) => {
      void handleIngestHttp(req, res, {
        token: "integration-token-ok",
        allowedTelegramUserIds: [telegramId],
        notify: async () => undefined,
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const denied = await fetch(`http://127.0.0.1:${port}/v1/ingest/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
      });
      expect(denied.status).toBe(401);

      const accepted = await fetch(`http://127.0.0.1:${port}/v1/ingest/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer integration-token-ok",
        },
        body: JSON.stringify({ ...event, externalId: `mock-http-${userId}` }),
      });
      expect(accepted.status).toBe(201);
      const body = (await accepted.json()) as { transactionId: string | null };
      expect(body.transactionId).toBeTruthy();
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
});
