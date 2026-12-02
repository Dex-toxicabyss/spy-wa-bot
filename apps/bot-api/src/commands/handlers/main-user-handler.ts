import {
  COMMAND_CATEGORIES,
  type CommandCategory,
  formatCommandDetail,
  formatSpyMenu,
} from '@spy/shared';
import { CRYPTO_PRICES, SHOP_ITEMS } from '../../data/knowledge-base.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleMainCommand(ctx: CommandExecutionContext): Promise<string | void> {
  const { command, config, store, user, senderName, rawArgs, adapter, senderPhone } = ctx;
  const prefix = config.prefix;
  const name = command.name;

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

    const menuText = formatSpyMenu({
      botName: config.botName,
      senderName,
      prefix,
      commands: allCommands,
      onlyEnabled: true,
      onlyCloudApi: config.cloudApiOnlyMenu,
    });
    await adapter.sendText(senderPhone, menuText, ctx.messageId);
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
    const reply = [
      `╭───「 PROFIL PENGGUNA 」`,
      `│ • Nama: ${user.pushName}`,
      `│ • Nomor: ${user.phone}`,
      `│ • Status: ${user.premium ? 'Premium ⭐' : user.registered ? 'Terdaftar' : 'Umum'}`,
      `│ • Level: ${user.level} (EXP: ${user.exp}/${nextLevelXp})`,
      `│ • Rank Global: #${rank || 1} dari ${users.length}`,
      `│ • Points: ${user.points.toLocaleString('id-ID')}`,
      `│ • Bank ATM: ${user.bankBalance.toLocaleString('id-ID')}`,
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
    const reply = [
      `🚀 *Changelog ${config.botName} v2.1*`,
      `• Meta WhatsApp Cloud API v21.0 + HMAC SHA-256 verification`,
      `• 301 command terstruktur dalam 15 kategori`,
      `• BullMQ Async Media Worker (sharp WebP, bwip-js, pdfkit, qrcode)`,
      `• Game Engine & Anonymous Chat berbasis Redis`,
    ].join('\n');
    await adapter.sendText(senderPhone, reply);
    return reply;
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
  const { command, config, store, user, args, rawArgs, adapter, senderPhone } = ctx;
  const prefix = config.prefix;
  const name = command.name;

  if (name === 'daily') {
    const now = Date.now();
    if (user.lastDailyAt) {
      const elapsed = now - new Date(user.lastDailyAt).getTime();
      const cooldownMs = 24 * 60 * 60 * 1000;
      if (elapsed < cooldownMs) {
        const remHours = Math.ceil((cooldownMs - elapsed) / (60 * 60 * 1000));
        const msg = `⏳ Kamu sudah klaim *!daily* hari ini. Tunggu sekitar *${remHours} jam* lagi.`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    const rewardPts = config.defaultDailyPoints;
    const rewardLim = config.defaultDailyLimit;
    const updated = await store.updateUser(user.phone, {
      pointsDelta: rewardPts,
      limitRemaining: user.limitRemaining + rewardLim,
      exp: user.exp + 50,
      lastDailyAt: new Date(now).toISOString(),
    });
    const msg = `🎁 *Daily Claim Berhasil!*\n• +${rewardPts} Points (Total: ${updated?.points})\n• +${rewardLim} Limit (Total: ${updated?.limitRemaining})\n• +50 EXP`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'weekly') {
    const now = Date.now();
    if (user.lastWeeklyAt && now - new Date(user.lastWeeklyAt).getTime() < 7 * 86_400_000) {
      const msg = '⏳ Bonus mingguan *!weekly* sudah diklaim minggu ini.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateUser(user.phone, {
      pointsDelta: 2500,
      limitRemaining: user.limitRemaining + 30,
      exp: user.exp + 200,
      lastWeeklyAt: new Date(now).toISOString(),
    });
    const msg = '🎉 *Weekly Claim Berhasil!* +2.500 Points, +30 Limit, +200 EXP.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'limit') {
    const msg = `⚡ Sisa Limit kamu: *${user.limitRemaining}* (Status: ${user.premium ? 'Premium ⭐' : 'Reguler'}).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekpremium') {
    const expStr = user.premiumExpiredAt
      ? new Date(user.premiumExpiredAt).toLocaleDateString('id-ID')
      : 'Tidak terbatas';
    const msg = user.premium
      ? `⭐ Akun *${user.pushName}* berstatus *PREMIUM* (Aktif hingga: ${expStr}).`
      : `ℹ️ Akun kamu masih Reguler. Ketik *${prefix}buy premium* (5.000 Points) untuk upgrade!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'shop') {
    const lines = [
      `╭───「 SPY SHOP 」`,
      `│ • limit — 50 Points / 1 Limit`,
      `│ • premium — 5.000 Points (30 hari)`,
      ...SHOP_ITEMS.map((i) => `│ • ${i.id} — ${i.buyPrice} Points (${i.description})`),
      `╰────────────────────`,
      `Gunakan: *${prefix}buy <item> [jumlah]*`,
    ].join('\n');
    await adapter.sendText(senderPhone, lines);
    return 'Katalog shop dikirim';
  }

  if (name === 'buy') {
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);
    if (!itemId) {
      const msg = `Gunakan: *${prefix}buy <limit|premium|item_id> [jumlah]*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (itemId === 'limit') {
      const cost = 50 * qty;
      if (user.points < cost) {
        const msg = `❌ Points tidak cukup. Butuh *${cost}* Points, saldo kamu *${user.points}*.`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const updated = await store.updateUser(user.phone, {
        points: user.points - cost,
        limitRemaining: user.limitRemaining + qty,
      });
      const msg = `✅ Berhasil membeli *+${qty} Limit* seharga *${cost} Points*! Sisa Limit: ${updated?.limitRemaining}.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (itemId === 'premium') {
      const cost = 5000 * qty;
      if (user.points < cost) {
        const msg = `❌ Points tidak cukup. Butuh *${cost}* Points untuk Premium ${30 * qty} hari.`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const expires = new Date(Date.now() + 30 * qty * 86_400_000).toISOString();
      await store.updateUser(user.phone, {
        points: user.points - cost,
        premium: true,
        premiumExpiredAt: expires,
      });
      const msg = `⭐ Selamat! Status *PREMIUM* aktif selama *${30 * qty} hari*!`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      const msg = `❌ Item "${itemId}" tidak ada di *${prefix}shop*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const cost = item.buyPrice * qty;
    if (user.points < cost) {
      const msg = `❌ Points tidak cukup (Butuh ${cost}, saldo ${user.points}).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const inv = { ...user.inventory, [item.id]: (user.inventory[item.id] ?? 0) + qty };
    await store.updateUser(user.phone, { points: user.points - cost, inventory: inv });
    const msg = `✅ Berhasil membeli *${qty}x ${item.name}* seharga *${cost} Points*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'sell') {
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);
    const owned = user.inventory[itemId] ?? 0;
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item || owned < qty) {
      const msg = `❌ Kamu tidak memiliki ${qty}x ${itemId} di inventaris.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const earn = item.sellPrice * qty;
    const inv = { ...user.inventory, [itemId]: owned - qty };
    if (inv[itemId] === 0) delete inv[itemId];
    await store.updateUser(user.phone, { pointsDelta: earn, inventory: inv });
    const msg = `💰 Berhasil menjual *${qty}x ${item.name}* senilai *+${earn} Points*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'redeem') {
    const code = args[0]?.trim();
    if (!code) {
      const msg = `Gunakan: *${prefix}redeem <kode_promo>* (contoh: *${prefix}redeem SPYLAUNCH2026*)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.redeemCode(user.phone, code);
    if (!res.ok) {
      const msg = `❌ Gagal redeem: ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = [
      `🎉 *Redeem Kode ${code.toUpperCase()} Berhasil!*`,
      `• +${res.rewardPoints} Points`,
      `• +${res.rewardLimit} Limit`,
      res.rewardPremiumDays ? `• +${res.rewardPremiumDays} Hari Premium ⭐` : '',
    ]
      .filter(Boolean)
      .join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'transfer') {
    const target = (args[0] || '').replace(/\D/g, '');
    const amount = Number.parseInt(args[1] || '0', 10);
    if (!target || !Number.isFinite(amount) || amount <= 0) {
      const msg = `Gunakan: *${prefix}transfer <nomor_wa> <jumlah>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.transferPoints(user.phone, target, amount);
    const msg = res.ok
      ? `✅ Transfer *${amount} Points* ke *${target}* berhasil! Sisa Points: ${res.from?.points}.`
      : `❌ Transfer gagal: ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'leaderboard' || name === 'toplocal') {
    const all = (await store.listUsers()).filter((u) => !u.hideLeaderboard);
    const top = all.slice(0, 10);
    const title = name === 'toplocal' ? 'TOP LOCAL AKTIF' : 'GLOBAL LEADERBOARD';
    const lines = [
      `╭───「 ${title} 」`,
      ...top.map(
        (u, idx) =>
          `│ ${idx + 1}. ${u.pushName} — ${(u.points + u.bankBalance).toLocaleString('id-ID')} pts (Lv.${u.level})`,
      ),
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(senderPhone, lines);
    return `${title} dikirim`;
  }

  if (name === 'hidetop') {
    const flag = rawArgs.trim().toLowerCase();
    const next = flag === 'off' ? false : flag === 'on' ? true : !user.hideLeaderboard;
    await store.updateUser(user.phone, { hideLeaderboard: next });
    const msg = `🔒 Privasi Leaderboard: *${next ? 'TERSEMBUNYI' : 'TERLIHAT'}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balance' || name === 'atm') {
    const msg = [
      `💳 *Dompet & ATM ${user.pushName}*`,
      `• Dompet: ${user.points.toLocaleString('id-ID')} Points`,
      `• Bank ATM: ${user.bankBalance.toLocaleString('id-ID')} Points`,
      `• Total Kekayaan: ${(user.points + user.bankBalance).toLocaleString('id-ID')} Points`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'deposit' || name === 'withdraw') {
    const isDep = name === 'deposit';
    const maxAmt = isDep ? user.points : user.bankBalance;
    const raw = (args[0] || '').toLowerCase();
    const amount = raw === 'all' ? maxAmt : Number.parseInt(raw, 10);
    if (!Number.isFinite(amount) || amount <= 0 || amount > maxAmt) {
      const msg = `❌ Jumlah tidak valid. Maksimal ${maxAmt.toLocaleString('id-ID')} Points.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateUser(user.phone, {
      points: isDep ? user.points - amount : user.points + amount,
      bankBalance: isDep ? user.bankBalance + amount : user.bankBalance - amount,
    });
    const msg = `🏦 ${isDep ? 'Setoran' : 'Penarikan'} *${amount.toLocaleString('id-ID')} Points* berhasil!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'inventory') {
    const entries = Object.entries(user.inventory).filter(([, qty]) => qty > 0);
    const msg =
      entries.length === 0
        ? `🎒 Tas kamu kosong. Kunjungi *${prefix}shop* untuk membeli perlengkapan!`
        : [
            `🎒 *Inventaris ${user.pushName}*`,
            ...entries.map(([k, v]) => `• ${k}: ${v}x`),
          ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'crypto') {
    const ticker = (args[0] || '').toUpperCase();
    if (ticker && CRYPTO_PRICES[ticker]) {
      const c = CRYPTO_PRICES[ticker]!;
      const msg = `📈 *${c.name} (${ticker})*\n• Harga: $${c.price.toLocaleString('en-US')}\n• Perubahan 24h: ${c.change24h}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = [
      `📊 *Pantauan Pasar Crypto*`,
      ...Object.entries(CRYPTO_PRICES).map(
        ([k, v]) => `• ${k}: $${v.price.toLocaleString('en-US')} (${v.change24h})`,
      ),
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'gacha') {
    if (user.points < 200) {
      const msg = '❌ Butuh 200 Points untuk memutar Gacha!';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const roll = Math.random();
    const bonus = user.inventory.lucky_charm ? 0.1 : 0;
    const reward = roll + bonus > 0.85 ? 800 : roll + bonus > 0.45 ? 300 : 100;
    await store.updateUser(user.phone, { points: user.points - 200 + reward, exp: user.exp + 30 });
    const msg = `🎰 *GACHA!* Kamu membayar 200 Points dan memenangkan *${reward} Points* + 30 EXP!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // RPG actions: work, mine, fish, hunt, adventure
  const baseReward =
    name === 'adventure' ? 280 : name === 'hunt' ? 220 : name === 'mine' ? 210 : 170;
  const pickBonus = name === 'mine' && (user.inventory.pickaxe ?? 0) > 0 ? 75 : 0;
  const rodBonus = name === 'fish' && (user.inventory.fishing_rod ?? 0) > 0 ? 75 : 0;
  const totalEarned = baseReward + pickBonus + rodBonus + Math.floor(Math.random() * 90);
  const inv = { ...user.inventory };
  if (name === 'mine') inv.iron_ore = (inv.iron_ore ?? 0) + 1;

  await store.updateUser(user.phone, {
    pointsDelta: totalEarned,
    exp: user.exp + 40,
    inventory: inv,
  });
  const msg = `⚒️ Aksi *!${name}* selesai! Kamu mendapatkan *+${totalEarned} Points* & *+40 EXP*${name === 'mine' ? ' (+1 Iron Ore)' : ''}.`;
  await adapter.sendText(senderPhone, msg);
  return msg;
}
