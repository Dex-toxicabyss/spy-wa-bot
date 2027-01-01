<p align="center">
  <a href="https://github.com/Dex-toxicabyss/spy-wa-bot" target="_blank">
    <img src="https://img.shields.io/badge/SPY_WA_BOT-Dual--Engine_WhatsApp_Platform-0f766e?style=for-the-badge&logo=whatsapp&logoColor=white" alt="SPY WA Bot" height="44">
  </a>
</p>

<p align="center">
  <strong>Full-Stack Dual-Engine WhatsApp Bot Platform &amp; Executive Admin Console</strong><br>
  Official Meta Cloud API v21.0 + Baileys Multi-Device &bull; 470 Modular Commands (15 Categories) &bull; Anti-Delete / Anti-Virtex &bull; RPG &amp; Multi-Bot Studio
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Commands-470_across_15_Categories-0f766e?style=flat-square" alt="470 Commands">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify&logoColor=white" alt="Fastify 5">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License MIT"></a>
</p>

<p align="center">
  <a href="#about-spy-wa-bot">About</a> &bull;
  <a href="#architecture">Architecture</a> &bull;
  <a href="#features--command-catalog">Features</a> &bull;
  <a href="#quick-start">Quick Start</a> &bull;
  <a href="#creating-a-command">Extending</a> &bull;
  <a href="#production-deployment">Deployment</a>
</p>

---

## About SPY WA Bot

**SPY WA Bot** is a production-ready `pnpm` TypeScript monorepo for running a scalable WhatsApp bot platform with a modern web control plane. Instead of forcing a compromise between official Business API safety and rich WhatsApp group/device automations, SPY implements a strict **Dual-Engine Adapter Architecture**:

- **Official Meta Cloud API v21.0 (`whatsapp-cloud`):** Powers commercial 1-on-1 DM flows, webhook HMAC verification (`X-Hub-Signature-256`), AI tools, RPG economy, games, downloaders, and media pipelines (**327 Cloud API ready commands**).
- **Baileys Multi-Device Engine (`baileys`):** Unlocks real-time **Chat Guard** (`!antidelete`, `!antideletepc`, `!antideleteself`, `!antiedit`, `!antiviewonce`, multi-vector `!antivirtex`), **101 Group Moderation & Utility commands**, and **42 Baileys Owner controls** (143 Baileys-only commands total), isolated safely via `AdapterCapabilityError`.
- **Multi-Bot Hosting Studio (`/bots`):** Lets users spin up their own isolated Baileys sessions directly from the dashboard via QR Code or Pairing Code (`FREE`: up to 3 bots, `PRO`/`ULTIMATE`: up to 10 bots per owner WA number) with per-bot prefixes and modes.
- **24h Redis + RAM Message Cache (`BaileysAutomationService`):** Caches incoming/outgoing text and media metadata (surviving server restarts via Redis `spy:msgcache`) to power real-time Anti-Delete (including `ADMIN_REVOKE` 132 attribution & private `!antideleteself` backup to owner DM) and Anti-Edit diff alerts.
- **Executive Admin Console (`@spy/dashboard`):** A React 19 + Tailwind CSS v4 (OKLCH, `DM Sans` + `IBM Plex Mono`) dashboard featuring live KPIs, command catalog toggles, RPG leaderboard & BullMQ queue monitor (`/rpg`), Multi-Bot Studio (`/bots`), and a zero-quota local Chat Simulator (`/simulator`).

---

## Response, AFK, and Moderation Commands

Examples below use `!`; replace it with your bot's configured prefix.

### Keyword responses

| Command | Behavior |
|---|---|
| `!addrespon raff\|Yes, I will` | Add a response triggered by the word `raff`. |
| `!addrespon 081234500001\|raff\|Yes, I will` | Apply the response only to messages from the specified number. |
| `!addlist raff\|Yes, I will` | Add a keyword response for the current group. |

