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
});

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

  cached = {
    DATABASE_URL: parsed.data.DATABASE_URL,
    DIRECT_URL: parsed.data.DIRECT_URL,
    TELEGRAM_BOT_TOKEN: parsed.data.TELEGRAM_BOT_TOKEN,
    ALLOWED_TELEGRAM_USER_IDS: allowed,
    DEFAULT_CURRENCY: parsed.data.DEFAULT_CURRENCY.toUpperCase(),
    DEFAULT_TIMEZONE: parsed.data.DEFAULT_TIMEZONE,
    PORT: parsed.data.PORT,
    NODE_ENV: parsed.data.NODE_ENV,
    ...(parsed.data.INGESTION_TOKEN ? { INGESTION_TOKEN: parsed.data.INGESTION_TOKEN } : {}),
  };

  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}
