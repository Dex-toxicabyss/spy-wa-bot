# SPY WA Bot — Full Command Tracker (15 Categories)

All **469 commands** across **15 categories** are registered in `apps/bot-api/src/core/registry.ts` and persisted in `CommandConfig` (enriched with `minPlan`, `banRisk`, `groupOnly`, `adminOnly`, `botAdminRequired`).

| # | Category | Count | Cloud API Ready | Baileys-Only | Status |
|---|----------|-------|-----------------|--------------|--------|
| 1 | `MAIN` | 27 | 27 | 0 | Implemented |
| 2 | `USER` | 30 | 30 | 0 | Implemented |
| 3 | `FUN` | 22 | 22 | 0 | Implemented |
| 4 | `RAMALAN` | 12 | 12 | 0 | Implemented |
| 5 | `SEARCH` | 20 | 20 | 0 | Implemented |
| 6 | `ANIME` | 16 | 16 | 0 | Implemented |
| 7 | `DOWNLOADER` | 21 | 21 | 0 | Implemented |
| 8 | `GAME` | 29 | 29 | 0 | Implemented |
| 9 | `ANONYMOUS` | 13 | 13 | 0 | Implemented |
| 10 | `STICKER` | 22 | 22 | 0 | Implemented |
| 11 | `MEDIA` | 18 | 18 | 0 | Implemented |
| 12 | `TOOLS` | 40 | 40 | 0 | Implemented |
| 13 | `MAKER` | 26 | 26 | 0 | Implemented |
| 14 | `GROUP` | 101 | 0 | 101 | Metadata + Safe Adapter Guard |
| 15 | `OWNER` | 72 | 31 | 41 | Implemented (Cloud) / Guarded (Baileys) |
| **Total** | **15 Categories** | **469** | **327** | **142** | **Verified** |

## Phase Verification Checklist

- [x] **Phase 1**: Monorepo (`@spy/shared`, `@spy/bot-api`, `@spy/dashboard`), Fastify 5 webhook (`GET`/`POST /webhook/whatsapp`), `X-Hub-Signature-256` HMAC, immediate `200 OK` ack, exact SPY box `!menu`, Adapter Pattern isolation.
- [x] **Phase 2**: `USER` economy (`balance`, `atm`, `deposit`, `withdraw`, `transfer`, `daily`, `weekly`, `work`, `shop`, `buy`, `sell`, `inventory`, `leaderboard`, `toplocal`, `hidetop`, `limit`, `cekpremium`, atomic `redeem`), `FUN`, `RAMALAN`, `SEARCH`, `ANIME`, `OWNER`.
- [x] **Phase 3**: Redis-backed `GameEngine` (29 games including `akinator`, `tictactoe`, `werewolf`, `uno`, `undercover`, `ulartangga`, `sambungkata`, `suit`), Redis-backed `AnonymousChatService` + `ConfessTicket` routing (`confess`, `menfess`, `balas`, VIP `confessmedia`, `!stop`/`block` safety).
- [x] **Phase 4**: BullMQ `media-worker.ts` pipeline (`sharp` 512x512 WebP stickers, `qrcode`, `bwip-js`, `pdfkit`, `fluent-ffmpeg`).
- [x] **Phase 5**: RPG & VIP Tier Engine (`vipdaily`, `vipshop`, `pet`, `guild`, Redis `duel`, BullMQ 2h `autofarm`, CoinGecko + simulated `crypto`, 1.0x/1.5x/2.0x VIP multipliers, atomic Prisma `$transaction` & concurrency locks).
- [x] **Phase 6**: Multi-Bot SaaS Quota (`FREE` max 3 bots vs `PRO`/`ULTIMATE` up to 10 bots per owner WA number) + Async `download-queue` (`yt-dlp` / `yt-search` with 16MB/100MB caps & cleanup) + Async `maker-queue` (`sharp` PNG filters & cards) + Dashboard `/rpg` Leaderboard & Queues route.
