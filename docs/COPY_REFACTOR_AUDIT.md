# SPY WA Bot — UX Micro-Copy, Guardrails & Metadata Refactor Audit

Generated before refactoring code in `apps/bot-api` and `packages/shared` + `apps/dashboard`.

---

## 1. Active Dynamic Prefix Mechanism

- **Database & Runtime Config**: `BotConfig.prefix` in `apps/bot-api/prisma/schema.prisma` (and `BotConfigDto.prefix` in `@spy/shared`), defaulting to `'!'` and mutable at runtime via `{prefix}setprefix <symbol>` or `PATCH /api/settings` (and per hosted bot via `HostedBot.prefix`).
- **Dispatcher Flow**: `apps/bot-api/src/core/dispatcher.ts` reads `config.prefix` from the active store (`PrismaBotStore` / `MemoryBotStore` / hosted override) and constructs `CommandExecutionContext` (`apps/bot-api/src/commands/context.ts`).
- **Context Contract**: We expose convenience `ctx.prefix` (`string`, populated with `config.prefix`) alongside `ctx.config.prefix` so every handler, service, and worker interpolates `${prefix}` dynamically rather than hardcoding `!` or `/`.
- **Catalog & Seed Metadata**: `apps/bot-api/src/core/registry.ts` uses `{prefix}` inside `usage` and `example` fields; `descriptions` mentioning commands (e.g., `setmenumode`, `setmenuimg`, `knowledge-base.ts`, `seed.ts`) must avoid hardcoded `!cmd` and either stay prefix-agnostic or interpolate `${prefix}`.

---

## 2. Inventory of All Code & Copy Files

### Core & Design System
- `apps/bot-api/src/core/formatter.ts` — **[NEW]** Single source of truth for WhatsApp micro-copy (`spyCard`, `spyUsageError`, `spyCooldownError`, `spyPaywall`, `spyConfirmCard`, `spyEmptyList`, `progressBar`, `formatNumber`, `formatWibTime`, plus shared 30s two-step confirmation guard).
- `apps/bot-api/src/core/dispatcher.ts` — Prefix parsing, global/group access guards, cooldown/paywall/limit checks, level-up notice, error fallback, and `NON_COMMAND` / empty returns.
- `apps/bot-api/src/core/registry.ts` — 470 commands across 15 categories; upgrade `buy` alias to include `'upgrade'` so `${prefix}upgrade` in `spyPaywall` works seamlessly; remove hardcoded `!menu` from `setmenumode` & `setmenuimg` descriptions; enrich `usage`/`example` metadata across categories where helpful.
- `apps/bot-api/src/commands/context.ts` — Add `prefix?: string` to `CommandExecutionContext` and `prefix?: string` to `DownloadJobInput`.

