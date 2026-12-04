import { rangeA1 } from "./a1.js";
import type { CellValue, Grid } from "./layout.js";
import type { GoogleTokenProvider } from "./google-auth.js";

export type CellWrite = { a1: string; value: string | number | boolean };

/** Zero-based cell position. */
export type CellPos = { row: number; col: number };

/**
 * Euro accounting format, the one the template's Bills rows show: "€" pinned left, number right.
 * Set explicitly on cells the bot writes, so an amount never ends up as a bare "16".
 */
export const EURO_ACCOUNTING_FORMAT = '_([$€]* #,##0.00_);_([$€]* (#,##0.00);_([$€]* "-"??_);_(@_)';

export interface SheetsClient {
  listTabs(): Promise<string[]>;
  /** Reads one range twice: as values and as formulas. */
  readTab(tab: string, range: string): Promise<{ values: Grid; formulas: Grid }>;
  readCells(tab: string, cells: string[]): Promise<CellValue[]>;
  writeCells(tab: string, writes: CellWrite[]): Promise<void>;
  /** Sets only the number format of the cells. Values and other formatting stay. */
  formatAmountCells(tab: string, cells: CellPos[]): Promise<void>;
}

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";

export class GoogleSheetsClient implements SheetsClient {
  constructor(
    private readonly spreadsheetId: string,
    private readonly tokens: Pick<GoogleTokenProvider, "getToken">,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.tokens.getToken();
    const response = await this.fetchImpl(`${BASE}/${encodeURIComponent(this.spreadsheetId)}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const text = await response.text();
      if (response.status === 403 || response.status === 404) {
        throw new Error(
          `Google Sheets ${response.status}: нет доступа к таблице. Расшарь её на email service account (Editor). ${text}`,
        );
      }
      throw new Error(`Google Sheets ${response.status}: ${text}`);
    }
    return (await response.json()) as T;
  }

  private sheetIds = new Map<string, number>();

  private async loadTabs(): Promise<string[]> {
    const body = await this.request<{ sheets?: { properties?: { title?: string; sheetId?: number } }[] }>(
      "?fields=sheets.properties(title,sheetId)",
    );
    this.sheetIds.clear();
    const titles: string[] = [];
    for (const sheet of body.sheets ?? []) {
      const title = sheet.properties?.title;
      if (!title) continue;
      titles.push(title);
      if (typeof sheet.properties?.sheetId === "number") this.sheetIds.set(title, sheet.properties.sheetId);
    }
    return titles;
  }

  async listTabs(): Promise<string[]> {
    return this.loadTabs();
  }

  private async batchGet(ranges: string[], render: "UNFORMATTED_VALUE" | "FORMULA"): Promise<Grid[]> {
    const params = new URLSearchParams({ valueRenderOption: render, majorDimension: "ROWS" });
    for (const range of ranges) params.append("ranges", range);
    const body = await this.request<{ valueRanges?: { values?: CellValue[][] }[] }>(
      `/values:batchGet?${params.toString()}`,
    );
    return (body.valueRanges ?? []).map((range) => range.values ?? []);
  }

  async readTab(tab: string, range: string): Promise<{ values: Grid; formulas: Grid }> {
    const full = rangeA1(tab, range);
    const [values, formulas] = await Promise.all([
      this.batchGet([full], "UNFORMATTED_VALUE"),
      this.batchGet([full], "FORMULA"),
    ]);
    return { values: values[0] ?? [], formulas: formulas[0] ?? [] };
  }

  async readCells(tab: string, cells: string[]): Promise<CellValue[]> {
    if (cells.length === 0) return [];
    const grids = await this.batchGet(cells.map((cell) => rangeA1(tab, cell)), "FORMULA");
    return cells.map((_, index) => grids[index]?.[0]?.[0] ?? null);
  }

  async writeCells(tab: string, writes: CellWrite[]): Promise<void> {
    if (writes.length === 0) return;
    await this.request("/values:batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: writes.map((write) => ({ range: rangeA1(tab, write.a1), values: [[write.value]] })),
      }),
    });
  }

  async formatAmountCells(tab: string, cells: CellPos[]): Promise<void> {
    if (cells.length === 0) return;
    let sheetId = this.sheetIds.get(tab);
    if (sheetId === undefined) {
      await this.loadTabs();
      sheetId = this.sheetIds.get(tab);
    }
    if (sheetId === undefined) throw new Error(`Не нашёл вкладку «${tab}» для формата ячеек`);
    await this.request(":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: cells.map((cell) => ({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: cell.row,
              endRowIndex: cell.row + 1,
              startColumnIndex: cell.col,
              endColumnIndex: cell.col + 1,
            },
            cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: EURO_ACCOUNTING_FORMAT } } },
            fields: "userEnteredFormat.numberFormat",
          },
        })),
      }),
    });
  }
}
