# FinanceBot Architecture

## Phase status

| Area | Status |
|------|--------|
| Telegram bot (grammY, long polling) | **Working (Phase 1)** |
| Multi-account ledger + minor units | **Working** |
| Manual expense / income / transfer | **Working** |
| Balance engine + accuracy status | **Working** |
| Manual reconciliation + confirmed adjustment | **Working** |
| Period spend reports (SQL aggregates) | **Working** |
| Deterministic NL phrases (no LLM) | **Working** |
| Neon / Prisma | **Working** |
| HTTP `/health` | **Working** |
| Notification ingestion API (`/v1/ingest/events`) | **Working** (mock source) |
| Android / iOS bridges | Planned (Phase 2) |
| AI parsing (DeepSeek) + voice (Groq Whisper) into Google Sheets | **Working** (sheet mode) |
| Spending analysis and insights | **Working** (sheet mode) |
| Budgets / recurring / forecast | Planned (Phase 4) |
| Telegram Mini App | Planned (Phase 5) |

## Module layout

```
src/
  bot/          Telegram UI only
  domain/       Use-cases (accounts, txns, transfers, reports, reconcile)
  finance/      Pure money + balance math (no I/O)
  db/           Prisma client
  config/       Env (Zod)
  http/         Health check + ingestion API
  ai/           DeepSeek parsing, Whisper transcription
  sheets/       Google Sheets client, layout detection, write planning
  analysis/     Spending analysis, categories, insights
```

## Money model

- Amounts stored as `BigInt` **minor units**. Decimal places come from the currency, not a fixed `2`.
- Each ledger row has `effectiveAt` (the operation time). Balance at time T uses the latest snapshot with `asOf <= T`, then posted entries in `(asOf, T]`.
- Pending transactions are not ledger rows. They change the available balance only. Posting a pending row creates one ledger entry.
- A confirmed bank figure is a `USER_RECONCILE` or `STATEMENT` snapshot. A calculated balance is never shown as that figure.
- A card with `fundingAccountId` posts onto that account and is excluded from the currency total.
- Refunds reference the original expense. Corrections reverse a posted row and add a new one; rows at or before the latest snapshot are left unchanged.
- Transfers create two ledger legs and stay out of spend reports.
- Adjustments are `TransactionType.ADJUSTMENT` and are not consumer spend.
- Different currencies are never summed. There is no FX rate in Phase 1.

## Security (Phase 1)

- Allowlist: `ALLOWED_TELEGRAM_USER_IDS`
- Secrets only via environment variables
- No card PAN / CVV / PIN storage (`PaymentInstrument.lastFour` only)

## Data model (Prisma)

Core: `User`, `UserSettings`, `Account`, `PaymentInstrument`, `Category`, `Merchant`, `MerchantRule`, `Transaction`, `LedgerEntry`, `BalanceSnapshot`, `Reconciliation`, `BalanceAdjustment`, `AuditLog`.

Schema includes merchant/rules for Phase 2–3 categorization without requiring runtime use in Phase 1.
