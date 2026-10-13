import type { Prisma } from "@prisma/client";
import { nextAccuracyAfterPost } from "../finance/balance.js";

export type DbClient = Prisma.TransactionClient;

export async function refreshAccuracy(
  tx: DbClient,
  accountId: string,
  effectiveAt: Date,
): Promise<void> {
  const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
  const snapshot = await tx.balanceSnapshot.findFirst({
    where: { accountId },
    orderBy: { asOf: "desc" },
  });
  const next = nextAccuracyAfterPost(
    account.accuracyStatus,
    snapshot?.asOf ?? null,
    effectiveAt,
  );
  if (next !== account.accuracyStatus) {
    await tx.account.update({
      where: { id: accountId },
      data: { accuracyStatus: next },
    });
  }
}
