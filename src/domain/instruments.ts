import { prisma } from "../db/prisma.js";
import { getAccountForUser } from "./accounts.js";

export async function listPaymentInstruments(userId: string, accountId?: string) {
  return prisma.paymentInstrument.findMany({
    where: {
      userId,
      isActive: true,
      ...(accountId ? { accountId } : {}),
    },
    orderBy: { label: "asc" },
  });
}

export async function createPaymentInstrument(input: {
  userId: string;
  accountId: string;
  label: string;
  lastFour?: string;
}) {
  const label = input.label.trim();
  if (!label) throw new Error("Укажите название карты или кошелька");

  const lastFour = input.lastFour?.trim();
  if (lastFour && !/^\d{4}$/.test(lastFour)) {
    throw new Error("Последние цифры карты — ровно 4 цифры");
  }

  const account = await getAccountForUser(input.userId, input.accountId);
  const postingAccountId = account.fundingAccountId ?? account.id;

  return prisma.paymentInstrument.create({
    data: {
      userId: input.userId,
      accountId: postingAccountId,
      label,
      lastFour: lastFour || null,
    },
  });
}
