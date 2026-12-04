import { escapeHtml } from "./html.js";

/** Shared look for the money screens: divider, money format, <pre> tables, bars. */
export const DIVIDER = "━━━━━━━━━━━━━━";

export function money(amount: number, currency = "EUR"): string {
  const symbol = currency === "EUR" ? "€" : `${currency} `;
  const body = Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount < 0 ? "-" : ""}${symbol}${body}`;
}

/** Monospace block. The text is escaped here, so callers pass plain lines. */
export function pre(lines: string[]): string {
  return `<pre>${escapeHtml(lines.join("\n"))}</pre>`;
}

/** Text bar of `cells` characters for a 0..1 share. */
export function bar(share: number, cells = 8): string {
  const filled = Math.max(0, Math.min(cells, Math.round(share * cells)));
  return "█".repeat(filled) + "░".repeat(cells - filled);
}

export function clip(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}

export function percentText(share: number): string {
  return `${Math.round(share * 100)}%`;
}