Keywords match within sentences: `raff lagi ngapain?` triggers `raff`. Matching ignores case, normalizes whitespace, and checks word boundaries so a keyword does not match inside another word. When several keywords match, the longest matching keyword wins. A matching number-specific response takes priority over a general response.

### Sticker responses

| Command | Usage |
|---|---|
| `!addstickerrespon Yes, I will` | Reply to a sticker to register a response for that sticker. |
| `!addstickerrespon all\|Yes, I will` | Set a fallback response for all stickers. |
| `!liststickerrespon` | Show saved sticker rules and their numbers. |
| `!delstickerrespon` | Reply to a sticker to delete its rule. |
| `!delstickerrespon 1` | Delete the numbered rule shown in the list. |
| `!delstickerrespon all` | Delete the all-stickers fallback; individual sticker rules remain. |

A specific sticker rule takes priority over the all-stickers fallback.

### AFK

| Command | Scope |
|---|---|
| `!afk Istirahat` | Enable AFK across groups. |
| `!afk here Istirahat` | Enable AFK only in the current group. |
| `!afk off` | Clear your global and group-specific AFK states. |
| `!afk here off` | Clear your AFK state for the current group. |

Owner AFK stays active until explicitly disabled. Other members leave AFK when they send a message in an applicable group. Reading messages or appearing online does not clear AFK. Mention notifications respect the AFK scope.

### Moderation report destination

Group moderation reports, including Anti-Edit, Anti-Delete, Anti-Spam, and Anti-View-Once results, appear in the group where the event occurred. This also applies when moderation settings are enabled globally. The dedicated `!antideleteself` feature keeps its private owner/self backup behavior. Captcha codes are sent privately to new members, with status reports posted in the group.

## Architecture

```mermaid
flowchart LR
    WA1["Meta Cloud API v21.0<br/>(Webhook HMAC + Graph API)"] --> Adapter["MessagingAdapter Layer"]
    WA2["Baileys Multi-Device<br/>(Main + Hosted Bots via QR/Pairing)"] --> Adapter
    Adapter --> Auto["BaileysAutomationService<br/>(24h Redis Cache, Anti-Delete/Edit, Anti-Virtex)"]
    Auto --> Dispatcher["Fastify 5 Command Dispatcher<br/>(Prefix, Access Tiers, Cooldown, Limits)"]
    Dispatcher --> DB[("PostgreSQL 16<br/>Prisma ORM")]
    Dispatcher --> Redis[("Redis 7<br/>Game, Anon, Duel, Automation State")]
    Dispatcher --> Queue["BullMQ Workers<br/>(Media, 21-Cmd Downloader, Maker, Autofarm)"]
    Dashboard["React 19 Admin Console<br/>(/, /commands, /bots, /rpg, /simulator)"] <--> Dispatcher
```

### Dual-Engine Compatibility Matrix

| Capability | Meta Cloud API (Official) | Baileys Multi-Device |
|---|:---:|:---:|
| Core, User/RPG, Games (29), Search, Anime, Tools, Maker | Supported (327 cmds) | Supported |
| Async BullMQ Stickers, Audio/Media, 21-Platform Downloader | Supported | Supported |
| Anonymous Chat & Confess / Menfess (`ConfessTicket`) | Supported | Supported |
| Multi-Bot QR / Pairing Code Studio (`/bots`) | N/A | Supported |
| Real-time `!antidelete`, `!antideleteself`, `!antiedit`, `!antivirtex` | Guarded (`Baileys Only`) | Full Real-time Capture |
| Group Moderation (101 Commands) & Owner Socket Controls (42 Commands) | Locked (`AdapterCapabilityError`) | Supported |

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Monorepo** | `pnpm` Workspaces (`@spy/shared`, `@spy/bot-api`, `@spy/dashboard`), TypeScript 5.8 | Shared `CommandMetadata` Zod schemas, DTOs, and strict end-to-end typing |
| **Bot Backend** | Fastify 5, Zod, `@whiskeysockets/baileys` v7, `BigInt`-safe JSON serializer | Sub-200ms Meta Webhook ack, HMAC-SHA256 validation, Baileys multi-session socket |
| **Database & Cache** | PostgreSQL 16, Prisma 6 ORM, Redis 7 (`ioredis`) | Users, `InventoryItem`, `UserPet`, `Guild`, `ConfessTicket`, `HostedBot`, 24h message cache (with resilient auto memory fallback) |
| **Async Workers** | BullMQ 5, `fluent-ffmpeg`, `sharp`, `yt-dlp`, `yt-search`, `pdfkit`, `qrcode`, `bwip-js` | WebP stickers, SVG/PNG cards, 16MB/100MB capped downloads, 2h `!autofarm` schedules |
| **Admin Dashboard** | Vite 8, React 19, Tailwind CSS v4 (OKLCH), shadcn/ui | Executive UI (`DM Sans` + `IBM Plex Mono`) |
| **State & Routing** | TanStack Router, TanStack Query, Biome | File-based type-safe routing, live status polling, linting/formatting |
| **Testing & Deploy** | Vitest 3, `node --test`, Docker Compose, root `Dockerfile` | Unit/integration test suites + single-container production build with FFmpeg & `yt-dlp` |

