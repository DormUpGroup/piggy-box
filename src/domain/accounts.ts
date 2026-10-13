import {
  AccountType,
  BalanceAccuracyStatus,
  Prisma,
  SnapshotSource,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { computeBalanceFromLedger } from "../finance/balance.js";
import { assertSameCurrency } from "../finance/money.js";

export type AccountBalanceView = {
  accountId: string;
  name: string;
  type: AccountType;
  currency: string;
  amountMinor: bigint;
  accuracyStatus: BalanceAccuracyStatus;
};

export async function listAccounts(userId: string) {
  return prisma.account.findMany({
    where: { userId, isArchived: false },
    orderBy: { name: "asc" },
  });
}

export async function getAccountForUser(userId: string, accountId: string) {
  const account = await prisma.account.findFirst({
    where: { id: accountId, userId, isArchived: false },
  });
  if (!account) throw new Error("Счёт не найден");
  return account;
}

export async function findAccountByNameHint(userId: string, hint: string) {
  const accounts = await listAccounts(userId);
  const normalized = hint.trim().toLowerCase();
  return (
    accounts.find((a) => a.name.toLowerCase() === normalized) ??
    accounts.find((a) => a.name.toLowerCase().includes(normalized)) ??
    null
  );
}

export async function createAccount(input: {
  userId: string;
  name: string;
  type: AccountType;
  currency: string;
  openingBalanceMinor: bigint;
}): Promise<AccountBalanceView> {
  const currency = input.currency.toUpperCase();
  const name = input.name.trim();
  if (!name) throw new Error("Укажите название счёта");

  const now = new Date();

  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.account.create({
      data: {
        userId: input.userId,
        name,
        type: input.type,
        currency,
        accuracyStatus:
          input.openingBalanceMinor === 0n
            ? BalanceAccuracyStatus.UNKNOWN
            : BalanceAccuracyStatus.VERIFIED,
      },
    });

    if (input.openingBalanceMinor !== 0n) {
      await tx.balanceSnapshot.create({
        data: {
          userId: input.userId,
          accountId: created.id,
          amountMinor: input.openingBalanceMinor,
          currency,
          asOf: now,
          source: SnapshotSource.OPENING,
          note: "Начальный баланс",
        },
      });
    }

    const settings = await tx.userSettings.findUnique({
      where: { userId: input.userId },
    });
    if (settings && !settings.defaultAccountId) {
      await tx.userSettings.update({
        where: { userId: input.userId },
        data: { defaultAccountId: created.id },
      });
    }

    await tx.auditLog.create({
      data: {
        userId: input.userId,
        action: "account.create",
        entityType: "Account",
        entityId: created.id,
        metadata: {
          name,
          type: input.type,
          currency,
          openingBalanceMinor: input.openingBalanceMinor.toString(),
        },
      },
    });

    return created;
  });

  return {
    accountId: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
    amountMinor: input.openingBalanceMinor,
    accuracyStatus: account.accuracyStatus,
  };
}

export async function computeAccountBalance(
  userId: string,
  accountId: string,
): Promise<AccountBalanceView> {
  const account = await getAccountForUser(userId, accountId);

  const [snapshot, entries] = await Promise.all([
    prisma.balanceSnapshot.findFirst({
      where: { userId, accountId },
      orderBy: { asOf: "desc" },
    }),
    prisma.ledgerEntry.findMany({
      where: { userId, accountId },
      orderBy: { createdAt: "asc" },
      select: { amountMinor: true, createdAt: true },
    }),
  ]);

  const computed = computeBalanceFromLedger(
    snapshot
      ? { amountMinor: snapshot.amountMinor, asOf: snapshot.asOf }
      : null,
    entries,
    { discrepancy: account.accuracyStatus === "DISCREPANCY" },
  );

  // Keep stored status in sync when not discrepancy
  if (
    account.accuracyStatus !== "DISCREPANCY" &&
    account.accuracyStatus !== computed.accuracyStatus
  ) {
    await prisma.account.update({
      where: { id: accountId },
      data: { accuracyStatus: computed.accuracyStatus },
    });
  }

  return {
    accountId: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
    amountMinor: computed.amountMinor,
    accuracyStatus:
      account.accuracyStatus === "DISCREPANCY"
        ? "DISCREPANCY"
        : computed.accuracyStatus,
  };
}

export async function listAccountBalances(userId: string): Promise<AccountBalanceView[]> {
  const accounts = await listAccounts(userId);
  const views: AccountBalanceView[] = [];
  for (const account of accounts) {
    views.push(await computeAccountBalance(userId, account.id));
  }
  return views;
}

export function groupBalancesByCurrency(balances: AccountBalanceView[]) {
  const map = new Map<string, { totalMinor: bigint; accounts: AccountBalanceView[] }>();
  for (const b of balances) {
    const existing = map.get(b.currency);
    if (!existing) {
      map.set(b.currency, { totalMinor: b.amountMinor, accounts: [b] });
    } else {
      existing.totalMinor += b.amountMinor;
      existing.accounts.push(b);
    }
  }
  return map;
}

export function parseAccountType(input: string): AccountType {
  const key = input.trim().toLowerCase();
  const map: Record<string, AccountType> = {
    bank: AccountType.BANK,
    банк: AccountType.BANK,
    банковский: AccountType.BANK,
    card: AccountType.CARD,
    карта: AccountType.CARD,
    cash: AccountType.CASH,
    наличные: AccountType.CASH,
    wallet: AccountType.WALLET,
    кошелёк: AccountType.WALLET,
    кошелек: AccountType.WALLET,
    other: AccountType.OTHER,
    другое: AccountType.OTHER,
  };
  const type = map[key];
  if (!type) {
    throw new Error("Тип счёта: банк, карта, наличные, кошелёк, другое");
  }
  return type;
}

export async function resolveDefaultAccount(userId: string, currency?: string) {
  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  if (settings?.defaultAccountId) {
    const account = await prisma.account.findFirst({
      where: {
        id: settings.defaultAccountId,
        userId,
        isArchived: false,
        ...(currency ? { currency: currency.toUpperCase() } : {}),
      },
    });
    if (account) return account;
  }

  return prisma.account.findFirst({
    where: {
      userId,
      isArchived: false,
      ...(currency ? { currency: currency.toUpperCase() } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
}

export function assertAccountCurrency(accountCurrency: string, currency: string): void {
  assertSameCurrency(accountCurrency, currency);
}

export type TxClient = Prisma.TransactionClient;
