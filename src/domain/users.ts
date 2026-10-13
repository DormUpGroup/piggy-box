import type { User } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { getEnv } from "../config/env.js";

export async function ensureUser(
  telegramId: bigint,
  displayName?: string,
): Promise<User> {
  const env = getEnv();
  const existing = await prisma.user.findUnique({
    where: { telegramId },
  });

  if (existing) {
    if (displayName && existing.displayName !== displayName) {
      return prisma.user.update({
        where: { id: existing.id },
        data: { displayName },
      });
    }
    return existing;
  }

  return prisma.user.create({
    data: {
      telegramId,
      displayName,
      timezone: env.DEFAULT_TIMEZONE,
      locale: "ru",
      settings: {
        create: {
          defaultCurrency: env.DEFAULT_CURRENCY,
        },
      },
    },
  });
}

export async function getUserTimezone(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });
  return user.timezone;
}

export async function getUserSettings(userId: string) {
  return prisma.userSettings.findUniqueOrThrow({
    where: { userId },
  });
}
