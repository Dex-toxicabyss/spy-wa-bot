# SPY WA Bot — System Architecture

## Overview

`spy-wa-bot` is a `pnpm` TypeScript monorepo replicating the 301-command **SPY** WhatsApp bot experience on top of the **Official Meta WhatsApp Cloud API (Graph API v21.0)** while isolating Baileys-only WhatsApp WebSocket capabilities via a strict **Adapter Pattern**.

## Monorepo Layout

- `packages/shared` (`@spy/shared`): Single source of truth for the 15 `CommandCategory` types, `CommandMetadata` Zod schemas, REST API DTOs, and the exact SPY box-styled `!menu` formatter (`formatSpyMenu`, `formatCommandDetail`).
- `apps/bot-api` (`@spy/bot-api`): Fastify 5 API server, Meta Graph API v21.0 webhook endpoint (`GET`/`POST /webhook/whatsapp`), Prisma PostgreSQL persistence, Redis (`ioredis`) state engines, BullMQ async media/webhook workers, and the 301-command dispatcher.
- `apps/dashboard` (`@spy/dashboard`): Vite + React 19 + TanStack Router/Query + Tailwind CSS v4 + shadcn/ui Executive Admin & Analytics Console.

## Adapter Pattern (`cloudApiSupported`)

Every command in `apps/bot-api/src/core/registry.ts` declares `cloudApiSupported` and `requiredAdapter`:
- `cloudApiSupported: true` (`whatsapp-cloud`): Executed on official Meta Graph API v21.0 via `WhatsAppCloudAdapter` (`sendText`, `sendImageByUrl`, `uploadMedia`, `sendSticker`, `sendDocumentBuffer`).
- `cloudApiSupported: false` (`baileys`): Group moderation (`GROUP`, 32 commands) and WhatsApp WebSocket/Status controls (`OWNER` subset, 9 commands). Registered in metadata for visibility in the Admin Console and `!menu <command>`, and safely intercepted by `CommandDispatcher` (`AdapterCapabilityError` -> `ADAPTER_UNSUPPORTED` response) without crashing Cloud API execution.

## Inbound Webhook Flow

1. Meta sends `POST /webhook/whatsapp` with `X-Hub-Signature-256`.
2. An encapsulated Fastify JSON parser captures the raw UTF-8 buffer and validates the HMAC-SHA256 signature using `crypto.timingSafeEqual`.
3. Payload schema is validated via `MetaWebhookPayloadSchema`.
4. Server immediately responds `200 OK` and enqueues the event into BullMQ (`spy-webhook-dispatch`) or in-process microtask queue.
5. `CommandDispatcher` resolves user state, auto-responders, active Anonymous Chat relays (`anon:pair:{phone}`), active Game guesses (`game:{phone}`), prefixed commands, cooldowns, limits, and logs.