---

## Features & Command Catalog

Default prefix: `!` (customizable via `BOT_PREFIX`, `!setprefix`, or per Hosted Bot in `/bots`).

### Core Platform Highlights
- **470 Modular Commands Across 15 Categories** synced automatically to `CommandConfig` with enable/disable switches, `minPlan` (`FREE`/`PRO`/`ULTIMATE`), `banRisk`, cooldown, and limit cost controls.
- **RPG Economy & VIP Multipliers:** Atomic Prisma `$transaction` banking (`!balance`, `!atm`, `!deposit`, `!withdraw`, `!transfer`), `!adventure`, `!hunt`, `!mine`, `!fish`, weighted `!gacha`, live CoinGecko `!crypto` paper-trading, `!pet`, `!guild`, Redis PvP `!duel`, and `ULTIMATE` 2h BullMQ `!autofarm` (`PRO` 1.5x / `ULTIMATE` 2.0x rewards).
- **Hardened Chat Protection:** Multi-vector `!antivirtex` (char/UTF-8 byte limits, invisible/BiDi floods, Zalgo diacritics, newline bombs, mass mentions, oversized vCard/document/poll/list/button payloads, invalid GPS locations, catalog/order/requestPayment bombs, fake quoted-reply chains, and WebP header/dimension bomb inspection), `!antidelete`, `!antideletepc`, `!antideleteself`, `!antiedit`, `!antiviewonce`, `!antikudeta`, and `!captcha`.
- **Zero-Quota Chat Simulator (`/simulator`):** Test any command, RPG flow, Menfess ticket, or SPY `!menu` rendering locally without spending live WhatsApp messages.

<details>
<summary><strong>Expand Full Command Catalog (15 Categories &bull; 470 Commands)</strong></summary>

