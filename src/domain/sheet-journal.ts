import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { WrittenItem } from "../sheets/budget-service.js";
import type { CellChange } from "../sheets/plan.js";

/** The sheet is the budget. Postgres keeps only what the bot wrote, for undo and audit. */
export async function recordSheetWrites(params: {
  userId: string;
  spreadsheetId: string;
  sourceText: string;
  written: WrittenItem[];
}): Promise<string> {
  const batchId = randomUUID().replace(/-/g, "").slice(0, 20);
  await prisma.sheetWrite.createMany({
    data: params.written.map((entry) => ({
      batchId,
      userId: params.userId,
      spreadsheetId: params.spreadsheetId,
      tab: entry.tab,
      label: entry.label,
      block: entry.item.block,
      amountMinor: BigInt(Math.round(entry.item.amount * 100)),
      currency: entry.item.currency,
      effectiveDate: entry.item.date,
      sourceText: params.sourceText.slice(0, 2000),
      item: entry.item as unknown as Prisma.InputJsonValue,
      changes: entry.changes as unknown as Prisma.InputJsonValue,
    })),
  });
  return batchId;
}

export async function getSheetBatch(userId: string, batchId: string) {
  return prisma.sheetWrite.findMany({ where: { batchId, userId }, orderBy: { createdAt: "asc" } });
}

export async function markSheetBatchUndone(userId: string, batchId: string): Promise<void> {
  await prisma.sheetWrite.updateMany({
    where: { batchId, userId, undoneAt: null },
    data: { undoneAt: new Date() },
  });
}

export function changesOf(row: { changes: Prisma.JsonValue }): CellChange[] {
  return row.changes as unknown as CellChange[];
}

/** Batch id of the newest write that has not been undone. */
export async function lastActiveBatchId(userId: string): Promise<string | null> {
  const row = await prisma.sheetWrite.findFirst({
    where: { userId, undoneAt: null },
    orderBy: { createdAt: "desc" },
    select: { batchId: true },
  });
  return row?.batchId ?? null;
}
