# 🐷 Piggy Box

**A personal finance assistant that lives in Telegram.** Type or say what you spent, and Piggy Box parses it with an LLM, shows you a preview, and writes it into your Google Sheets budget only after you confirm. It also reports card balances, plan vs actual per month and a spending analysis on demand.

Built for one person (an allowlist of Telegram IDs), deployed as a single container.

[![CI](https://github.com/DormUpGroup/piggy-box/actions/workflows/ci.yml/badge.svg)](https://github.com/DormUpGroup/piggy-box/actions/workflows/ci.yml)
![Node 20+](https://img.shields.io/badge/node-%3E%3D20-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6)

---

## Features

- **Natural language and voice input.** "coffee 3.50 and croissant 2 yesterday" or a voice note in Russian, English, Hebrew or Italian. Voice is transcribed with Groq Whisper.
- **LLM parsing with guard rails.** DeepSeek turns the message into strict JSON (block, name, amount, currency, date, account), validated with Zod. Nothing is written without your tap on **✅ Записать**.
- **Writes into your existing spreadsheet.** Finds the Income / Expense / Bill / Savings / Debt blocks by their headers, respects merged cells, picks the month tab by date and updates the card balance tiles.
- **One-tap undo.** Every write is journaled in Postgres, so **↩️ Откатить** restores the exact previous cell values (and refuses if you edited them by hand since).
- **Balances, monthly summary and analysis.** Card balances from the sheet header, plan vs actual per block, spending by category, top expenses, daily average, month-end forecast and a comparison with last month.
- **Ledger mode (without Sheets).** A double-entry style ledger in Postgres with accounts, transfers, refunds, reconciliation and period reports.
- **Private by design.** Works only for allowlisted Telegram IDs and only in a private chat.

## How it looks

The bot speaks Russian. A typical exchange:

```text
You:  вчера такси 12 евро                      ("taxi 12 euro yesterday")

Bot:  Проверь перед записью                     ("check before saving")
      1. Расход · Такси — €12.00
         📅 04.12.2026 · вкладка Dec 2026 · счёт Unicredit
         💳 Unicredit −€12.00 · €1,500.00 → €1,488.00
      [✅ Записать] [✖️ Отмена] [✏️ Изменить название]

You:  ✅ Записать

Bot:  ✅ Записано в таблицу
      Расход · Такси — €12.00
         Dec 2026 · «04.12 Такси» · K31, M31
      [↩️ Откатить]
```

More things you can send:

| Message | Result |
|---|---|
| `5 евро паскуччи` | Expense "Pascucci", €5, today |
| `3 декабря кофе 3.50 и круассан 2` | Two expenses dated 3 December |
| `оплатил интернет 9.90` | Bill "Internet", actual €9.90 |
| `пришла стипендия 800` | Income "Scholarship", €800 |
| `отложил 100 на отпуск` | Savings "Vacation", €100 |
| `запланируй аренду 650` | Bill "Rent", planned €650 |
| `анализ за ноябрь` | Spending analysis for November |

## Bot commands

Sheet mode (Google Sheets configured):

| Command / button | What it does |
|---|---|
| `/start`, `/help` | Intro and examples |
| `/balance` or **💳 Балансы** | Card balances from the sheet header tiles |
| `/summary` or **📊 Итоги месяца** | Plan vs actual per block, then the analysis |
| `/analysis [period]` | Spending analysis: "за неделю", "за ноябрь", "прошлый месяц" |
| `/undo` or **↩️ Откатить последнее** | Undo the last write |
| `/debug_sheet` | Shows which headers, ranges and tiles the bot found on the current tab |

Ledger mode (Sheets not configured): `/balance`, `/accounts`, `/add`, `/transactions`, `/report`, `/reconcile`, `/sources`, `/settings`.

## Architecture

```mermaid
flowchart LR
    U[Telegram user] -->|text / voice| B[grammY bot<br/>auth: allowlist + private chat]
    B -->|voice| W[Groq Whisper]
    B -->|message + sheet context| D[DeepSeek<br/>JSON + Zod]
    B -->|read / write cells| G[Google Sheets API<br/>service account]
    B -->|write journal, undo,<br/>category cache, ledger| P[(Postgres / Neon<br/>via Prisma)]
    H[HTTP server] -->|/health| R[Railway]
    H -->|/v1/ingest/events<br/>bearer token| P
```

```text
src/
  ai/          DeepSeek parsing, prompts, Whisper transcription
  analysis/    Spending analysis, categories, insights
  bot/         Telegram handlers, middleware (auth), UI formatting
  config/      Environment parsing and validation (Zod)
  db/          Prisma client and retry logic
  domain/      Ledger use cases, sheet write journal, ingestion
  finance/     Pure money and balance math, phrase parser
  http/        Health check and ingestion API
  sheets/      Google Sheets client, layout detection, write planning
prisma/        Schema, migrations, seed
tests/         Vitest unit tests; integration tests need TEST_DATABASE_URL
docs/          Architecture, ledger semantics, Sheets integration, deploy guide
```

More detail: [architecture](docs/architecture.md), [Google Sheets integration](docs/sheets-integration.md), [ledger semantics](docs/ledger-semantics.md).

## Tech stack

| Area | Choice |
|---|---|
| Runtime | Node.js 20, TypeScript (ESM) |
| Telegram | [grammY](https://grammy.dev/), long polling |
| Database | PostgreSQL on [Neon](https://neon.tech), [Prisma](https://www.prisma.io/) ORM |
| LLM | [DeepSeek](https://platform.deepseek.com/) chat API (JSON mode) |
| Speech to text | [Groq](https://groq.com/) `whisper-large-v3-turbo` |
| Spreadsheet | Google Sheets API v4 with a service account |
| Validation | Zod |
| Tests | Vitest |
| Hosting | Docker on [Railway](https://railway.app/), GitHub Actions CI |

## Getting started

### Prerequisites

- Node.js 20 or newer
- A Postgres database (a free Neon project works)
- A Telegram bot token from [@BotFather](https://t.me/BotFather) and your Telegram user ID (for example from [@userinfobot](https://t.me/userinfobot))
- For sheet mode: a Google Cloud service account with the Sheets API enabled, a DeepSeek API key, and optionally a Groq API key for voice

### Install and run

```bash
git clone https://github.com/DormUpGroup/piggy-box.git
cd piggy-box
npm install
cp .env.example .env        # then fill in your values
npm run db:migrate          # apply migrations
npm run db:seed             # default categories (ledger mode)
npm run dev                 # bot + health server with hot reload
```

Health check: `http://localhost:3000/health`.

For sheet mode, share your spreadsheet with the service account's `client_email` as **Editor**.

### Environment variables

Copy `.env.example` to `.env`. Never commit `.env` or key files; they are in `.gitignore`.

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string (Neon **pooled**) |
| `DIRECT_URL` | for migrations | Postgres direct (non-pooled) connection, used by `prisma migrate` |
| `TELEGRAM_BOT_TOKEN` | yes | Token from @BotFather |
| `ALLOWED_TELEGRAM_USER_IDS` | yes | Comma-separated Telegram user IDs allowed to use the bot |
| `DEFAULT_CURRENCY` | no | Default `EUR` |
| `DEFAULT_TIMEZONE` | no | Default `Europe/Rome` |
| `PORT` | no | Health server port, default `3000` (Railway sets it) |
| `NODE_ENV` | no | `development`, `test` or `production` |
| `DB_KEEPALIVE_MINUTES` | no | Ping interval to keep Neon awake; `0` (default) lets it sleep |
| `INGESTION_TOKEN` | no | Bearer token (16+ chars) that enables `POST /v1/ingest/events` |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | sheet mode | The ID between `/d/` and `/edit` in the sheet URL |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | sheet mode | Service account key JSON, raw or base64 on one line |
| `DEEPSEEK_API_KEY` | sheet mode | DeepSeek API key |
| `DEEPSEEK_BASE_URL` | no | Default `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | no | Default `deepseek-chat` |
| `SHEET_ACCOUNTS` | no | Fallback list of card names; real names are read from the sheet header |
| `SHEET_DEFAULT_ACCOUNT` | no | Card used when a message names none |
| `GROQ_API_KEY` | no | Enables voice messages |
| `TRANSCRIBE_BASE_URL` | no | Default `https://api.groq.com/openai/v1` |
| `TRANSCRIBE_MODEL` | no | Default `whisper-large-v3-turbo` |
| `TRANSCRIBE_LANGUAGE` | no | Default `ru`; `auto` to detect |
| `TRANSCRIBE_HINTS` | no | Comma-separated words Whisper should expect (shops, places) |
| `TEST_DATABASE_URL` | tests only | Separate database for integration tests; never the app database |

Sheet mode turns on when `GOOGLE_SHEETS_SPREADSHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_KEY` and `DEEPSEEK_API_KEY` are all set. Leave all three empty for ledger mode.

## Deploying to Railway

The repository ships a `Dockerfile`. Railway builds it, runs `prisma migrate deploy` on start, then the bot. In short:

1. Create a Railway service from this GitHub repository (builder: Dockerfile).
2. Add the variables from the table above in **Settings → Variables**. Do not set `PORT`.
3. Set the healthcheck path to `/health` and keep **exactly one replica**: two pollers with the same token make Telegram return 409.
4. Stop any local copy of the bot that uses the same token.

The full guide, with cost notes and post-deploy checks, is in [docs/deploy-railway.md](docs/deploy-railway.md).

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the bot and health server with hot reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled app |
| `npm test` | Run all tests (integration tests skip without `TEST_DATABASE_URL`) |
| `npm run test:unit` | Finance unit tests only |
| `npm run test:integration` | Postgres integration tests |
| `npm run typecheck` | TypeScript check without emitting |
| `npm run db:migrate` | Generate the Prisma client and apply migrations |
| `npm run db:migrate:dev` | Create a new migration in development |
| `npm run db:seed` | Seed default categories |
| `npm run db:studio` | Open Prisma Studio |

## Security

- Only Telegram IDs in `ALLOWED_TELEGRAM_USER_IDS` can use the bot, checked before every handler.
- Secrets live only in environment variables (Railway variables in production). None are baked into the Docker image.
- LLM output is never trusted directly: it is schema-validated, text written to the sheet is stripped of formula prefixes, and every write needs a confirmation tap.

If you find a security issue, please contact the owner privately instead of opening a public issue.

## License

No license has been chosen yet, so all rights are reserved by the author. Contact the owner before reusing the code.
