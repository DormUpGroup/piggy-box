# Deploy on Railway

One container: `Dockerfile` builds the app (`prisma generate`, `tsc`) and starts it with `prisma migrate deploy && node dist/index.js`. Telegram long polling needs **exactly one instance**.

## Settings in the Railway service (Settings → Deploy)

Railway's config-as-code file is marked deprecated in its docs, so these are set in the UI, not in a `railway.json`:

- **Builder:** Dockerfile (Railway picks it up on its own).
- **Healthcheck path:** `/health` (the app answers on `PORT`, which Railway sets itself).
- **Restart policy:** On failure (the default), 10 retries.
- **Replicas:** 1. Do not scale up: two pollers fight over `getUpdates` and Telegram answers 409.
- **Region:** Europe, close to the Neon database.
- No public domain is needed. The ingestion API (`/v1/ingest/events`) is only reachable if you add one.

On a redeploy the old container may still poll for a few seconds. The bot waits and retries on a Telegram 409 (12 tries, 5 s apart) and releases polling on SIGTERM.

## Variables (Settings → Variables)

Required:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon **pooled** connection string |
| `DIRECT_URL` | Neon **direct** (non-pooled) string, used by `prisma migrate deploy` |
| `TELEGRAM_BOT_TOKEN` | from @BotFather |
| `ALLOWED_TELEGRAM_USER_IDS` | your Telegram id |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | id from the sheet URL |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | the key JSON as **base64 on one line** (no file on disk) |
| `DEEPSEEK_API_KEY` | DeepSeek key |

Optional: `GROQ_API_KEY` (voice), `TRANSCRIBE_LANGUAGE`, `TRANSCRIBE_HINTS`, `TRANSCRIBE_MODEL`, `SHEET_ACCOUNTS`, `SHEET_DEFAULT_ACCOUNT`, `DEFAULT_CURRENCY`, `DEFAULT_TIMEZONE`, `DB_KEEPALIVE_MINUTES`. Do not set `PORT`.

Base64 of the key: Linux/macOS `base64 -w0 key.json`, Windows PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("key.json"))`.

## Checks after a deploy

- Logs show `Connected to database`, `HTTP health listening on :…` and `Bot @… is running`.
- `/start` in Telegram answers.
- The local bot on the laptop is stopped. Two pollers with one token produce 409 on both.
- Logs have no repeated `Telegram 409` lines after the first minute.

## Cost (check the pricing page, it changes)

Railway Hobby is $5 a month and includes $5 of usage. A small Node process uses roughly 0.15–0.3 GB of RAM and almost no CPU, which is on the order of $2–4 of usage a month, so the bill is about $5. Neon's free plan is enough here. Leave `DB_KEEPALIVE_MINUTES` at 0 on a permanent host: a ping every few minutes keeps the Neon compute awake around the clock and eats the free compute hours. The query retry already covers the first request after Neon wakes up.

## CI

`.github/workflows/ci.yml` runs `typecheck` and the tests (integration tests are skipped without `TEST_DATABASE_URL`) and builds the Docker image on every pull request.
