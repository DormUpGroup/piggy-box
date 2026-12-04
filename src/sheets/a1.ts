/** Zero-based column index to A1 letters: 0 -> A, 26 -> AA. */
export function columnLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new Error(`Invalid column index: ${index}`);
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Zero-based row/column to an A1 cell reference such as "E24". */
export function cellA1(row: number, col: number): string {
  return `${columnLetter(col)}${row + 1}`;
}

/** Quotes a tab name for use in an A1 range: Dec 2026 -> 'Dec 2026'. */
export function quoteTab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

export function rangeA1(tab: string, a1: string): string {
  return `${quoteTab(tab)}!${a1}`;
}
