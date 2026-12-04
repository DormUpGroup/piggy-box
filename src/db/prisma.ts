import { PrismaClient } from "@prisma/client";
import { isReadOperation, retryDb } from "./retry.js";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

/** One long-lived bot process. A larger idle pool is what Neon resets. */
function runtimeDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  const url = new URL(raw);
  url.searchParams.set("connection_limit", "1");
  url.searchParams.set("pool_timeout", "20");
  url.searchParams.set("connect_timeout", "15");
  return url.toString();
}

const databaseUrl = runtimeDatabaseUrl();

const base =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
  });

/**
 * Every query retries when Neon dropped the connection. Typed as PrismaClient on purpose: the
 * extension only wraps `query`, it does not change the client's shape.
 */
export const prisma = base.$extends({
  query: {
    $allOperations({ operation, args, query }) {
      return retryDb(() => query(args), {
        readOnly: isReadOperation(operation),
        onRetry: (error, attempt) => {
          const code = (error as { code?: string }).code ?? "connection error";
          console.warn(`Database ${code}, retry ${attempt}`);
        },
      });
    },
  },
}) as unknown as PrismaClient;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = base;
}
