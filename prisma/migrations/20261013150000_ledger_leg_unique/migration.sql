-- One posted leg per transaction and account. Stops a concurrent retry from inserting a second posting.
DELETE FROM "LedgerEntry" AS extra
USING "LedgerEntry" AS kept
WHERE extra."transactionId" = kept."transactionId"
  AND extra."accountId" = kept."accountId"
  AND extra."id" > kept."id";

CREATE UNIQUE INDEX "LedgerEntry_transactionId_accountId_key" ON "LedgerEntry"("transactionId", "accountId");
