-- Additive ledger clock. Existing amounts and rows stay in place.

ALTER TABLE "Account" ADD COLUMN "fundingAccountId" TEXT;
ALTER TABLE "Account" ADD COLUMN "lastReconciledAt" TIMESTAMP(3);

ALTER TABLE "Transaction" ADD COLUMN "relatedTransactionId" TEXT;

ALTER TABLE "LedgerEntry" ADD COLUMN "effectiveAt" TIMESTAMP(3);

UPDATE "LedgerEntry" AS le
SET "effectiveAt" = t."occurredAt"
FROM "Transaction" AS t
WHERE t."id" = le."transactionId"
  AND le."effectiveAt" IS NULL;

UPDATE "LedgerEntry"
SET "effectiveAt" = "createdAt"
WHERE "effectiveAt" IS NULL;

ALTER TABLE "LedgerEntry" ALTER COLUMN "effectiveAt" SET NOT NULL;

ALTER TABLE "Reconciliation" ADD COLUMN "asOf" TIMESTAMP(3);

UPDATE "Reconciliation"
SET "asOf" = "createdAt"
WHERE "asOf" IS NULL;

ALTER TABLE "Reconciliation" ALTER COLUMN "asOf" SET NOT NULL;

CREATE INDEX "Account_fundingAccountId_idx" ON "Account"("fundingAccountId");
CREATE INDEX "Transaction_relatedTransactionId_idx" ON "Transaction"("relatedTransactionId");
CREATE INDEX "LedgerEntry_accountId_effectiveAt_idx" ON "LedgerEntry"("accountId", "effectiveAt");

ALTER TABLE "Account" ADD CONSTRAINT "Account_fundingAccountId_fkey" FOREIGN KEY ("fundingAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_relatedTransactionId_fkey" FOREIGN KEY ("relatedTransactionId") REFERENCES "Transaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
