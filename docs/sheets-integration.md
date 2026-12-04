# Google Sheet budget

Text and voice messages go to the "Budget Dashboard" sheet. DeepSeek decides what the message is, the bot shows the parsed result, and writes only after "✅ Записать".

Postgres is not the budget in this mode. The `SheetWrite` table only journals what the bot wrote, for "↩️ Откатить".

## Flow

1. Text, or a voice note. Voice goes to Groq `whisper-large-v3-turbo` (about $0.04 per audio hour). Limit 3 minutes.
2. The bot reads the current month tab, finds the blocks by header text, and sends today's date, the account names and the row names already in the month to DeepSeek.
3. DeepSeek returns JSON (`items[]` with `block`, `name`, `amount`, `currency`, `date`, `column`, `account`). Zod validates it. If the message is unclear it returns a clarification question and nothing is written.
4. Preview with the date, the tab and the block. Items with a problem (no tab for that month, currency other than the sheet's, block not found) disable the confirm button.
5. On confirm the tab is read again, the cells are planned, and everything is written in one `values:batchUpdate` per tab.
6. Undo restores the old cells. It refuses if someone edited them by hand since.

## Menu in sheet mode

When the three sheet variables are set, the old ledger commands (/balance, /accounts, /add, /report, /reconcile, /sources, /transactions, /settings) are not registered, because they would write to Postgres, not the sheet. The bot has:

- text and voice messages;
- "💳 Балансы" or /balance: card balances (UNICREDIT, REVOLUT… and TOTAL) read from the tiles at the top of the current month tab, found by their headers. Read only.
- /debug_sheet: sends the headers, ranges and card tiles the bot found on the current tab (cell addresses), for when something lands in the wrong place.
- "📊 Итоги месяца" or /summary: planned and actual per block and what is left, computed from the rows of the current month tab;
- "↩️ Откатить последнее" or /undo, plus the "↩️ Откатить" button under each write;
- /start and /help.

Remove the sheet variables and the old menu comes back.

## Spending analysis

"📊 Итоги месяца" sends the plan/actual summary, then the analysis. `/analysis`, or a message like «анализ за неделю», «анализ за ноябрь», «прошлый месяц», covers other periods (a month that is later than the current one means last year's).

- Source: Expense rows (amount from ACTUAL, date from the `DD.MM` name prefix or a DATE column) and Bills. Bills are one fixed category; averages and the forecast use variable spending only.
- The header states the period with dates, the days counted, up to which date the data goes (today, or the whole month for a past one), the last dated expense and how many rows were counted.
- DeepSeek sorts each label into a category once; answers are cached per label in the `CategoryCache` table (run `npm run db:migrate`). If it fails the label shows as "Другое" and is retried next time.
- Shown: categories with share and amount, the three largest expenses, daily average, end-of-month forecast (from 3 expenses), plan vs actual, previous month over the same days.
- With fewer than 5 expenses the report says the sample is too small and writes no observations. Observations (at most 3) are written by DeepSeek from the computed numbers only.

## When a part is down

`npm run dev`, `npm start` and `npm run db:migrate` run `prisma generate` first, so a pulled schema change never meets an old client. The analysis keeps working if the category cache table is missing or the database is down (categories are then recomputed), if DeepSeek is down (keyword rules sort the labels, and plain-rule observations replace the model's) and says so in a note under the report. Errors shown in Telegram name the reason (missing migration, DeepSeek key or balance, database waking up, Google access); the full error is in the console.

## Voice and unclear words

Whisper gets `language` (`TRANSCRIBE_LANGUAGE`, default `ru`, `auto` to let it guess) and a vocabulary prompt: card names from the sheet header, `TRANSCRIBE_HINTS` (places and shops you say often) and the block names. A message with an amount is always a record: an unknown word becomes the name as heard and the block defaults to expense. The bot asks a question only when there is no amount. The preview shows the transcript and a "✏️ Изменить название" button; send the new name as the next message.

## Merged amount cells

In the template each PLANNED / ACTUAL header is merged over two cells: a narrow one that shows "€" and a wide one for the number. The bot reads the merged ranges of the tab (`sheets.merges`) and writes the number to the right-most cell of the merge, never over the "€" cell. Number formats are not touched.

## Where things go

- The month tab comes from the transaction date ("Dec 2026"). "вчера" and "3 декабря" are resolved by DeepSeek against today in `DEFAULT_TIMEZONE`.
- **expense**: a new row each time, name `03.12 Кофе`, amount in ACTUAL. If you add a `DATE` header to the Expense header row, the date goes there and the name stays plain.
- **income / bill / savings / debt**: the row with the same name gets the amount added to ACTUAL (planned is replaced). Otherwise a free row is used. Bills also get the checkbox ticked.
- A cell that holds a formula is never overwritten. Text starting with `=`, `+`, `-`, `@` is stripped so it cannot become a formula.
- **Card balances.** The tiles at the top (UNICREDIT, CREDIT AGR, REVOLUT, TOTAL) are plain numbers, so the bot moves them. Income adds to a card; expense, bill, savings and debt subtract. The card is the one named in the message, otherwise `SHEET_DEFAULT_ACCOUNT` (Unicredit). TOTAL moves too when it is a plain number. Only ACTUAL entries move balances, planned ones do not, and only on the current month tab (each tab has its own tiles). A tile that holds a formula is never written, the preview says so. An unknown card name blocks the write. Undo restores the balances.

## Setup

1. Google Cloud: create a project, enable the Google Sheets API, create a service account, create a JSON key.
2. Share the spreadsheet with the service account's `client_email` as Editor.
3. Set in the environment (see `.env.example`): `GOOGLE_SHEETS_SPREADSHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_KEY` (the JSON or its base64), `DEEPSEEK_API_KEY`, optionally `GROQ_API_KEY` for voice.
4. `npm run db:migrate` for the `SheetWrite` table.

Without these variables the bot behaves as before (old phrase parser).

## Database connection drops

Neon closes idle connections and scales to zero. Every Prisma query retries (0.3, 1, 3, 6 s): reads on a dropped connection, any query when the server could not be reached. A write that may already have run is not repeated. `prisma:error` lines in the log are warnings; unhandled errors are logged and the bot keeps running. `DB_KEEPALIVE_MINUTES` (default 0, off) pings the database to keep it awake, which uses Neon free compute hours.

## Limits

- Pending previews live in memory for 30 minutes. A restart drops them and the message has to be resent.
- Tabs are read as `A1:BB200`. Months with more rows need `readRange` raised in `BudgetSheetService`.
- One person, one sheet. The allowlist still applies.
