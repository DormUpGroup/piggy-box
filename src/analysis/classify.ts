import { callDeepSeekJson, type DeepSeekConfig } from "../ai/deepseek.js";

export const CATEGORIES = [
  "Еда и кафе",
  "Продукты",
  "Транспорт",
  "Жильё и коммуналка",
  "Здоровье",
  "Покупки",
  "Развлечения",
  "Подписки и связь",
  "Путешествия",
  "Учёба",
  "Спорт",
  "Другое",
] as const;

export const BILLS_CATEGORY = "Счета и подписки (фикс.)";
export const FALLBACK_CATEGORY = "Другое";

/** Cache key for a spending label: no date prefix, lower case, single spaces. */
export function nameKey(name: string): string {
  return name
    .replace(/^\s*\d{1,2}\.\d{1,2}\.?\s+/, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export interface CategoryCache {
  get(keys: string[]): Promise<Map<string, string>>;
  save(entries: Map<string, string>): Promise<void>;
}

export type Classifier = (keys: string[]) => Promise<(string | null)[]>;

function normalizeCategory(value: unknown): string {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value.trim()) ? value.trim() : FALLBACK_CATEGORY;
}

export function deepSeekClassifier(config: DeepSeekConfig, fetchImpl: typeof fetch = fetch): Classifier {
  const system = `You sort short personal spending labels into categories. Labels are Russian, English or Italian, often shop or place names, dishes, or words mis-heard from a voice note.
Categories (use exactly one of these strings): ${CATEGORIES.join("; ")}.
Rules: cafes, restaurants, bars, pizza, coffee, delivery -> "Еда и кафе". Supermarkets and groceries -> "Продукты". Unknown or unclear -> "Другое". Never invent a category.
Return JSON {"categories":[...]} with exactly one category per input label, in the same order.`;
  return async (keys) => {
    const raw = (await callDeepSeekJson(system, JSON.stringify(keys), config, fetchImpl, 600)) as { categories?: unknown };
    const list = Array.isArray(raw.categories) ? raw.categories : [];
    if (list.length !== keys.length) return keys.map(() => null);
    return list.map((value) => normalizeCategory(value));
  };
}

/**
 * Category for every label. Cached labels cost nothing. If the model fails or answers with the wrong
 * length the label shows as "Другое" for this report and is not cached, so it is retried next time.
 */
export async function categorize(
  names: string[],
  cache: CategoryCache,
  classify: Classifier,
): Promise<Map<string, string>> {
  const keys = [...new Set(names.map(nameKey).filter(Boolean))];
  const result = await cache.get(keys);
  const missing = keys.filter((key) => !result.has(key));
  if (missing.length > 0) {
    let answers: (string | null)[];
    try {
      answers = await classify(missing);
    } catch (error) {
      console.error("Category classification failed:", error);
      answers = missing.map(() => null);
    }
    const fresh = new Map<string, string>();
    missing.forEach((key, index) => {
      const category = answers[index];
      if (category) {
        result.set(key, category);
        fresh.set(key, category);
      } else {
        result.set(key, FALLBACK_CATEGORY);
      }
    });
    if (fresh.size > 0) await cache.save(fresh);
  }
  return result;
}
