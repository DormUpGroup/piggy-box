-- Unified ingestion. Additive only: existing ledger rows are not rewritten.

ALTER TYPE "TransactionSource" ADD VALUE IF NOT EXISTS 'MOCK';
ALTER TYPE "TransactionSource" ADD VALUE IF NOT EXISTS 'APPLE_SHORTCUT';
ALTER TYPE "TransactionSource" ADD VALUE IF NOT EXISTS 'ANDROID_NOTIFICATION';
ALTER TYPE "TransactionSource" ADD VALUE IF NOT EXISTS 'BANK_STATEMENT';

CREATE TYPE "IngestSource" AS ENUM ('MOCK', 'APPLE_SHORTCUT', 'ANDROID_NOTIFICATION', 'BANK_STATEMENT');

CREATE TYPE "SourceEventStatus" AS ENUM ('POSTED', 'DUPLICATE', 'NEEDS_REVIEW');

CREATE TABLE "SourceEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "IngestSource" NOT NULL,
    "externalId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "SourceEventStatus" NOT NULL,
    "transactionId" TEXT,
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AccountSourceMap" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "source" "IngestSource" NOT NULL,
    "externalKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountSourceMap_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SourceEvent_userId_source_externalId_key" ON "SourceEvent"("userId", "source", "externalId");
CREATE INDEX "SourceEvent_userId_createdAt_idx" ON "SourceEvent"("userId", "createdAt");

CREATE UNIQUE INDEX "AccountSourceMap_userId_source_externalKey_key" ON "AccountSourceMap"("userId", "source", "externalKey");
CREATE INDEX "AccountSourceMap_accountId_idx" ON "AccountSourceMap"("accountId");

ALTER TABLE "SourceEvent" ADD CONSTRAINT "SourceEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SourceEvent" ADD CONSTRAINT "SourceEvent_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AccountSourceMap" ADD CONSTRAINT "AccountSourceMap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccountSourceMap" ADD CONSTRAINT "AccountSourceMap_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
