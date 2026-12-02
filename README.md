# SPY WA Bot — WhatsApp Bot Platform & Admin Console

Full-stack TypeScript `pnpm` monorepo featuring a 301-command WhatsApp bot (`apps/bot-api`) supporting **Official Meta WhatsApp Cloud API v21.0** and **WhatsApp Web (Baileys)** multi-device linking, paired with an Executive Admin & Analytics Console (`apps/dashboard`).

## Quick Start (Local Development)

### 1. Start PostgreSQL 16 + Redis 7
```bash
cp .env.example .env
docker compose up -d
```

### 2. Install Dependencies, Push Schema & Seed
```bash
corepack pnpm install
corepack pnpm db:generate
corepack pnpm db:push
corepack pnpm db:seed
```

### 3. Run Development Servers
```bash
corepack pnpm dev
```
- **Admin & Analytics Console:** `http://localhost:5173` (includes live Baileys QR / Pairing Code linker + Cloud API Simulator)
- **Bot API & Webhook Server:** `http://localhost:3001` (`GET/POST /webhook/whatsapp`)

*(Note: When `BOT_STORAGE_MODE=auto`, `@spy/bot-api` automatically connects to PostgreSQL + Redis + BullMQ if running, and falls back gracefully to an in-memory store if Docker services are stopped locally.)*

## Deploying 24/7 via Docker / Railway / VPS

The root [`Dockerfile`](./Dockerfile) builds `@spy/shared`, `@spy/bot-api`, `@spy/dashboard`, installs `ffmpeg` and `openssl`, runs `prisma db push --skip-generate`, and serves both the Bot API and Dashboard SPA on `PORT` (`3001`).

Recommended environment variables in production:
- `NODE_ENV=production`
- `BOT_STORAGE_MODE=postgres`
- `DATABASE_URL` (PostgreSQL connection string)
- `REDIS_URL` (Redis connection string)
- `WHATSAPP_ADAPTER=baileys` (or `cloud` for Meta Cloud API v21.0)
- `BAILEYS_AUTH_DIR=/data/baileys_auth` (mount a persistent volume at `/data` so the WhatsApp session persists across deploys)
- `BOT_OWNER_NUMBERS=628xxxxxxxxxx`

## Verification Commands

```bash
corepack pnpm build
corepack pnpm typecheck
corepack pnpm test
corepack pnpm lint
```