| Category | Engine | Count | Sample Commands |
|---|---|:---:|---|
| **MAIN** | Cloud API | 27 | `!menu`, `!help`, `!ping`, `!runtime`, `!profile`, `!rank`, `!level`, `!botstat`, `!register`, `!sewa`, `!ai`, `!setprefix` |
| **USER** | Cloud API | 30 | `!balance`, `!atm`, `!deposit`, `!withdraw`, `!transfer`, `!daily`, `!weekly`, `!work`, `!shop`, `!buy`, `!sell`, `!inventory`, `!leaderboard`, `!adventure`, `!hunt`, `!mine`, `!fish`, `!gacha`, `!crypto`, `!vipdaily`, `!vipshop`, `!pet`, `!guild`, `!duel`, `!autofarm`, `!redeem` |
| **FUN** | Cloud API | 22 | `!cekkhodam`, `!apakah`, `!kapankah`, `!siapakah`, `!rate`, `!truth`, `!dare`, `!faktaunik`, `!meme`, `!pantun`, `!puisi`, `!alay`, `!halah`–`!huluh` |
| **RAMALAN** | Cloud API | 12 | `!weton`, `!zodiak`, `!shio`, `!artinama`, `!kecocokannama`, `!cekjodoh`, `!ramalanjodoh`, `!primbon`, `!tafsirmimpi`, `!nohoki` |
| **SEARCH** | Cloud API | 20 | `!alquran`, `!jadwalsholat`, `!hadits`, `!asmaulhusna`, `!infogempa`, `!wiki`, `!kbbi`, `!github`, `!npm`, `!lirik`, `!ipchecker`, `!negara`, `!gimage` |
| **ANIME** | Cloud API | 16 | `!anime`, `!manga`, `!character`, `!jadwalanime`, `!waifu`, `!husbu`, `!neko`, `!quotesanime`, `!otakudesu`, `!samehadaku`, `!seiyuu` |
| **DOWNLOADER** | Cloud API | 21 | `!ytsearch`, `!play`, `!ytmp3`, `!ytmp4`, `!ytmp4hd`, `!tiktok`, `!tiktokmp3`, `!tiktokwm`, `!ig`, `!igstory`, `!igcarousel`, `!fb`, `!twitter`, `!threads`, `!spotify`, `!pinterest`, `!capcut`, `!gdrive`, `!mediafire`, `!soundcloud` |
| **GAME** | Cloud API | 29 | `!asahotak`, `!caklontong`, `!family100`, `!math`, `!tebakgambar`, `!tebakkata`, `!tebakbendera`, `!tebaklagu`, `!tebaklogo`, `!suit`, `!tictactoe`, `!akinator`, `!sambungkata`, `!ulartangga`, `!uno`, `!undercover`, `!werewolf`, `!hint`, `!nyerah` |
| **ANONYMOUS** | Cloud API | 13 | `!anonymous`, `!start`, `!next`, `!stop`, `!setgender`, `!sendprofile`, `!setuju`, `!reportpartner`, `!resetanonymous`, `!confess`, `!menfess`, `!balas`, `!confessmedia` |
| **STICKER** | Cloud API | 22 | `!sticker`, `!brat`, `!brat2`, `!bratvideo`, `!qc`, `!qcwa`, `!smeme`, `!scircle`, `!swm`, `!emojimix`, `!ttp`, `!attp`, `!toimg`, `!trigger` |
| **MEDIA** | Cloud API | 18 | `!bass`, `!blown`, `!blur`, `!deep`, `!earrape`, `!fast`, `!fat`, `!nightcore`, `!reverse`, `!robot`, `!slow`, `!tomp3`, `!topdf`, `!tovn`, `!tupai`, `!removebg` |
| **TOOLS** | Cloud API | 40 | `!qr`, `!barcode`, `!cuaca`, `!translate`, `!tts`, `!ssweb`, `!shortlink`, `!tourl`, `!calc`, `!hash`, `!json`, `!dns`, `!uuid`, `!ebase64`, `!dbase64`, `!nulis`, `!alarm`, `!reminder`, `!ziptelestick` |
| **MAKER** | Cloud API | 26 | `!carbon`, `!tweet`, `!fakechat`, `!fakereply`, `!sertifikat`, `!quoteimg`, `!banner`, `!logo`, `!avatar`, `!wanted`, `!triggered`, `!ascii`, `!grayscale`, `!invert`, `!pixel`, `!sepia` |
| **GROUP** | Baileys Only | 101 | `!add`, `!kick`, `!promote`, `!demote`, `!antidelete`, `!antiedit`, `!antilink`, `!antitoxic`, `!antivirtex`, `!antiviewonce`, `!antikudeta`, `!captcha`, `!warn`, `!welcome`, `!goodbye`, `!hidetag`, `!tagall`, `!open`, `!close`, `!mute`, `!absen`, `!vote`, `!proses`, `!done`, `!savekontak` |
| **OWNER** | Dual-Engine | 73 | Cloud (31) + Baileys (42): `!addprem`, `!addlimit`, `!addpoint`, `!createredeem`, `!ban`, `!unban`, `!broadcast`, `!public`, `!self`, `!onlypremium`, `!antideletepc`, `!antideleteself`, `!autoread`, `!autotyping`, `!anticall`, `!readsw`, `!upsw`, `!bcgc`, `!join`, `!leave` |

