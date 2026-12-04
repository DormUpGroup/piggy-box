import { rangeA1 } from "./a1.js";
import type { CellValue, Grid } from "./layout.js";
import type { GoogleTokenProvider } from "./google-auth.js";

export type CellWrite = { a1: string; value: string | number | boolean };

/** Merged range, zero-based, end exclusive (as the Sheets API returns it). */
export type MergeRange = { startRow: number; endRow: number; startCol: number; endCol: number };

export interface SheetsClient {
  listTabs(): Promise<string[]>;
  /** Reads one range twice: as values and as formulas. */
  readTab(tab: string, range: string): Promise<{ values: Grid; formulas: Grid }>;
  readCells(tab: string, cells: string[]): Promise<CellValue[]>;
  writeCells(tab: string, writes: CellWrite[]): Promise<void>;
  /** Merged ranges of a tab. The template merges each amount header over a narrow "€" cell and a number cell. */
  readMerges(tab: string): Promise<MergeRange[]>;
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

  async listTabs(): Promise<string[]> {
    const body = await this.request<{ sheets?: { properties?: { title?: string } }[] }>(
      "?fields=sheets.properties.title",
    );
    return (body.sheets ?? []).map((sheet) => sheet.properties?.title ?? "").filter(Boolean);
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

  async readMerges(tab: string): Promise<MergeRange[]> {
    const body = await this.request<{
      sheets?: {
        properties?: { title?: string };
        merges?: { startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }[];
      }[];
    }>("?fields=sheets(properties.title,merges)");
    const sheet = (body.sheets ?? []).find((candidate) => candidate.properties?.title === tab);
    return (sheet?.merges ?? []).map((merge) => ({
      startRow: merge.startRowIndex ?? 0,
      endRow: merge.endRowIndex ?? 0,
      startCol: merge.startColumnIndex ?? 0,
      endCol: merge.endColumnIndex ?? 0,
    }));
  }
}
