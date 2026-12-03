# SPY WA Bot — System Architecture

## Overview

`spy-wa-bot` is a `pnpm` TypeScript monorepo implementing the **SPY** WhatsApp bot experience on top of the **Official Meta WhatsApp Cloud API (Graph API v21.0)** and **Baileys Multi-Device WebSockets** with a strict **Adapter Pattern**, **Multi-Bot Hosting Studio**, and **Full-Stack RPG / Downloader / Maker BullMQ Workers**.

## Monorepo Layout

- `packages/shared` (`@spy/shared`): Single source of truth for the 15 `CommandCategory` types, `CommandMetadata` Zod schemas (`minPlan`, `banRisk`, `accessLevel`), REST API DTOs (`VipTier`, `RpgDashboardOverviewDto`), and the SPY box-styled `!menu` formatter (`formatSpyMenu`, `formatCommandDetail`).
- `apps/bot-api` (`@spy/bot-api`): Fastify 5 API server (`BigInt`-safe reply serializer), Meta Graph API v21.0 webhook endpoint (`GET`/`POST /webhook/whatsapp`), Prisma PostgreSQL persistence (`BotUser`, `InventoryItem`, `UserPet`, `Guild`, `ConfessTicket`, `HostedBot`), Redis (`ioredis`) state engines (`GameEngine`, `AnonymousChatService`, `DuelService`), BullMQ async workers (`media-worker`, `downloader-worker`, `maker-worker`, `autofarm-service`), and the 469-command dispatcher.
- `apps/dashboard` (`@spy/dashboard`): Vite + React 19 + TanStack Router/Query + Tailwind CSS v4 + shadcn/ui Admin Console, Public Command Showcase (`/commands`), Multi-Bot Studio (`/bots`), and Public Masked RPG Economy & BullMQ Monitor (`/rpg`).

## Adapter Pattern (`cloudApiSupported`)

Every command in `apps/bot-api/src/core/registry.ts` declares `cloudApiSupported` and `requiredAdapter`:
- `cloudApiSupported: true` (`whatsapp-cloud`): 327 commands executed directly over official Meta Graph API v21.0 (`sendText`, `sendImageBuffer`, `sendStickerBuffer`, `sendDocumentBuffer`) and Baileys sockets when connected.
- `cloudApiSupported: false` (`baileys`): 142 Group moderation (`GROUP`, 101 commands) and WhatsApp WebSocket/Status controls (`OWNER` subset, 41 commands). Safeguarded in `CommandDispatcher` with `AdapterCapabilityError`.

## Multi-Bot Tier Quotas & VIP Economy

- **Multi-Bot Quota (`HostedBotManager`)**:
  - `FREE` tier: up to `FREE_MAX_BOTS_PER_USER` (**3** hosted bots per owner WhatsApp number).
  - `PRO` & `ULTIMATE` tiers: up to `PREMIUM_MAX_BOTS_PER_USER` (**10** hosted bots per owner WhatsApp number). Auto-downgrades on `premiumExpiredAt` expiry.
- **RPG Economy & Atomic Safety (`$transaction` + Mutex)**:
  - `transferPoints`, `depositPoints`, `withdrawPoints`, `atomicPurchase`, `atomicSellItem`, and `atomicSpendAndReward` execute inside atomic Prisma `$transaction` conditional balance guards (and serialized per-phone locks in `MemoryBotStore`) to prevent negative balances or double-spending.
  - Multipliers: `FREE` (`1.0x`), `PRO` (`1.5x`), `ULTIMATE` (`2.0x` + BullMQ repeatable 2h `autofarm`).

## Async BullMQ Workers

- `spy-webhook-dispatch` / Media audio filters (`workers/media-worker.ts`)
- `download-queue` (`workers/downloader-worker.ts`): `yt-dlp` CLI wrapper + `yt-search` + HTTP document verification, 16MB media / 100MB document caps, temp-dir cleanup, graceful fallback when offline or blocked.
- `maker-queue` (`workers/maker-worker.ts`): `sharp` SVG-to-PNG cards & pixel pipelines (`grayscale`, `invert`, `pixel`, `sepia`, `wanted`, `triggered`, `carbon`, `tweet`, `sertifikat`, `iqc`, `hartatahta`).
- `autofarm-queue` (`services/autofarm-service.ts`): Repeatable 2-hour farming scheduler for `ULTIMATE` tier players.