</details>

---

## Project Structure

```text
spy-wa-bot/
├── Dockerfile                       # Production container (Node 22, FFmpeg, yt-dlp, Prisma + SPA)
├── docker-compose.yml               # Local PostgreSQL 16 (port 5435) + Redis 7 (port 6379)
├── pnpm-workspace.yaml
├── docs/
│   ├── ARCHITECTURE.md              # Monorepo, adapter, and multi-bot architecture
│   └── COMMAND_TRACKER.md           # Full 15-category / 470-command status tracker
├── packages/
│   └── shared/                      # Shared Zod schemas, DTOs, and !menu formatter (@spy/shared)
└── apps/
    ├── bot-api/                     # Fastify 5 Backend, Webhook, Baileys & BullMQ (@spy/bot-api)
    │   ├── prisma/
    │   │   ├── schema.prisma        # BotUser, InventoryItem, UserPet, Guild, ConfessTicket, HostedBot
    │   │   └── seed.ts              # Seeds default BotConfig, RedeemCode & command catalog
    │   └── src/
    │       ├── adapters/            # whatsapp-cloud.ts & baileys.ts (+ simulator.ts)
    │       ├── config/              # Zod env loader (env.ts)
    │       ├── core/                # registry.ts (470 commands) & dispatcher.ts
    │       ├── routes/              # api.ts & webhook.ts
    │       ├── security/            # auth.ts & rate-limiting / HMAC helpers
    │       ├── services/            # baileys-automation-service.ts, hosted-bot-manager.ts, etc.
    │       ├── utils/               # virtex-detector.ts, zip-builder.ts, etc.
    │       ├── workers/             # media-worker.ts, downloader-worker.ts, maker-worker.ts
    │       └── server.ts            # Fastify bootstrap, API routes & static dashboard serving
    └── dashboard/                   # React 19 Admin & Public Showcase Console (@spy/dashboard)
        └── src/
            ├── index.css            # Tailwind CSS v4 + OKLCH design tokens
            ├── components/          # UI primitives, BaileysLinkerCard & HostedBotStudio
            └── routes/              # /, /commands, /bots, /rpg, /users, /simulator, /logs, /settings
```

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20.x` and **Corepack (`pnpm` 10)**
- **Docker & Docker Compose** (optional for local dev; `BOT_STORAGE_MODE=auto` falls back cleanly to in-memory storage when Postgres/Redis are offline)
- **FFmpeg** and **`yt-dlp`** on host `PATH` for audio/video conversion and media downloader jobs

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/Dex-toxicabyss/spy-wa-bot.git
cd spy-wa-bot
corepack pnpm install
```

### 2. Start PostgreSQL & Redis (Optional in `auto` mode)

```bash
docker compose up -d
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` at the repository root and set your credentials:

```bash
cp .env.example .env
```

<details>
<summary><strong>Environment Variable Reference (<code>.env.example</code> / <code>apps/bot-api/src/config/env.ts</code>)</strong></summary>

