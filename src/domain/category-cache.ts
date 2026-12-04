import { prisma } from "../db/prisma.js";
import type { CategoryCache } from "../analysis/classify.js";

export function dbCategoryCache(userId: string): CategoryCache {
  return {
    async get(keys) {
      if (keys.length === 0) return new Map();
      const rows = await prisma.categoryCache.findMany({ where: { userId, nameKey: { in: keys } } });
      return new Map(rows.map((row) => [row.nameKey, row.category]));
    },
    async save(entries) {
      if (entries.size === 0) return;
      await prisma.categoryCache.createMany({
        data: [...entries].map(([nameKey, category]) => ({ userId, nameKey, category })),
        skipDuplicates: true,
      });
    },
  };
}
