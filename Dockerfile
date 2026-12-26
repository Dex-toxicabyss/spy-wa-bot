FROM node:22-bookworm-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends \
  openssl \
  ca-certificates \
  curl \
  ffmpeg \
  && (curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp && chmod +x /usr/local/bin/yt-dlp || true) \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.0.0 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/bot-api/package.json apps/bot-api/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
COPY patches patches

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/bot-api apps/bot-api
COPY apps/dashboard apps/dashboard

RUN pnpm --filter @spy/shared build \
  && pnpm --filter @spy/bot-api db:generate \
  && pnpm --filter @spy/bot-api build \
  && pnpm --filter @spy/dashboard build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

EXPOSE 3001

CMD ["sh", "-c", "pnpm --filter @spy/bot-api exec prisma db push --skip-generate && node apps/bot-api/dist/index.js"]
