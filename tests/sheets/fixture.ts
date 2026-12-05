import type { Grid } from "../../src/sheets/layout.js";

/**
 * A grid shaped like the Dec 2026 tab of the template (zero-based).
 * Income block at C..E, Expense at K..N, Bill at P..V (checkbox in P), Savings and Debt further right.
 */
export function buildMonthGrid(options: { expenseDateColumn?: boolean } = {}): { values: Grid; formulas: Grid } {
  const rows = 60;
  const width = 40;
  const values: Grid = Array.from({ length: rows }, () => Array<null>(width).fill(null));
  const set = (r: number, c: number, v: string | number | boolean) => {
    values[r]![c] = v;
  };

  // KPI tiles at the top share the block labels but have no PLANNED / ACTUAL row.
  set(3, 10, "INCOME");
  set(3, 17, "EXPENSES");
  set(3, 24, "BILLS");
  set(4, 10, 0);
  set(3, 33, "UNICREDIT");
  set(4, 33, 1500);
  set(3, 35, "CREDIT AGR");
  set(4, 35, 1240.55);
  set(3, 37, "REVOLUT");
  set(4, 37, 1080);
  set(3, 39, "TOTAL");
  set(4, 39, 3820.55);

  // Income: columns 2..4
  set(21, 2, "INCOME");
  set(22, 2, "PLANNED");
  set(22, 3, "ACTUAL");
  set(23, 1, "Scholarship");
  set(23, 2, 2000);

  // Expense: columns 10..13
  set(21, 10, "EXPENSE");
  set(22, 11, "PLANNED");
  set(22, 12, "ACTUAL");
  set(22, 13, "PROGRESS");
  if (options.expenseDateColumn) set(22, 14, "DATE");

  // Bill: checkbox col 15, name 16, planned 17, actual 18
  set(21, 15, "BILL");
  set(22, 17, "PLANNED");
  set(22, 18, "ACTUAL");
  set(22, 19, "PROGRESS");
  set(23, 15, false);
  set(23, 16, "Rent");
  set(23, 17, 650);
  set(23, 18, 650);
  set(24, 15, false);
  set(24, 16, "Internet");
  set(24, 17, 9.9);
  set(25, 15, false);
  set(25, 16, "Utilities");
  set(25, 17, 100);
  for (let r = 26; r < 40; r += 1) set(r, 15, false);

  // Savings: name col 25, planned 26, actual 27
  set(21, 25, "SAVINGS");
  set(22, 26, "PLANNED");
  set(22, 27, "ACTUAL");
  set(23, 26, 200);
  set(23, 27, 200);
  set(36, 25, "TOTAL");

  // Debt below savings
  set(39, 25, "DEBT");
  set(40, 26, "PLANNED");
  set(40, 27, "ACTUAL");

  const formulas = values.map((row) => [...row]);
  return { values, formulas };
}