### Command Handlers (`apps/bot-api/src/commands/**`)
1. `apps/bot-api/src/commands/handlers/main-user-handler.ts` (`MAIN`: `menu`, `allmenu`, `menu <cmd>`, `ping`, `runtime`, `status`, `info`, `botstat`, `owner`, `rules`, `donasi`, `sewa`, `register`, `unreg`, `profile`, `setname`, `setumur`, `setmenumode`, `setmenuimg`, `delmenuimg`, `ceksn`, `feedback`, `report`, plus alias delegator `handleUserEconomyCommand`)
2. `apps/bot-api/src/commands/user/rpg-vip-handler.ts` (`USER` & VIP/RPG: `daily`, `weekly`, `vipdaily`, `limit`, `cekpremium`, `shop`, `vipshop`, `buy`/`upgrade`, `sell`, `redeem`, `inventory`, `transfer`, `balance`, `atm`, `deposit`, `withdraw`, `leaderboard`, `hidetop`, `unhidetop`, `work`, `mine`, `fish`, `hunt`, `adventure`, `dungeon`, `repair`, `crypto`, `gacha`, `pet`, `feedpet`, `guild`, `duel`, `autofarm`, `profile`/`me`)
3. `apps/bot-api/src/commands/handlers/fun-ramalan-handler.ts` (`FUN` & `RAMALAN`: vowel transforms `halah`/`heleh`/`hilih`/`holoh`/`huluh`, `alay`, `reverse`, `truth`, `dare`, `pantun`, `quote`, `bucin`, `faktaunik`, `cekkhodam`, `siapakah`, `apakah`, `kapankah`, `rate`, `jodoh`, `weton`, `zodiak`, `shio`, `artinama`, `tafsirmimpi`, `suit`/`rps`, `spin`, `pickrandom`)
4. `apps/bot-api/src/commands/handlers/game-anon-handler.ts` (`GAME` & `ANONYMOUS`: `tebakkata`, `tebakgambar`, `caklontong`, `susunkata`, `siapaku`, `tebakbendera`, `tebakkimia`, `tebaklirik`, `family100`, `math`, `suit`, `tictactoe`, `akinator`, `sambungkata`, `ulartangga`, `uno`, `undercover`, `werewolf`, `hint`, `nyerah`, `coinflip`, `dice`, `start`, `next`, `stop`, `sendprofile`, `setgender`, `reportanon`)
5. `apps/bot-api/src/commands/anonymous/confess-handler.ts` (`ANONYMOUS` Cloud Confess/Menfess: `confess`, `menfess`, `confessmedia`, `confessblock`, `confessunblock`, `confessstatus`, `balas`, `tolak`, `terima`, `historyconfess`)
6. `apps/bot-api/src/commands/handlers/search-anime-downloader-handler.ts` (`SEARCH` & `ANIME`: `wiki`, `wikipedia`, `jadwalsholat`, `sholat`, `alquran`, `surah`, `gempa`, `cuaca`, `ip`, `github`, `lirik`, `kbbi`, `translate`, `cuaca`, `waifu`, `husbu`, `neko`, `shinobu`, `megumin`, `anime`, `manga`, `character`, `quotesanime`, `jadwalanime`, etc.)
7. `apps/bot-api/src/commands/downloader/downloader-handler.ts` (`DOWNLOADER`: `ytmp3`, `ytmp4`, `ytmp4hd`, `play`, `ytsearch`, `tiktok`, `tt`, `ig`, `igdl`, `igcarousel`, `igstory`, `fb`, `twitter`, `threads`, `spotify`, `pinterest`, `mediafire`, `gdrive`, `apk`, etc.)
8. `apps/bot-api/src/commands/maker/maker-handler.ts` (`MAKER`: `fakereply`, `carbon`, `tweet`, `fakechat`, `sertifikat`, `wanted`, `triggered`, `grayscale`, `invert`, `pixel`, `sepia`, `ascii`, `banner`, `logo`, `avatar`, `quoteimg`, `ephoto`, `textpro`, `fakech`, `fakeml`, `fakestoryig`, `hartatahta`, `iqc`, `iqcimage`, `iqcpink`, `tiktokqc`)
9. `apps/bot-api/src/commands/handlers/media-tools-maker-owner-handler.ts` (`STICKER`, `MEDIA`, basic `TOOLS`, `OWNER`: `sticker`, `brat`, `qc`, `ttp`, `attp`, `smeme`, `setwm`, `resetwm`, audio filters, `topdf`, `calc`, `hash`, `uuid`, `json`, `dns`, `addlimit`, `dellimit`, `resetlimit`, `addprem`, `delprem`, `addpoint`, `delpoint`, `resetpoint`, `addexp`, `delexp`, `addlevel`, `dellevel`, `resetlevel`, `ban`, `unban`, `listpremium`, `listban`, `addredeem`, `delredeem`, `listredeem`, `setprefix`, `setmode`, `maintenance`, `addrespon`, `delrespon`, `resetrespon`, `listrespon`, `broadcast`, `createbutton`, etc.)
10. `apps/bot-api/src/commands/tools/advanced-tools-handler.ts` (PRO/Cloud `TOOLS`: `ai`, `chatgpt`, `gpt`, `memori`, `resetmemori`, `removebg`, `snobg`, `alarm`, `delalarm`, `disablealarm`, `enablealarm`, `resetalarm`, `reminder`, `delreminder`, `resetreminder`, `listjadwal`, `ptvtovideo`, `toptv`, `readviewonce`, `toviewonce`, `ziptelestick`, `toimg`, `tourl`, `ssweb`, `qr`, `barcode`, etc.)
11. `apps/bot-api/src/commands/group/group-commands.ts` (`GROUP` Baileys-only: `kick`, `add`, `promote`, `demote`, `tagall`, `hidetag`, `totag`, `linkgc`, `revoke`, `setnamegc`, `setdesc`, `setppgc`, `antilink`, `antitoxic`, `antibadword`, `addbadword`, `delbadword`, `antispam`, `antisticker`, `antitagall`, `antitagsw`, `antiviewonce`, `antivirtex`, `antiwame`, `antibot`, `antikudeta`, `whitelistkudeta`, `welcome`, `goodbye`, `setwelcome`, `setbye`, `mute`, `unmute`, `open`, `close`, `warn`, `unwarn`, `listwarn`, `setmaxwarn`, `delete`, `pin`, `unpin`, `poll`, `afk`, `cekadmin`, `infogc`, `absen`, `mulaiabsen`, `cekabsen`, `delabsen`, `tagbelumabsen`, `vote`, `upvote`, `downvote`, `delvote`, `proses`, `done`, `batal`, `rekap`, `addlist`, `dellist`, `resetlist`, `list`, `settag`, `deltag`, `listtag`, `ultah`, `setultah`, `delultah`, `totalpesan`, `resettotalpesan`, `kickme`, `ceksewa`, `savekontak`, etc.)
12. `apps/bot-api/src/commands/handlers/group-baileys-handler.ts` (Router wrapper for `GROUP` & Baileys-only `OWNER` commands)
13. `apps/bot-api/src/commands/owner/baileys-owner-commands.ts` (`OWNER` Baileys self-bot/ops: `join`, `leave`, `leavenosewa`, `clearchat`, `block`, `unblock`, `listblock`, `blacklistglobal`, `listgc`, `addsewa`, `delsewa`, `listsewa`, `antidelete`, `antideletepc`, `antideleteself`, `antiedit`, `antieditpc`, `autoread`, `anticall`, `readsw`, `layani`, `unlayani`, `onlygroup`, `onlyindo`, `pconlyprem`, `modesewa`, etc.)

