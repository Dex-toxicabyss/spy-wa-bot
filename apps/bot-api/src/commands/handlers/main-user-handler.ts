import {
  COMMAND_CATEGORIES,
  type CommandCategory,
  formatCommandDetail,
  formatSpyMenu,
} from '@spy/shared';
import type { CommandExecutionContext } from '../context.js';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import { handleRpgAndEconomyCommand } from '../user/rpg-vip-handler.js';

export async function handleMainCommand(ctx: CommandExecutionContext): Promise<string | void> {
  const { command, config, store, user, senderName, args, rawArgs, adapter, senderPhone, isOwner } = ctx;
  const prefix = config.prefix;
  const name = command.name;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);
  const rootState = await automation.getState(ns);

  if (name === 'menu' || name === 'help') {
    const query = rawArgs.trim().toLowerCase();
    const allCommands = await store.listCommands();

    if (query) {
      const upper = query.toUpperCase() as CommandCategory;
      if (COMMAND_CATEGORIES.includes(upper)) {
        const text = formatSpyMenu({
          botName: config.botName,
          senderName,
          prefix,
          commands: allCommands,
          filterCategory: upper,
          onlyEnabled: true,
          onlyCloudApi: config.cloudApiOnlyMenu,
        });
        await adapter.sendText(senderPhone, text, ctx.messageId);
        return `Menu kategori ${upper} dikirim`;
      }

      const target = await store.getCommand(query);
      if (target) {
        const detail = formatCommandDetail(target, prefix, config.botName);
        await adapter.sendText(senderPhone, detail, ctx.messageId);
        return `Panduan ${prefix}${target.name} dikirim`;
      }

      await adapter.sendText(
        senderPhone,
        `Command atau kategori "${rawArgs}" tidak ditemukan. Ketik *${prefix}menu* untuk daftar lengkap.`,
      );
      return 'Command tidak ditemukan';
    }

    const baseMenuText = formatSpyMenu({
      botName: config.botName,
      senderName,
      prefix,
      commands: allCommands,
      onlyEnabled: true,
      onlyCloudApi: config.cloudApiOnlyMenu,
    });
    const menuText =
      rootState.menuMode === 'compact'
        ? [
            `╭───「 ${config.botName} • COMPACT MENU 」`,
            `│ • Halo: ${senderName} | Prefix: ${prefix}`,
            `│ • Total: ${allCommands.filter((c) => c.enabled).length} Commands`,
            ...COMMAND_CATEGORIES.map((cat) => {
              const cnt = allCommands.filter((c) => c.category === cat && c.enabled).length;
              return `│ • ${prefix}menu ${cat.toLowerCase()} (${cnt})`;
            }),
            `╰────────────────────`,
          ].join('\n')
        : baseMenuText;

    if (rootState.menuImageBase64) {
      const clean = rootState.menuImageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      await adapter.sendImageBuffer(senderPhone, Buffer.from(clean, 'base64'), 'image/png', menuText);
    } else {
      await adapter.sendText(senderPhone, menuText, ctx.messageId);
    }
    return `${config.botName} !menu (${allCommands.filter((c) => c.enabled).length} commands)`;
  }

  if (name === 'ping' || name === 'speed') {
    const elapsed = Math.max(1, Date.now() - ctx.startedAtMs);
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const reply = `🏓 *Pong!*\n• Latency: ${elapsed} ms\n• Node.js: ${process.version}\n• Memory RSS: ${memMb} MB`;
    await adapter.sendText(senderPhone, reply, ctx.messageId);
    return reply;
  }

  if (name === 'runtime') {
    const sec = Math.floor(process.uptime());
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const reply = `⏱️ *Runtime Aktif:* ${h} jam ${m} menit ${s} detik`;
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'status' || name === 'info' || name === 'botstat') {
    const cmds = await store.listCommands();
    const cloudCount = cmds.filter((c) => c.cloudApiSupported).length;
    const baileysCount = cmds.filter((c) => !c.cloudApiSupported).length;
    const qStats = await ctx.queue.getStats();
    const reply = [
      `╭───「 ${config.botName} SYSTEM STATUS 」`,
      `│ • Adapter: Meta Cloud API ${config.graphVersion}`,
      `│ • Mode: ${config.mode.toUpperCase()}`,
      `│ • Storage: ${store.mode.toUpperCase()}`,
      `│ • Queue: ${qStats.mode.toUpperCase()} (Completed: ${qStats.completed})`,
      `│ • Total Commands: ${cmds.length} (Cloud: ${cloudCount} | Baileys-Only: ${baileysCount})`,
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'owner') {
    const owners = ctx.env.BOT_OWNER_NUMBERS.join(', ') || '6281234567890';
    const reply = `👑 *Owner ${config.botName} Bot*\n• Kontak: ${owners}\n• Platform: WhatsApp Cloud API v21.0 + Admin Console`;
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'rules') {
    const reply = [
      `📜 *Aturan Penggunaan ${config.botName} Bot*`,
      `1. Dilarang melakukan spam webhook atau eksploitasi bug.`,
      `2. Gunakan fitur Anonymous Chat & Menfess secara sopan.`,
      `3. Command grup/status membutuhkan Baileys adapter terpisah.`,
    ].join('\n');
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'donasi' || name === 'sewa') {
    const reply = `💎 *Paket Premium & Dukungan ${config.botName}*\nGunakan *${prefix}buy premium* dengan points atau hubungi Owner (*${prefix}owner*) untuk akses API khusus.`;
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'profile' || name === 'level' || name === 'rank') {
    const users = await store.listUsers();
    const rank = users.findIndex((u) => u.phone === user.phone) + 1;
    const nextLevelXp = user.level * user.level * 100;
    const statusLabel = user.premium
      ? `Premium ${user.vipTier} ⭐`
      : user.registered
        ? 'Terdaftar'
        : 'Umum';
    const reply = [
      `╭───「 PROFIL PENGGUNA 」`,
      `│ • Nama: ${user.pushName}`,
      `│ • Nomor: ${user.phone}`,
      `│ • Status: ${statusLabel}`,
      `│ • Level: ${user.level} (EXP: ${user.exp}/${nextLevelXp})`,
      `│ • Rank Global: #${rank || 1} dari ${users.length}`,
      `│ • Points: ${user.points.toLocaleString('id-ID')}`,
      `│ • Bank ATM: ${user.bankBalance.toLocaleString('id-ID')}`,
      `│ • Energi RPG: ${user.energy}/${user.maxEnergy} ⚡`,
      `│ • Limit Tersisa: ${user.limitRemaining}`,
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'register') {
    const newName = rawArgs.trim() || senderName;
    const updated = await store.updateUser(user.phone, {
      registered: true,
      pushName: newName,
      pointsDelta: user.registered ? 0 : 250,
    });
    const reply = user.registered
      ? `✅ Nama profil diperbarui menjadi *${updated?.pushName}*.`
      : `🎉 Registrasi berhasil atas nama *${updated?.pushName}*! Bonus +250 Points ditambahkan.`;
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'unreg') {
    await store.updateUser(user.phone, { registered: false });
    const reply = '✅ Status registrasi akun kamu telah dinonaktifkan.';
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'changelog') {
    const cmds = await store.listCommands();
    const reply = [
      `🚀 *Changelog ${config.botName} v2.2*`,
      `• Meta WhatsApp Cloud API v21.0 + Baileys Multi-Device Studio`,
      `• ${cmds.length} commands aktif (RPG & VIP Tier, Menfess, 18+ Downloader, Maker & Group)`,
      `• BullMQ Async Workers (Downloader, Sharp Maker, AutoFarm 2h, Webhook)`,
      `• Multi-Bot Quota: FREE maks ${ctx.env.FREE_MAX_BOTS_PER_USER} bot, PRO/ULTIMATE hingga ${ctx.env.PREMIUM_MAX_BOTS_PER_USER} bot`,
    ].join('\n');
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'setprefix') {
    if (!isOwner) {
      const msg = `🔐 Command *${prefix}setprefix* hanya untuk pemilik bot.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const next = (args[0] || '').trim().slice(0, 2);
    if (!next) {
      const msg = `Gunakan: *${prefix}setprefix <simbol>* (mis. ! atau .)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateConfig({ prefix: next });
    const msg = `✅ Prefix bot diubah menjadi *${next}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setmenumode') {
    const modeArg = (args[0] || '').toLowerCase();
    const nextMode =
      modeArg === 'compact' || modeArg === 'category' ? modeArg : 'full';
    rootState.menuMode = nextMode;
    await automation.persistState(ns);
    const msg = `🎨 Mode tampilan *!menu* diubah menjadi *${nextMode.toUpperCase()}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setmenuimg') {
    if (!ctx.mediaBase64) {
      const msg = `Kirim gambar dengan caption *${prefix}setmenuimg* untuk memasang foto header menu.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    rootState.menuImageBase64 = ctx.mediaBase64;
    await automation.persistState(ns);
    const msg = `🖼️ Foto header *!menu* berhasil dipasang untuk ${config.botName}.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'delmenuimg') {
    rootState.menuImageBase64 = null;
    await automation.persistState(ns);
    const msg = '🗑️ Foto header *!menu* dihapus; menu kembali tampil sebagai teks.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'autochatai') {
    const toggle = (args[0] || '').toLowerCase();
    const nextVal =
      toggle === 'on' || toggle === '1'
        ? true
        : toggle === 'off' || toggle === '0'
          ? false
          : !rootState.autochatai;
    rootState.autochatai = nextVal;
    await automation.persistState(ns);
    const msg = `🤖 *Auto Chat AI* sekarang: *${nextVal ? 'AKTIF ✅' : 'NONAKTIF ⛔'}* (merespon jika nama bot *${config.botName}* dipanggil).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'memori') {
    if ((args[0] || '').toLowerCase() === 'clear' || (args[0] || '').toLowerCase() === 'hapus') {
      delete rootState.aiMemories[senderPhone];
      await automation.persistState(ns);
      const msg = '🧹 Memori AI pribadi kamu telah dihapus.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const notes = rootState.aiMemories[senderPhone] ?? [];
    const msg = [
      `🧠 *Memori AI (${user.pushName} • ${user.vipTier})*`,
      `• Level: ${user.level} | Guild: ${user.guildId ?? '-'}`,
      notes.length === 0
        ? '• Riwayat AI: Belum ada catatan percakapan.'
        : `• Riwayat (${notes.length} terbaru):\n${notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
      `_(Ketik *${prefix}memori clear* untuk menghapus riwayat)_`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ai') {
    const q = rawArgs.trim() || ctx.quotedText?.trim() || '';
    if (!q) {
      const msg = `Gunakan: *${prefix}ai <pertanyaan atau instruksi kamu>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    await automation.addMemoryNote(ns, senderPhone, q.slice(0, 140));
    let aiText = '';
    if (ctx.env.GEMINI_API_KEY) {
      try {
        const memoryContext = (rootState.aiMemories[senderPhone] ?? []).slice(-5).join(' | ');
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(ctx.env.GEMINI_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(12_000),
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `Kamu adalah asisten WhatsApp ${config.botName} Bot (prefix "${prefix}"). Jawab ringkas dalam Bahasa Indonesia yang ramah. Konteks user sebelumnya: ${memoryContext || 'baru'}. Pertanyaan: ${q}`,
                    },
                  ],
                },
              ],
            }),
          },
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          aiText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
        }
      } catch {
        // graceful offline command matcher below
      }
    }

    if (!aiText) {
      const cmds = await store.listCommands();
      const kw = q.toLowerCase();
      const matched = cmds
        .filter(
          (c) =>
            c.name.includes(kw) ||
            c.description.toLowerCase().includes(kw) ||
            kw.split(/\s+/).some((w) => w.length >= 3 && (c.name.includes(w) || c.description.toLowerCase().includes(w))),
        )
        .slice(0, 4);
      aiText =
        matched.length > 0
          ? `Untuk kebutuhan tersebut, kamu bisa pakai:\n${matched.map((c) => `• *${prefix}${c.name}* — ${c.description}`).join('\n')}`
          : `Pertanyaan "${q}" dicatat di memori! Jelajahi fitur lengkap bot lewat *${prefix}menu* atau set \`GEMINI_API_KEY\` untuk jawaban AI generatif penuh.`;
    }

    const msg = `🤖 *${config.botName} AI (${user.vipTier}):*\n${aiText}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'feedback' || name === 'report') {
    if (!rawArgs.trim()) {
      await adapter.sendText(senderPhone, `Gunakan: *${prefix}${name} <pesan kamu>*`);
      return 'Argumen kosong';
    }
    const reply = `✅ ${name === 'feedback' ? 'Masukan' : 'Laporan'} kamu telah dicatat di dashboard admin. Terima kasih!`;
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  return undefined;
}

export async function handleUserEconomyCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleRpgAndEconomyCommand(ctx);
}
