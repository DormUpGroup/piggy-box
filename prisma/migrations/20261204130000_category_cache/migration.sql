-- Spending label -> category cache for the spending analysis.
CREATE TABLE "CategoryCache" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CategoryCache_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CategoryCache_userId_nameKey_key" ON "CategoryCache"("userId", "nameKey");

ALTER TABLE "CategoryCache" ADD CONSTRAINT "CategoryCache_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
