import { config as loadDotenv } from "dotenv";
import { z } from "zod";

loadDotenv();

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().min(1).optional(),
  TELEGRAM_BOT_TOKEN: z.string().min(1, "TELEGRAM_BOT_TOKEN is required"),
  ALLOWED_TELEGRAM_USER_IDS: z.string().min(1, "ALLOWED_TELEGRAM_USER_IDS is required"),
  DEFAULT_CURRENCY: z.string().default("EUR"),
  DEFAULT_TIMEZONE: z.string().default("Europe/Rome"),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  INGESTION_TOKEN: z.string().min(16).optional(),
  DB_KEEPALIVE_MINUTES: z.coerce.number().min(0).max(60).default(0),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().min(1).optional(),
  GOOGLE_SERVICE_ACCOUNT_KEY: z.string().min(1).optional(),
  SHEET_ACCOUNTS: z.string().default("Unicredit,Credit Agr,Revolut"),
  SHEET_DEFAULT_ACCOUNT: z.string().default("Unicredit"),
  DEEPSEEK_API_KEY: z.string().min(1).optional(),
  DEEPSEEK_BASE_URL: z.string().url().default("https://api.deepseek.com"),
  DEEPSEEK_MODEL: z.string().min(1).default("deepseek-chat"),
  GROQ_API_KEY: z.string().min(1).optional(),
  TRANSCRIBE_BASE_URL: z.string().url().default("https://api.groq.com/openai/v1"),
  TRANSCRIBE_MODEL: z.string().min(1).default("whisper-large-v3-turbo"),
  TRANSCRIBE_LANGUAGE: z.string().default("ru"),
  TRANSCRIBE_HINTS: z.string().default(""),
});

export type SheetsEnv = {
  spreadsheetId: string;
  serviceAccountKey: string;
  accounts: string[];
  defaultAccount: string;
  deepseek: { apiKey: string; baseUrl: string; model: string };
  transcribe?: { apiKey: string; baseUrl: string; model: string; language: string; hints: string[] };
};

export type Env = {
  DATABASE_URL: string;
  DIRECT_URL?: string;
  TELEGRAM_BOT_TOKEN: string;
  ALLOWED_TELEGRAM_USER_IDS: bigint[];
  DEFAULT_CURRENCY: string;
  DEFAULT_TIMEZONE: string;
  PORT: number;
  NODE_ENV: "development" | "test" | "production";
  INGESTION_TOKEN?: string;
  /** Minutes between SELECT 1 pings. 0 = off, so Neon can scale to zero. */
  DB_KEEPALIVE_MINUTES: number;
  /** Present when the Google Sheet budget is configured. */
  SHEETS?: SheetsEnv;
};

function parseAllowedIds(raw: string): bigint[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      try {
        return BigInt(part);
      } catch {
        throw new Error(`Invalid Telegram user id: ${part}`);
      }
    });
}

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${details}`);
  }

  const allowed = parseAllowedIds(parsed.data.ALLOWED_TELEGRAM_USER_IDS);
  if (allowed.length === 0) {
    throw new Error("ALLOWED_TELEGRAM_USER_IDS must contain at least one id");
  }

  const data = parsed.data;
  const sheetVars = [data.GOOGLE_SHEETS_SPREADSHEET_ID, data.GOOGLE_SERVICE_ACCOUNT_KEY, data.DEEPSEEK_API_KEY];
  const sheetVarCount = sheetVars.filter(Boolean).length;
  if (sheetVarCount > 0 && sheetVarCount < sheetVars.length) {
    throw new Error(
      "Invalid environment: GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_KEY and DEEPSEEK_API_KEY must be set together",
    );
  }
  const sheets: SheetsEnv | undefined =
    data.GOOGLE_SHEETS_SPREADSHEET_ID && data.GOOGLE_SERVICE_ACCOUNT_KEY && data.DEEPSEEK_API_KEY
      ? {
          spreadsheetId: data.GOOGLE_SHEETS_SPREADSHEET_ID,
          serviceAccountKey: data.GOOGLE_SERVICE_ACCOUNT_KEY,
          defaultAccount: data.SHEET_DEFAULT_ACCOUNT.trim(),
          accounts: data.SHEET_ACCOUNTS.split(",").map((name) => name.trim()).filter(Boolean),
          deepseek: { apiKey: data.DEEPSEEK_API_KEY, baseUrl: data.DEEPSEEK_BASE_URL, model: data.DEEPSEEK_MODEL },
          ...(data.GROQ_API_KEY
            ? { transcribe: { apiKey: data.GROQ_API_KEY, baseUrl: data.TRANSCRIBE_BASE_URL, model: data.TRANSCRIBE_MODEL, language: data.TRANSCRIBE_LANGUAGE.trim(), hints: data.TRANSCRIBE_HINTS.split(",").map((word) => word.trim()).filter(Boolean) } }
            : {}),
        }
      : undefined;

  cached = {
    DATABASE_URL: parsed.data.DATABASE_URL,
    DIRECT_URL: parsed.data.DIRECT_URL,
    TELEGRAM_BOT_TOKEN: parsed.data.TELEGRAM_BOT_TOKEN,
    ALLOWED_TELEGRAM_USER_IDS: allowed,
    DEFAULT_CURRENCY: parsed.data.DEFAULT_CURRENCY.toUpperCase(),
    DEFAULT_TIMEZONE: parsed.data.DEFAULT_TIMEZONE,
    PORT: parsed.data.PORT,
    NODE_ENV: parsed.data.NODE_ENV,
    DB_KEEPALIVE_MINUTES: parsed.data.DB_KEEPALIVE_MINUTES,
    ...(parsed.data.INGESTION_TOKEN ? { INGESTION_TOKEN: parsed.data.INGESTION_TOKEN } : {}),
    ...(sheets ? { SHEETS: sheets } : {}),
  };

  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}
