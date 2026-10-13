const CURRENCY_DECIMALS: Record<string, number> = {
  EUR: 2,
  USD: 2,
  ILS: 2,
  GBP: 2,
  CHF: 2,
  JPY: 0,
  RUB: 2,
};

export function getCurrencyDecimals(currency: string): number {
  const code = currency.toUpperCase();
  return CURRENCY_DECIMALS[code] ?? 2;
}

export function parseAmountToMinor(input: string | number, currency: string): bigint {
  const decimals = getCurrencyDecimals(currency);
  const raw = String(input).trim().replace(/\s+/g, "").replace(",", ".");

  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error("Не понял сумму. Пример: 12.50");
  }

  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fractionPart = ""] = unsigned.split(".");

  if (fractionPart.length > decimals) {
    throw new Error(`Слишком много знаков после запятой для ${currency.toUpperCase()}`);
  }

  const paddedFraction = fractionPart.padEnd(decimals, "0");
  const minorString = `${wholePart}${paddedFraction}` || "0";
  const minor = BigInt(minorString);
  return negative ? -minor : minor;
}

export function formatMinor(
  amountMinor: bigint,
  currency: string,
  options?: { signed?: boolean; html?: boolean },
): string {
  const decimals = getCurrencyDecimals(currency);
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = abs % divisor;

  let numberPart: string;
  if (decimals === 0) {
    numberPart = whole.toString();
  } else {
    numberPart = `${whole.toString()}.${fraction.toString().padStart(decimals, "0")}`;
  }

  // Group thousands with thin spaces for readability
  const [intPart, fracPart] = numberPart.split(".");
  const grouped = intPart!.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const formattedNumber = fracPart !== undefined ? `${grouped}.${fracPart}` : grouped;

  const symbol = currencySymbol(currency);
  let value = `${symbol}${formattedNumber}`;

  if (options?.signed) {
    value = `${negative ? "−" : "+"}${value}`;
  } else if (negative) {
    value = `−${value}`;
  }

  if (options?.html) {
    return `<b>${value}</b>`;
  }

  return value;
}

export function currencySymbol(currency: string): string {
  switch (currency.toUpperCase()) {
    case "EUR":
      return "€";
    case "USD":
      return "$";
    case "ILS":
      return "₪";
    case "GBP":
      return "£";
    case "CHF":
      return "CHF ";
    case "JPY":
      return "¥";
    case "RUB":
      return "₽";
    default:
      return `${currency.toUpperCase()} `;
  }
}

export function assertSameCurrency(a: string, b: string): void {
  if (a.toUpperCase() !== b.toUpperCase()) {
    throw new Error(`Валюты не совпадают: ${a.toUpperCase()} и ${b.toUpperCase()}`);
  }
}

export function absMinor(amount: bigint): bigint {
  return amount < 0n ? -amount : amount;
}
