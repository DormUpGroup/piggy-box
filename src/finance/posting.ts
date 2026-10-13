import type { TransactionType } from "@prisma/client";
import { absMinor } from "./money.js";

/** A linked card is not a second asset. An unlinked card keeps its own balance. */
export function countsAsAssetAccount(fundingAccountId: string | null | undefined): boolean {
  return !fundingAccountId;
}

/**
 * Manual payments without an external id are always distinct.
 * The same source + external id is one financial posting.
 */
export function externalIdempotencyKey(externalId: string | null | undefined): string | null {
  const value = externalId?.trim();
  return value ? value : null;
}

export function ledgerActionForExisting(existingLedgerCount: number): "create" | "skip" {
  return existingLedgerCount > 0 ? "skip" : "create";
}

export function signedLedgerAmount(type: TransactionType, amountMinor: bigint): bigint {
  const absolute = absMinor(amountMinor);
  switch (type) {
    case "EXPENSE":
      return -absolute;
    case "INCOME":
    case "REFUND":
      return absolute;
    case "ADJUSTMENT":
      return amountMinor;
    case "TRANSFER":
      throw new Error("Перевод задаёт знак отдельно для каждого счёта");
    default:
      throw new Error(`Неизвестный тип операции: ${type}`);
  }
}

export function normalizeMerchantName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}