### Services, Workers, Adapters, Data & Seed
- `apps/bot-api/src/services/game-engine.ts` — Hardcoded `*!hint*` / `*!nyerah*` (line 231) + generic feedback.
- `apps/bot-api/src/services/interactive-games.ts` — Hardcoded `*!ttt*` (line 223) + **invalid `**${guess.name}**` Markdown** (line 261!).
- `apps/bot-api/src/services/autofarm-service.ts` — Status toggle copy.
- `apps/bot-api/src/services/anonymous-chat.ts` — Match relay copy (`💬 *[Anon]*:`).
- `apps/bot-api/src/workers/downloader-worker.ts` — Hardcoded `*!${platform}*` (line 136) + generic `"Gagal..."` phrasing.
- `apps/bot-api/src/workers/media-worker.ts` — Hardcoded `*!${data.commandName}*` (lines 120, 150, 159, 169).
- `apps/bot-api/src/adapters/baileys.ts` — Anti-Delete, Anti-Edit, Backup Self-Delete, Anti View-Once diagnostics, Captcha, Moderation Warn/Kick, Promote/Demote/Anti-Kudeta alerts (must use 22-char dividers where boxed, zero `**`, zero banned bare phrases, while preserving test-verified substrings).
- `apps/bot-api/src/data/knowledge-base.ts` — Hardcoded `!mine`, `!fish`, `!hunt`, `!dungeon`, `!adventure`, `!work`, `!gacha`, `!atm`.
- `apps/bot-api/prisma/seed.ts` & `apps/bot-api/src/store/memory-store.ts` — Seed auto-respon `!menu` copy & log previews.
- `apps/bot-api/src/routes/api.ts` — Broadcast prefix/card parity & `/api/commands` exposing `activePrefix`.
- `packages/shared/src/categories.ts` & `apps/dashboard/src/**` — Remove stale hardcoded `!` assumptions where live `prefix` applies (`commands.tsx`, `rpg.tsx`, `users.tsx`, `simulator.tsx`, `settings.tsx`).

---

## 3. Initial Audit Findings

1. **Invalid WhatsApp Markdown**:
   - `apps/bot-api/src/services/interactive-games.ts:261`: `**${guess.name}**` renders literal double asterisks in WhatsApp; must change to `*${guess.name}*`.
