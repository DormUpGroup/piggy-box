import { parseAmountToMinor } from "./money.js";

export type ParsedManualIntent =
  | {
      kind: "expense";
      amountMinor: bigint;
      currency: string;
      merchantText?: string;
      rawNote: string;
    }
  | {
      kind: "income";
      amountMinor: bigint;
      currency: string;
      merchantText?: string;
      rawNote: string;
    }
  | {
      kind: "refund";
      amountMinor: bigint;
      currency: string;
      merchantText?: string;
      rawNote: string;
    }
  | {
      kind: "transfer";
      amountMinor: bigint;
      currency: string;
      fromHint?: string;
      toHint?: string;
      rawNote: string;
    };

const CURRENCY_ALIASES: Record<string, string> = {
  eur: "EUR",
  euro: "EUR",
  euros: "EUR",
  евро: "EUR",
  "€": "EUR",
  usd: "USD",
  dollar: "USD",
  dollars: "USD",
  доллар: "USD",
  долларов: "USD",
  $: "USD",
  ils: "ILS",
  shekel: "ILS",
  шекел: "ILS",
  "₪": "ILS",
};

function resolveCurrency(token: string | undefined, fallback: string): string {
  if (!token) return fallback.toUpperCase();
  const key = token.toLowerCase();
  return CURRENCY_ALIASES[key] ?? (token.length === 3 ? token.toUpperCase() : fallback.toUpperCase());
}

/**
 * Deterministic NL parser for common Russian/English manual phrases.
 * Returns null when the phrase is not understood (bot should ask).
 */
export function parseManualPhrase(
  text: string,
  defaultCurrency: string,
): ParsedManualIntent | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();

  // Transfer: перевёл/перевел 200 евро с Revolut на Crédit Agricole
  const transferMatch = lower.match(
    /(?:перев[её]л|перевела|transfer(?:red)?)\s+(\d+(?:[.,]\d+)?)\s*([€$₪]|[a-zа-я]+)?(?:\s+(?:с|from)\s+(.+?))?(?:\s+(?:на|to)\s+(.+))?$/i,
  );
  if (transferMatch || /перев[её]л|transfer/i.test(lower)) {
    const amountMatch = trimmed.match(/(\d+(?:[.,]\d+)?)\s*([€$₪]|[A-Za-zА-Яа-я]+)?/);
    if (!amountMatch) return null;
    const currency = resolveCurrency(amountMatch[2], defaultCurrency);
    const amountMinor = parseAmountToMinor(amountMatch[1]!, currency);

    const fromMatch = trimmed.match(/(?:с|from)\s+(.+?)(?:\s+(?:на|to)\s+|$)/i);
    const toMatch = trimmed.match(/(?:на|to)\s+(.+)$/i);

    return {
      kind: "transfer",
      amountMinor,
      currency,
      fromHint: fromMatch?.[1]?.trim(),
      toHint: toMatch?.[1]?.trim(),
      rawNote: trimmed,
    };
  }

  if (/(?:вернули|возврат|refund)/i.test(lower)) {
    const amountMatch = trimmed.match(/(\d+(?:[.,]\d+)?)\s*([€$₪]|[A-Za-zА-Яа-я]+)?/);
    if (!amountMatch) return null;
    const currency = resolveCurrency(amountMatch[2], defaultCurrency);
    const amountMinor = parseAmountToMinor(amountMatch[1]!, currency);
    const merchant = extractMerchant(trimmed, amountMatch[0]!);
    return {
      kind: "refund",
      amountMinor,
      currency,
      merchantText: merchant,
      rawNote: trimmed,
    };
  }

  // Income: получил / income
  if (/(?:получил|получила|income|received)/i.test(lower)) {
    const amountMatch = trimmed.match(/(\d+(?:[.,]\d+)?)\s*([€$₪]|[A-Za-zА-Яа-я]+)?/);
    if (!amountMatch) return null;
    const currency = resolveCurrency(amountMatch[2], defaultCurrency);
    const amountMinor = parseAmountToMinor(amountMatch[1]!, currency);
    const merchant = extractMerchant(trimmed, amountMatch[0]!);
    return {
      kind: "income",
      amountMinor,
      currency,
      merchantText: merchant,
      rawNote: trimmed,
    };
  }

  // Expense: потратил / заплатил / spent / paid
  if (/(?:потратил|потратила|заплатил|заплатила|spent|paid|купил|купила)/i.test(lower)) {
    const amountMatch = trimmed.match(/(\d+(?:[.,]\d+)?)\s*([€$₪]|[A-Za-zА-Яа-я]+)?/);
    if (!amountMatch) return null;
    const currency = resolveCurrency(amountMatch[2], defaultCurrency);
    const amountMinor = parseAmountToMinor(amountMatch[1]!, currency);
    const merchant = extractMerchant(trimmed, amountMatch[0]!);
    return {
      kind: "expense",
      amountMinor,
      currency,
      merchantText: merchant,
      rawNote: trimmed,
    };
  }

  // Shorthand: "-12.50 обед" or "12.50 евро кофе"
  const shortExpense = trimmed.match(/^[-−]?\s*(\d+(?:[.,]\d+)?)\s*([€$₪]|[A-Za-zА-Яа-я]+)?\s*(.*)$/);
  if (shortExpense && (trimmed.startsWith("-") || trimmed.startsWith("−") || shortExpense[3])) {
    const currency = resolveCurrency(shortExpense[2], defaultCurrency);
    const amountMinor = parseAmountToMinor(shortExpense[1]!, currency);
    const merchant = shortExpense[3]?.trim() || undefined;
    return {
      kind: "expense",
      amountMinor,
      currency,
      merchantText: merchant,
      rawNote: trimmed,
    };
  }

  return null;
}

function extractMerchant(full: string, amountToken: string): string | undefined {
  let rest = full;
  rest = rest.replace(
    /^(потратил[а]?|заплатил[а]?|получил[а]?|вернули|возврат|купил[а]?|spent|paid|received|refund)\s+/i,
    "",
  );
  rest = rest.replace(amountToken, " ");
  rest = rest.replace(/\b(евро|euro|euros|eur|usd|долларов?|наличными|наличные|cash)\b/gi, " ");
  rest = rest.replace(/^(на|за|for|on)\s+/i, "");
  rest = rest.replace(/\s+/g, " ").trim();
  return rest || undefined;
}
