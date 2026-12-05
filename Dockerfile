# FinanceBot on Railway: one container, Telegram long polling, one replica only.
FROM node:20-bookworm-slim

# Prisma's query engine needs OpenSSL.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# Build and run as the unprivileged "node" user from the base image, so the app never runs as root.
# It owns /app, so npm, prisma generate and migrations can write there exactly as before.
RUN chown node:node /app
USER node

# Dependencies first so the layer is cached. Dev dependencies stay: tsc builds the app and the
# prisma CLI runs migrations on start.
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node prisma ./prisma
RUN npm ci

COPY --chown=node:node tsconfig.json ./
COPY --chown=node:node src ./src
RUN npx prisma generate && npm run build

ENV NODE_ENV=production
# Secrets come from Railway variables at run time. None are copied into the image (see .dockerignore).
# Railway sets PORT; /health answers on it.
EXPOSE 3000

# Migrations need DIRECT_URL (Neon non-pooled). If they fail the container exits and Railway retries.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/index.js"]
