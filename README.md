# piggy-box (FinanceBot)

Персональный Telegram-бот для учёта финансов: несколько счетов, ручные операции, баланс, сверка и базовые отчёты.

**Phase 1 (сейчас):** ручной учёт через Telegram + PostgreSQL (Neon).  
**Позже:** автозагрузка уведомлений (Google/Apple Wallet), AI, бюджеты, Mini App.

## Стек

- Node.js 20+ / TypeScript
- [grammY](https://grammy.dev/) — Telegram
- Prisma + **Neon** PostgreSQL
- Zod — конфиг
- Vitest — тесты финансовой логики

## Быстрый старт

### 1. Neon

1. Создайте проект на [neon.tech](https://neon.tech).
2. Скопируйте **pooled** connection string → `DATABASE_URL`.
3. Скопируйте **direct** (без pooler) → `DIRECT_URL` (нужен для миграций Prisma).

### 2. Telegram-бот

1. Создайте бота у [@BotFather](https://t.me/BotFather) → получите токен.
2. Узнайте свой Telegram user id (например, через [@userinfobot](https://t.me/userinfobot)).
3. Заполните `.env` (см. `.env.example`).

### 3. Установка

```bash
cp .env.example .env
# отредактируйте .env

npm install
npx prisma migrate dev --name init
npm run db:seed
npm run dev
```

Проверка здоровья: `http://localhost:3000/health`

Интеграционные тесты леджера запускаются только если задан `TEST_DATABASE_URL` — отдельная ветка Neon, не рабочая `DATABASE_URL`. Без этой переменной они пропускаются и не считаются проверкой на боевых данных.

Баланс считается на момент времени: снимок плюс проведённые проводки после него. Ожидающие операции в расчётный остаток не входят. Привязанная карта списывается с банковского счёта и не удваивает итог.

### Полезные команды

| Команда | Описание |
|---------|----------|
| `npm run dev` | Бот + health (tsx watch) |
| `npm test` | Unit-тесты |
| `npm run db:studio` | Prisma Studio |
| `npm run typecheck` | Проверка TypeScript |

## Команды бота

- `/start` `/help` `/balance` `/accounts` `/add` `/transactions` `/report` `/reconcile` `/settings`
- Быстрый ввод: `Потратил 12 евро на обед`, `Получил 150 евро`, `Перевёл 200 евро с Revolut на Cash`

Бот отвечает только пользователям из `ALLOWED_TELEGRAM_USER_IDS`.

## Документация

- [Архитектура](docs/architecture.md) — что работает / что запланировано

## Лицензия

Private — DormUpGroup.
