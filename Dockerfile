# FinanceBot on Railway: one container, Telegram long polling, one replica only.
FROM node:20-bookworm-slim

# Prisma's query engine needs OpenSSL.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first so the layer is cached. Dev dependencies stay: tsc builds the app and the
# prisma CLI runs migrations on start.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npx prisma generate && npm run build

ENV NODE_ENV=production
# Railway sets PORT; /health answers on it.
EXPOSE 3000

# Migrations need DIRECT_URL (Neon non-pooled). If they fail the container exits and Railway retries.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/index.js"]
