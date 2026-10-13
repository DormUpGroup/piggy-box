import { config as loadDotenv } from "dotenv";
import type { PrismaClient } from "@prisma/client";

loadDotenv();

const noticeFlag = Symbol.for("piggy.integration.notice");

export const INTEGRATION_NOT_EXECUTED =
  "NOT EXECUTED: PostgreSQL integration tests were not executed because TEST_DATABASE_URL is unavailable.";

export function integrationDatabaseUrl(): string | undefined {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    const globalFlags = globalThis as typeof globalThis & { [noticeFlag]?: boolean };
    if (!globalFlags[noticeFlag]) {
      globalFlags[noticeFlag] = true;
      console.error(INTEGRATION_NOT_EXECUTED);
    }
    return undefined;
  }

  assertIsolatedTestDatabase(testUrl, process.env.DATABASE_URL);
  return testUrl;
}

export function assertIsolatedTestDatabase(testUrl: string, appUrl: string | undefined): void {
  const test = parseDatabaseUrl(testUrl, "TEST_DATABASE_URL");
  const testSchema = test.searchParams.get("schema")?.trim() ?? "";
  if (!testSchema || testSchema === "public") {
    throw new Error(
      "Refusing to run integration tests: TEST_DATABASE_URL must use an isolated schema, not public.",
    );
  }

  if (!appUrl) return;
  if (testUrl === appUrl) {
    throw new Error("Refusing to run integration tests against the application database.");
  }

  const app = parseDatabaseUrl(appUrl, "DATABASE_URL");
  const appSchema = app.searchParams.get("schema")?.trim() || "public";
  const sameDatabase = app.host === test.host && app.pathname === test.pathname && appSchema === testSchema;
  if (sameDatabase) {
    throw new Error("Refusing to run integration tests against the application database.");
  }
}

export async function destroyFinanceUser(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.balanceAdjustment.deleteMany({ where: { userId } });
  await prisma.ledgerEntry.deleteMany({ where: { userId } });
  await prisma.sourceEvent.deleteMany({ where: { userId } });
  await prisma.transaction.updateMany({
    where: { userId },
    data: { relatedTransactionId: null },
  });
  await prisma.transaction.deleteMany({ where: { userId } });
  await prisma.reconciliation.deleteMany({ where: { userId } });
  await prisma.balanceSnapshot.deleteMany({ where: { userId } });
  await prisma.accountSourceMap.deleteMany({ where: { userId } });
  await prisma.paymentInstrument.deleteMany({ where: { userId } });
  await prisma.merchantRule.deleteMany({ where: { userId } });
  await prisma.merchant.deleteMany({ where: { userId } });
  await prisma.account.deleteMany({ where: { userId, fundingAccountId: { not: null } } });
  await prisma.account.deleteMany({ where: { userId } });
  await prisma.auditLog.deleteMany({ where: { userId } });
  await prisma.userSettings.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
}

function parseDatabaseUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} is not a valid database URL`);
  }
}
