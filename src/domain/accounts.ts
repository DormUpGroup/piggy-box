import {
  AccountType,
  BalanceAccuracyStatus,
  Prisma,
  SnapshotSource,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import {
  computeBalanceFromLedger,
  groupAssetBalances,
  selectBalanceAnchor,
  selectConfirmedSnapshot,
} from "../finance/balance.js";
import { assertSameCurrency } from "../finance/money.js";
import { signedLedgerAmount } from "../finance/posting.js";

export type AccountBalanceView = {
  accountId: string;
  name: string;
  type: AccountType;
  currency: string;
  amountMinor: bigint;
  pendingMinor: bigint;
  availableMinor: bigint;
  confirmedMinor: bigint | null;
  confirmedAsOf: Date | null;
  accuracyStatus: BalanceAccuracyStatus;
  countsAsAsset: boolean;
  linkedFundingName: string | null;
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
    accounts.find((account) => account.name.toLowerCase() === normalized) ??
    accounts.find((account) => account.name.toLowerCase().includes(normalized)) ??
    null
  );
}

export async function createAccount(input: {
  userId: string;
  name: string;
  type: AccountType;
  currency: string;
  openingBalanceMinor: bigint;
  fundingAccountId?: string;
}): Promise<AccountBalanceView> {
  const currency = input.currency.toUpperCase();
  const name = input.name.trim();
  if (!name) throw new Error("Укажите название счёта");

  let fundingAccountId: string | null = null;
  if (input.fundingAccountId) {
    if (input.type !== AccountType.CARD) {
      throw new Error("К счёту привязывается только карта");
    }
    const funding = await getAccountForUser(input.userId, input.fundingAccountId);
    if (funding.fundingAccountId) {
      throw new Error("Нельзя привязать карту к другой привязанной карте");
    }
    assertSameCurrency(funding.currency, currency);
    if (input.openingBalanceMinor !== 0n) {
      throw new Error("Начальный баланс укажите на счёте, с которого списывается карта");
    }
    fundingAccountId = funding.id;
  }

  const now = new Date();
  const linked = Boolean(fundingAccountId);

  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.account.create({
      data: {
        userId: input.userId,
        name,
        type: input.type,
        currency,
        fundingAccountId,
        accuracyStatus: linked
          ? BalanceAccuracyStatus.UNKNOWN
          : BalanceAccuracyStatus.VERIFIED,
      },
    });

    if (!linked) {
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
    if (settings && !settings.defaultAccountId && !linked) {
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
          fundingAccountId,
        },
      },
    });

    return created;
  });

  return computeAccountBalance(input.userId, account.id);
}

export async function computeAccountBalance(
  userId: string,
  accountId: string,
  asOf: Date = new Date(),
): Promise<AccountBalanceView> {
  const account = await prisma.account.findFirst({
    where: { id: accountId, userId, isArchived: false },
    include: { fundingAccount: { select: { name: true } } },
  });
  if (!account) throw new Error("Счёт не найден");

  const [snapshots, entries, pending] = await Promise.all([
    prisma.balanceSnapshot.findMany({
      where: { userId, accountId },
    }),
    prisma.ledgerEntry.findMany({
      where: { userId, accountId },
      select: { amountMinor: true, effectiveAt: true, createdAt: true },
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        accountId,
        status: "PENDING",
        type: { in: ["EXPENSE", "INCOME", "REFUND"] },
      },
      select: { type: true, amountMinor: true, occurredAt: true },
    }),
  ]);

  if (account.fundingAccountId && entries.length === 0) {
    return {
      accountId: account.id,
      name: account.name,
      type: account.type,
      currency: account.currency,
      amountMinor: 0n,
      pendingMinor: 0n,
      availableMinor: 0n,
      confirmedMinor: null,
      confirmedAsOf: null,
      accuracyStatus: account.accuracyStatus,
      countsAsAsset: false,
      linkedFundingName: account.fundingAccount?.name ?? null,
    };
  }

  const anchor = selectBalanceAnchor(snapshots, asOf);
  const confirmed = selectConfirmedSnapshot(snapshots, asOf);
  const computed = computeBalanceFromLedger(
    anchor
      ? {
          amountMinor: anchor.amountMinor,
          asOf: anchor.asOf,
          source: anchor.source,
          recordedAt: anchor.createdAt,
        }
      : null,
    [
      ...entries.map((entry) => ({
        amountMinor: entry.amountMinor,
        effectiveAt: entry.effectiveAt,
        recordedAt: entry.createdAt,
      })),
      ...pending.map((transaction) => ({
        amountMinor: signedLedgerAmount(transaction.type, transaction.amountMinor),
        effectiveAt: transaction.occurredAt,
        pending: true,
      })),
    ],
    {
      discrepancy: account.accuracyStatus === "DISCREPANCY",
      asOf,
      confirmed: confirmed
        ? { amountMinor: confirmed.amountMinor, asOf: confirmed.asOf }
        : null,
    },
  );

  return {
    accountId: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
    amountMinor: computed.amountMinor,
    pendingMinor: computed.pendingMinor,
    availableMinor: computed.availableMinor,
    confirmedMinor: computed.confirmedMinor,
    confirmedAsOf: computed.confirmedAsOf,
    accuracyStatus:
      account.accuracyStatus === "DISCREPANCY"
        ? "DISCREPANCY"
        : computed.accuracyStatus,
    countsAsAsset: true,
    linkedFundingName: null,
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
  return groupAssetBalances(balances);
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
        fundingAccountId: null,
        ...(currency ? { currency: currency.toUpperCase() } : {}),
      },
    });
    if (account) return account;
  }

  return prisma.account.findFirst({
    where: {
      userId,
      isArchived: false,
      fundingAccountId: null,
      ...(currency ? { currency: currency.toUpperCase() } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function resolvePostingAccount(userId: string, accountId: string) {
  const selected = await getAccountForUser(userId, accountId);
  if (!selected.fundingAccountId) return selected;
  return getAccountForUser(userId, selected.fundingAccountId);
}

export function assertAccountCurrency(accountCurrency: string, currency: string): void {
  assertSameCurrency(accountCurrency, currency);
}

export type TxClient = Prisma.TransactionClient;