| Variable | Default / Required | Description |
|---|:---:|---|
| `PORT` / `HOST` | `3001` / `0.0.0.0` | HTTP server port and bind host |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed dashboard origin for local dev |
| `BOT_STORAGE_MODE` | `auto` | `auto` (Postgres+Redis if reachable, memory fallback), `postgres`, or `memory` |
| `DATABASE_URL` | Postgres URI | PostgreSQL connection string (`localhost:5435` in `docker-compose.yml`) |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string for BullMQ, RPG state & 24h Anti-Delete cache |
| `WHATSAPP_ADAPTER` | `cloud` | Active transport adapter: `cloud`, `baileys`, or `both` |
| `BAILEYS_AUTH_DIR` | `baileys_auth` | Persistent session directory for main & hosted Baileys auth state |
| `WHATSAPP_GRAPH_VERSION` | `v21.0` | Meta WhatsApp Graph API version |
| `WHATSAPP_PHONE_NUMBER_ID` | Demo / Your ID | Phone Number ID from Meta Developer Portal |
| `WHATSAPP_ACCESS_TOKEN` | Secret | Permanent System User token for Meta Cloud API |
| `WHATSAPP_VERIFY_TOKEN` | Secret | Custom secret token for `GET /webhook/whatsapp` verification |
| `WHATSAPP_APP_SECRET` | Secret | Meta App Secret for `X-Hub-Signature-256` HMAC validation |
| `WHATSAPP_DRY_RUN` | `true` | Set `false` to dispatch real Cloud API HTTP requests |
| `BOT_NAME` / `BOT_PREFIX` | `SPY` / `!` | Default bot display name and command prefix |
| `BOT_OWNER_NUMBERS` | `6281234567890` | Comma-separated owner WhatsApp numbers without `+` |
| `ADMIN_API_KEY` | Optional | Enables admin auth lock on dashboard mutation & admin REST endpoints |
| `MULTI_BOT_ENABLED` | `true` | Enables `/bots` Multi-Bot Studio (`FREE_MAX_BOTS_PER_USER=3`, `PREMIUM_MAX_BOTS_PER_USER=10`) |
| `GEMINI_API_KEY` | Optional | Optional Gemini API key for `!ai` / `!ask` (deterministic fallback works offline) |
| `VITE_API_BASE_URL` | `http://localhost:3001` | API base URL used by `@spy/dashboard` in local dev |

</details>

### 4. Generate Prisma Client, Push Schema & Seed

```bash
corepack pnpm db:generate
corepack pnpm db:push
corepack pnpm db:seed
```

### 5. Run Development Servers

```bash
# Runs both @spy/bot-api (port 3001) and @spy/dashboard (port 5173)
corepack pnpm dev
```

Open **`http://localhost:5173/simulator`** to test `!menu`, RPG economy, and command toggles without calling Meta APIs, or **`http://localhost:5173/bots`** to spin up a Baileys bot via QR or Pairing Code.

### 6. Connect Meta Cloud API Webhook (Local Tunnel)

```bash
ngrok http 3001
```

In **Meta for Developers → Your App → WhatsApp → Configuration → Webhook**:
1. **Callback URL:** `https://<your-ngrok-domain>/webhook/whatsapp`
2. **Verify Token:** Must match `WHATSAPP_VERIFY_TOKEN` in `.env`
3. Click **Verify and Save**, then subscribe to **`messages`**.

---

## Creating a Command

1. Declare command metadata in `apps/bot-api/src/core/registry.ts` using `makeCloud(category, items)` or `makeBaileys(category, items)`:

```ts
// Inside CLOUD_SPECS / BAILEYS_SPECS in apps/bot-api/src/core/registry.ts
{
  name: 'ping',
  description: 'Cek latensi server dan status adapter aktif.',
  aliases: ['speed'],
  cooldown: 3,
}
```

2. Handle execution in the matching category handler under `apps/bot-api/src/commands/` (`CommandExecutionContext`):

```ts
if (name === 'ping' || name === 'speed') {
  const elapsed = Math.max(1, Date.now() - ctx.startedAtMs);
  const reply = `🏓 *Pong!*\n• Latency: ${elapsed} ms`;
  await ctx.adapter.sendText(ctx.senderPhone, reply, ctx.messageId);
  return reply;
}
```

On startup, `store.initialize([...COMMAND_CATALOG])` syncs new entries automatically into PostgreSQL, `!menu`, and the `/commands` dashboard view.

---

## Testing & Quality Checks

```bash
# Validate Prisma schema
corepack pnpm --filter @spy/bot-api exec node scripts/prisma-with-env.mjs validate

# Build shared, backend, and dashboard packages
corepack pnpm build

# Strict TypeScript type-check across all workspaces
corepack pnpm typecheck

# Lint dashboard with Biome
corepack pnpm lint

# Run all unit & integration tests (@spy/shared node:test + @spy/bot-api Vitest suite)
corepack pnpm test
```

