# SPY WA Bot — 301 Command Tracker (15 Categories)

All **301 commands** across **15 categories** are registered in `apps/bot-api/src/core/registry.ts` and persisted in `CommandConfig`.

| # | Category | Count | Cloud API Ready | Baileys-Only | Status |
|---|----------|-------|-----------------|--------------|--------|
| 1 | `MAIN` | 20 | 20 | 0 | Implemented |
| 2 | `USER` | 24 | 24 | 0 | Implemented |
| 3 | `FUN` | 21 | 21 | 0 | Implemented |
| 4 | `RAMALAN` | 12 | 12 | 0 | Implemented |
| 5 | `SEARCH` | 19 | 19 | 0 | Implemented |
| 6 | `ANIME` | 16 | 16 | 0 | Implemented |
| 7 | `DOWNLOADER` | 16 | 16 | 0 | Implemented |
| 8 | `GAME` | 21 | 21 | 0 | Implemented |
| 9 | `ANONYMOUS` | 12 | 12 | 0 | Implemented |
| 10 | `STICKER` | 19 | 19 | 0 | Implemented |
| 11 | `MEDIA` | 17 | 17 | 0 | Implemented |
| 12 | `TOOLS` | 24 | 24 | 0 | Implemented |
| 13 | `MAKER` | 16 | 16 | 0 | Implemented |
| 14 | `GROUP` | 32 | 0 | 32 | Metadata + Safe Adapter Guard |
| 15 | `OWNER` | 32 | 23 | 9 | Implemented (Cloud) / Guarded (Baileys) |
| **Total** | **15 Categories** | **301** | **260** | **41** | **Verified** |

## Phase Verification Checklist

- [x] **Phase 1**: Monorepo (`@spy/shared`, `@spy/bot-api`, `@spy/dashboard`), Fastify 5 webhook (`GET`/`POST /webhook/whatsapp`), `X-Hub-Signature-256` HMAC, immediate `200 OK` ack, exact SPY box `!menu`, Adapter Pattern isolation.
- [x] **Phase 2**: `USER` (`daily`, `limit`, `cekpremium`, `shop`, `buy`, atomic `redeem`, `transfer`, `leaderboard`, `toplocal`, `hidetop`), `FUN` (21 commands including `halah`/`heleh`/`hilih`/`holoh`/`huluh`), `RAMALAN` (accurate Javanese `weton` + Neptu), `SEARCH` (equran.id, Aladhan, BMKG, Wikipedia, ip-api, periodic elements), `ANIME`, `DOWNLOADER` (`yt-search`), `OWNER` Cloud subset (`addlimit`, `dellimit`, `resetlimit`, `addprem`, `delprem`, `listpremium`, `addpoint`, `delpoint`, `addexp`, `delexp`, `ban`, `unban`, `listban`, `createredeem`, `delredeem`, `listredeem`, `addrespon`, `delrespon`, `listrespon`, `public`, `self`, `onlypremium`, `broadcast`).
- [x] **Phase 3**: Redis-backed `GameEngine` (21 games, 60% masked `hint`, `family100` multi-answer tracking, fuzzy matching, pre-prefix guess interception), Redis-backed `AnonymousChatService` (`anon:queue`, `anon:pair:{phone}`, relay, `setgender`, `sendprofile`, `setuju`, `reportpartner`, `resetanonymous`).
- [x] **Phase 4**: BullMQ `media-worker.ts` pipeline (`sharp` 512x512 WebP stickers, `qrcode`, `bwip-js` barcode, `pdfkit` PDF, `fluent-ffmpeg` audio filters with 16MB size guard, temp-dir cleanup, and graceful missing-ffmpeg reply), plus Dashboard Active Sessions & BullMQ Queue Monitor.
