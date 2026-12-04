-- Journal of bot writes to the Google Sheet budget (undo + audit).
CREATE TABLE "SheetWrite" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spreadsheetId" TEXT NOT NULL,
    "tab" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "effectiveDate" TEXT NOT NULL,
    "sourceText" TEXT NOT NULL,
    "item" JSONB NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "SheetWrite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SheetWrite_userId_createdAt_idx" ON "SheetWrite"("userId", "createdAt");

CREATE INDEX "SheetWrite_batchId_idx" ON "SheetWrite"("batchId");

ALTER TABLE "SheetWrite" ADD CONSTRAINT "SheetWrite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