---

## Production Deployment

The root [`Dockerfile`](Dockerfile) builds `@spy/shared`, `@spy/bot-api`, and `@spy/dashboard`, bundles `ffmpeg`, `openssl`, and `yt-dlp`, pushes the Prisma schema on boot, and serves both the Fastify API/webhook and built Dashboard SPA on `PORT` (`3001`).

```bash
# Build production image
docker build -t spy-wa-bot .

# Run with PostgreSQL, Redis, and a persistent volume for Baileys auth state
docker run -d --name spy-wa-bot \
  -p 3001:3001 \
  -v spy_baileys_auth:/data/baileys_auth \
  -e NODE_ENV=production \
  -e BOT_STORAGE_MODE=postgres \
  -e DATABASE_URL="postgresql://..." \
  -e REDIS_URL="redis://..." \
  -e WHATSAPP_ADAPTER=both \
  -e BAILEYS_AUTH_DIR=/data/baileys_auth \
  -e BOT_OWNER_NUMBERS=6281234567890 \
  spy-wa-bot

# Verify health check
curl http://localhost:3001/health
```

### Operational Notes
- **Persistent Baileys Volume:** Always mount a persistent volume at `BAILEYS_AUTH_DIR` (e.g. `/data/baileys_auth`) in Railway/VPS/Docker so WhatsApp Web sessions survive redeploys without re-scanning QR codes.
- **24h Message Cache in Redis:** Keep Redis reachable in production so Anti-Delete (`!antidelete`, `!antideletepc`, `!antideleteself`) and Anti-Edit (`!antiedit`) retain recent message history across container restarts.
- **Admin Console Auth:** Set `ADMIN_API_KEY` in production to lock admin mutations while keeping public showcase routes (`/commands`, `/rpg`, `/bots`) accessible.

---

## Roadmap

- [x] Phase 1: Monorepo scaffold (`@spy/shared`, `@spy/bot-api`, `@spy/dashboard`), Meta Cloud API v21.0 webhook (`X-Hub-Signature-256`), Prisma schema & Dashboard
- [x] Phase 2: Economy, Fun, Ramalan, Search, Anime & Owner suites with `MemoryBotStore` auto-fallback
- [x] Phase 3: Redis `GameEngine` (29 games incl. 8 Max interactive games) & `AnonymousChatService` + `ConfessTicket`
- [x] Phase 4: Async BullMQ workers (`media-worker`, `downloader-worker`, `maker-worker`, 2h `autofarm`)
- [x] Phase 5: RPG/VIP multipliers (`1.0x`/`1.5x`/`2.0x`), atomic `$transaction` locks, Multi-Bot Studio (`FREE` 3 / `PRO`+ 10 bots) & `/rpg` monitor
- [x] Phase 6: Real-time Baileys automation engine (101 Group + 42 Owner commands, `!antidelete`/`!antideleteself`/`!antiedit` 24h Redis cache, multi-vector `!antivirtex`)
- [ ] Built-in payment gateway checkout webhook (QRIS auto-upgrade without manual `!addprem`)

---

## Contributing

Contributions, bug reports, and new command plugins are welcome!

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/add-new-command`)
3. Commit your changes using Conventional Commits (`git commit -m "feat(commands): add new command"`)
4. Push to your branch and open a Pull Request

---

## Security Vulnerabilities

Never commit `.env`, Meta Access Tokens, `baileys_auth` session files, or `ADMIN_API_KEY` secrets. If you discover a security issue, please open a private security advisory on GitHub instead of posting a public issue.

## License

SPY WA Bot is open-sourced software licensed under the [MIT license](LICENSE).

---

<sub>Last updated: December 2026 &bull; Maintained by <a href="https://github.com/Dex-toxicabyss">@Dex-toxicabyss</a></sub>