2. **Hardcoded Prefixes (`!`)**:
   - `dispatcher.ts:295` (`*!layani*`)
   - `maker-handler.ts:30` (`*!${command.name}*`)
   - `game-anon-handler.ts:122` (`*!confess unblock*`)
   - `fun-ramalan-handler.ts:30-32` (`!brat`, `!hilih`, `!transfer`)
   - `search-anime-downloader-handler.ts:214, 228, 289` (`*!${name}*`, `*!jadwalanime monday*`)
   - `main-user-handler.ts:81, 228, 241, 249` (`!menu`)
   - `media-tools-maker-owner-handler.ts:114, 119, 157, 299, 580` (`*!${name}*`, `!menu`, `!daily`)
   - `advanced-tools-handler.ts:448` (`*!${name}*`)
   - `group-commands.ts:515` (`*!${name}*`)
   - `baileys-owner-commands.ts:239` (`*!blacklistglobal add 628xxx*`)
   - `game-engine.ts:231` (`*!hint*`, `*!nyerah*`)
   - `interactive-games.ts:223` (`*!ttt*`)
   - `downloader-worker.ts:136` (`*!${platform}*`)
   - `media-worker.ts:120, 150, 159, 169` (`*!${data.commandName}*`)
   - `registry.ts:106-107` (`!menu`)
   - `knowledge-base.ts:10-15, 221` (`!mine` etc.)
   - `seed.ts:26`, `memory-store.ts:219`, `categories.ts:35` (`!menu`)
3. **Old Box Width (20-char `────────────────────`) & Unstructured Replies**:
   - Present in `main-user-handler.ts`, `rpg-vip-handler.ts`, `game-anon-handler.ts`, etc. Must standardize to exact 22-char `──────────────────────` via `spyCard` across all command outputs (preserving `packages/shared/src/menu-formatter.ts` backward compatibility for `registry.test.ts` & `menu-formatter.test.ts`).
4. **Missing Two-Step `--confirm` (30s TTL) Guards** on Destructive / High Ban-Risk Commands:
   - `resetlimit`, `resetpoint`, `resetlevel`, `resetrespon`, `resetanonymous`, `resetmemori`, `resetalarm`, `resetreminder`, `resetlist`, `resettotalpesan`, `resetwm`, `unreg`, `unwarn all`, `leavenosewa`, `leave`, `clearchat`, `ban`, `block`, `kickme`, `broadcast` (when targeting mass users).

---

## 4. Systematic Refactor Checklist

- [x] **Phase 1 — Design System (`core/formatter.ts` & `context.ts`)**: Export all 9 helpers + 30s `--confirm` guard (`22-char` dividers, `Asia/Jakarta` WIB, `id-ID` numbers, zero `**`, zero banned generic words).
- [x] **Phase 2 — Core Dispatcher, Engines, Workers & Baileys Alerts**: `dispatcher.ts`, `game-engine.ts`, `autofarm-service.ts`, `anonymous-chat.ts`, `downloader-worker.ts`, `media-worker.ts`, `baileys.ts`.
- [x] **Phase 3 — Cloud Public Handlers (`anonymous`, `downloader`, `maker`, `main-user`, `fun-ramalan`, `game-anon`, `interactive-games`)**.
- [x] **Phase 4 — Search/Anime, Tools, Media & Owner (`search-anime-downloader-handler.ts`, `media-tools-maker-owner-handler.ts`, `tools/advanced-tools-handler.ts`)**.
- [x] **Phase 5 — RPG Economy & VIP (`user/rpg-vip-handler.ts`)**: Gold-standard `profile`/`me`, `upgrade` alias flow, `spyPaywall`, `spyEmptyList`, `progressBar`, `formatNumber`.
- [x] **Phase 6 — Baileys Group & Owner (`group/group-commands.ts`, `owner/baileys-owner-commands.ts`)**: `--confirm` guards, `spyUsageError`, `spyEmptyList`, `formatWibTime`.
- [x] **Phase 7 — Metadata & Dashboard Sync**: `registry.ts`, `knowledge-base.ts`, `seed.ts`, `memory-store.ts`, `routes/api.ts`, `packages/shared`, `apps/dashboard/src`.
- [x] **Phase 8 — Tests & Final Verification**: New copy/formatter/confirm tests + full `prisma validate`, `build`, `typecheck`, `lint`, `test` + grep verification.
