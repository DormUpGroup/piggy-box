import type { PreparedItem } from "../sheets/budget-service.js";

export const MAX_NAME_LENGTH = 60;

/** Returns a copy of the items with one name replaced. Null when the index or name is unusable. */
export function renameItem(items: PreparedItem[], index: number, rawName: string): PreparedItem[] | null {
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  const target = items[index];
  if (!target || !name) return null;
  return items.map((prepared, i) => (i === index ? { ...prepared, item: { ...prepared.item, name } } : prepared));
}
