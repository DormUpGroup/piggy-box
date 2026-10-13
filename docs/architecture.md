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
| Notification ingestion API | Planned (Phase 2) |
| Android / iOS bridges | Planned (Phase 2) |
| AI provider / NL intents | Planned (Phase 3) |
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
  http/         Health (ingestion API later)
```

## Money model

- Amounts stored as `BigInt` **minor units** (cents for EUR).
- Balance = latest `BalanceSnapshot` + sum of `LedgerEntry` after `asOf`.
- Transfers create two ledger legs; excluded from spend reports.
- Adjustments are `TransactionType.ADJUSTMENT` — not consumer spend.
- Different currencies are never summed without an FX rate (not in Phase 1).

## Security (Phase 1)

- Allowlist: `ALLOWED_TELEGRAM_USER_IDS`
- Secrets only via environment variables
- No card PAN / CVV / PIN storage (`PaymentInstrument.lastFour` only)

## Data model (Prisma)

Core: `User`, `UserSettings`, `Account`, `PaymentInstrument`, `Category`, `Merchant`, `MerchantRule`, `Transaction`, `LedgerEntry`, `BalanceSnapshot`, `Reconciliation`, `BalanceAdjustment`, `AuditLog`.

Schema includes merchant/rules for Phase 2–3 categorization without requiring runtime use in Phase 1.
