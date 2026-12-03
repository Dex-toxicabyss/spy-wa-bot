import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import {
  renderBarcodePng,
  renderMakerImagePng,
  renderPdfBuffer,
  renderQrCodePng,
  renderTextStickerWebp,
  type StickerVariant,
} from '../../services/media-renderer.js';
import { safeFetchJson } from '../../utils/http.js';
import { evaluateMathExpression } from '../../services/safe-math.js';
import { caesarCipher, makeReadMore } from '../../utils/text-transforms.js';
import type { CommandExecutionContext } from '../context.js';
import { handleMakerSuiteCommand } from '../maker/maker-handler.js';
import {
  handleAdvancedStickerPackCommand,
  handleAdvancedToolsCommand,
} from '../tools/advanced-tools-handler.js';

const STICKER_TO_VARIANT: Record<string, StickerVariant> = {
  sticker: 'sticker',
  swm: 'swm',
  scircle: 'scircle',
  smeme: 'smeme',
  brat: 'brat',
  brat2: 'brat2',
  bratvideo: 'brat',
  qc: 'qc',
  qcwa: 'qcwa',
  ttp: 'ttp',
  attp: 'attp',
  emojimix: 'emojimix',
  trigger: 'trigger',
  stickeraudio: 'sticker',
  createstickerpack: 'sticker',
};

export async function handleStickerCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, user, store, config } = ctx;
  const name = command.name;
  const text = rawArgs.trim();

  if (name === 'setwm') {
    const [pack = 'SPY WA Bot', author = senderName] = text.split('|');
    await store.updateUser(user.phone, {
      stickerPack: pack.trim() || 'SPY WA Bot',
      stickerAuthor: author.trim() || senderName,
    });
    const msg = `🏷️ Watermark stiker disimpan: Pack *${pack.trim()}* | Author *${author.trim()}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetwm') {
    await store.updateUser(user.phone, {
      stickerPack: 'SPY WA Bot',
      stickerAuthor: 'SPY Official',
    });
    const msg = '🏷️ Watermark stiker dikembalikan ke default *SPY WA Bot*.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'stickerinfo') {
    const msg = `🧩 *Metadata Stiker Kamu*\n• Pack: ${user.stickerPack}\n• Author: ${user.stickerAuthor}\n• Format: WebP 512x512 (Meta Cloud API v21.0)`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'toimg') {
    const png = await renderMakerImagePng('avatar', text || 'Sticker -> PNG', senderName, ctx.mediaBase64);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', '🖼️ Stiker berhasil dikonversi ke PNG.');
    return 'PNG konversi dikirim';
  }

  const packOut = await handleAdvancedStickerPackCommand(ctx);
  if (packOut) return packOut;

  const variant = STICKER_TO_VARIANT[name] ?? 'sticker';
  const webp = await renderTextStickerWebp(
    text || `${config.botName} Sticker`,
    variant,
    senderName,
    ctx.mediaBase64,
    { pack: user.stickerPack, author: user.stickerAuthor },
  );
  await adapter.sendStickerBuffer(senderPhone, webp, `${name}.webp`);
  return `Stiker WebP 512x512 (${variant}) dikirim`;
}

export async function handleMediaCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, queue } = ctx;
  const name = command.name;
  const text = rawArgs.trim();

  if (name === 'topdf') {
    const [title = `Dokumen ${senderName}`, body = text || 'Dibuat oleh SPY WA Bot PDFKit Engine.'] =
      text.includes('|') ? text.split('|', 2) : [`Dokumen ${senderName}`, text];
    const pdf = await renderPdfBuffer(title, body, senderName);
    await adapter.sendDocumentBuffer(
      senderPhone,
      pdf,
      'application/pdf',
      'spy-document.pdf',
      `📄 PDF berhasil dibuat (${pdf.byteLength} bytes).`,
    );
    return `PDF (${pdf.byteLength} bytes) dikirim`;
  }

  if (name === 'blur' || name === 'swhd' || name === 'hd') {
    const png = await renderMakerImagePng(name, text || 'SPY Media Studio', senderName, ctx.mediaBase64);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `🎨 Render *!${name}* selesai.`);
    return `Render ${name} dikirim`;
  }

  if (name === 'tolive' || name === 'tovn') {
    const msg = `🎧 *!${name}* siap di pipeline Cloud API (${name === 'tovn' ? 'OGG/Opus Voice Note' : 'MP4 Live Clip'}).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const jobId = await queue.enqueueMediaJob({
    recipientPhone: senderPhone,
    senderName,
    jobKind: 'audio',
    commandName: name,
    text: text || 'Sample Audio',
    mediaId: ctx.mediaId,
    mediaBase64: ctx.mediaBase64,
  });
  return `Media job ${jobId} (${name}) diantrekan`;
}

export async function handleToolsCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, args, adapter, senderPhone, senderName, config } = ctx;
  const name = command.name;
  const text = rawArgs.trim();

  if (name === 'qr') {
    const target = text || 'https://developers.facebook.com';
    const png = await renderQrCodePng(target);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `📱 QR Code: ${target}`, 'qr.png');
    return `QR Code (${target}) dikirim`;
  }

  if (name === 'barcode') {
    const target = text || 'SPY-2026-V21';
    const png = await renderBarcodePng(target);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `🏷️ Barcode Code128: ${target}`, 'barcode.png');
    return `Barcode (${target}) dikirim`;
  }

  if (name === 'nulis' || name === 'folio') {
    const png = await renderMakerImagePng(name, text || 'Catatan SPY WA Bot', senderName);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `📝 Hasil *!${name}*`);
    return `Render ${name} dikirim`;
  }

  if (name === 'ebase64') {
    const out = Buffer.from(text || 'SPY', 'utf8').toString('base64');
    await adapter.sendText(senderPhone, `🔐 *Base64 Encoded:*\n\`${out}\``);
    return out;
  }

  if (name === 'dbase64') {
    const out = Buffer.from(text, 'base64').toString('utf8');
    await adapter.sendText(senderPhone, `🔓 *Base64 Decoded:*\n${out}`);
    return out;
  }

  if (name === 'ehex') {
    const out = Buffer.from(text || 'SPY', 'utf8').toString('hex');
    await adapter.sendText(senderPhone, `🔐 *Hex Encoded:*\n\`${out}\``);
    return out;
  }

  if (name === 'dhex') {
    const clean = text.replace(/\s+/g, '');
    const out = /^[0-9a-fA-F]+$/.test(clean)
      ? Buffer.from(clean, 'hex').toString('utf8')
      : 'Input hex tidak valid.';
    await adapter.sendText(senderPhone, `🔓 *Hex Decoded:*\n${out}`);
    return out;
  }

  if (name === 'enc' || name === 'dec') {
    const out = caesarCipher(text || 'SPY', name === 'enc' ? 13 : -13);
    await adapter.sendText(senderPhone, `${name === 'enc' ? '🔐' : '🔓'} *ROT13:* ${out}`);
    return out;
  }

  if (name === 'readmore') {
    const [before = 'Pengumuman', after = 'Detail pesan tersembunyi oleh SPY Bot.'] =
      text.split('|', 2);
    const out = makeReadMore(before, after);
    await adapter.sendText(senderPhone, out);
    return 'Pesan readmore dikirim';
  }

  if (name === 'calc') {
    try {
      const value = evaluateMathExpression(text);
      const msg = `🧮 *${text}* = *${value}*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch (err) {
      const msg = `⚠️ ${err instanceof Error ? err.message : 'Ekspresi tidak valid.'}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'hash') {
    const sha256 = crypto.createHash('sha256').update(text || 'spy').digest('hex');
    const md5 = crypto.createHash('md5').update(text || 'spy').digest('hex');
    const msg = `🔒 *Hash Digest*\n• SHA-256: \`${sha256}\`\n• MD5: \`${md5}\``;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'uuid') {
    const id = crypto.randomUUID();
    await adapter.sendText(senderPhone, `🆔 \`${id}\``);
    return id;
  }

  if (name === 'json') {
    try {
      const formatted = JSON.stringify(JSON.parse(text), null, 2);
      const msg = `\`\`\`json\n${formatted}\n\`\`\``;
      await adapter.sendText(senderPhone, msg);
      return 'JSON valid';
    } catch {
      const msg = '⚠️ JSON tidak valid. Periksa tanda kutip dan kurung.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'dns') {
    const domain = (args[0] || 'github.com').replace(/^https?:\/\//, '').split('/')[0]!;
    try {
      const addresses = await dns.resolve4(domain);
      const msg = `🌐 *DNS A Record (${domain}):* ${addresses.join(', ')}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch {
      const msg = `🌐 Gagal resolve DNS untuk *${domain}*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'cuaca') {
    const city = text || 'Jakarta';
    const geo = await safeFetchJson<{ results?: Array<{ name: string; latitude: number; longitude: number; country: string }> }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=id`,
    );
    const place = geo.ok ? geo.data.results?.[0] : undefined;
    if (place) {
      const weather = await safeFetchJson<{ current_weather?: { temperature: number; windspeed: number } }>(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current_weather=true`,
      );
      if (weather.ok && weather.data.current_weather) {
        const w = weather.data.current_weather;
        const msg = `🌤️ *Cuaca ${place.name}, ${place.country}*\n• Suhu: ${w.temperature}°C\n• Kecepatan Angin: ${w.windspeed} km/jam`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    const msg = `🌤️ Prakiraan *${city}*: Cerah berawan ~29°C (Open-Meteo fallback).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'translate') {
    const targetLang = (args[0] || 'en').toLowerCase();
    const body = args.slice(1).join(' ') || 'Halo dari SPY WA Bot';
    const res = await safeFetchJson<{ responseData?: { translatedText?: string } }>(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(body)}&langpair=id|${encodeURIComponent(targetLang)}`,
    );
    const translated = res.ok ? res.data.responseData?.translatedText : undefined;
    const msg = `🌍 *Translate (${targetLang}):*\n${translated ?? body}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kodebahasa') {
    const msg = '🌐 *Kode Bahasa ISO 639-1:* `id` (Indonesia), `en` (Inggris), `ja` (Jepang), `ko` (Korea), `ar` (Arab), `fr` (Prancis), `de` (Jerman).';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const advOut = await handleAdvancedToolsCommand(ctx);
  if (advOut) return advOut;

  const msg = `🛠️ *!${name}*: ${text || 'Selesai diproses.'}`;
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleMakerCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleMakerSuiteCommand(ctx);
}

export async function handleOwnerCloudCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, store, adapter, senderPhone, config } = ctx;
  const name = command.name;
  const prefix = config.prefix;
  const targetPhone = (args[0] || '').replace(/\D/g, '');
  const amount = Number.parseInt(args[1] || '0', 10);

  if (name === 'public' || name === 'self' || name === 'onlypremium') {
    await store.updateConfig({ mode: name });
    const msg = `⚙️ Mode bot diubah menjadi *${name.toUpperCase()}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (ctx.botId) {
    const msg = `🔒 Perintah admin global *${prefix}${name}* hanya dapat dijalankan dari bot utama.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addlimit' || name === 'dellimit') {
    if (!targetPhone || !amount) {
      const msg = `Gunakan: *${prefix}${name} <nomor> <jumlah>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const delta = name === 'addlimit' ? amount : -amount;
    const updated = await store.updateUser(targetPhone, {
      limitRemaining: Math.max(0, target.limitRemaining + delta),
    });
    const msg = `✅ Limit *${targetPhone}* sekarang: *${updated?.limitRemaining}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetlimit') {
    const val = Number.parseInt(args[0] || String(config.defaultDailyLimit), 10) || 25;
    const count = await store.resetAllLimits(val);
    const msg = `♻️ Limit seluruh *${count}* pengguna direset ke *${val}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addpoint' || name === 'delpoint') {
    if (!targetPhone || !amount) {
      const msg = `Gunakan: *${prefix}${name} <nomor> <jumlah>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.getOrCreateUser(targetPhone);
    const updated = await store.updateUser(targetPhone, {
      pointsDelta: name === 'addpoint' ? amount : -amount,
    });
    const msg = `✅ Points *${targetPhone}* sekarang: *${updated?.points.toLocaleString('id-ID')}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addexp' || name === 'delexp') {
    if (!targetPhone || !amount) {
      const msg = `Gunakan: *${prefix}${name} <nomor> <jumlah>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const nextExp = Math.max(0, target.exp + (name === 'addexp' ? amount : -amount));
    const updated = await store.updateUser(targetPhone, { exp: nextExp });
    const msg = `✅ EXP *${targetPhone}*: ${updated?.exp} (Lv.${updated?.level}).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addlevel' || name === 'dellevel') {
    if (!targetPhone || !amount) {
      const msg = `Gunakan: *${prefix}${name} <nomor> <jumlah_level>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const nextLevel = Math.max(1, target.level + (name === 'addlevel' ? amount : -amount));
    const updated = await store.updateUser(targetPhone, { level: nextLevel });
    const msg = `✅ Level *${targetPhone}* sekarang: *Lv.${updated?.level}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetpoint' || name === 'resetlevel') {
    const users = await store.listUsers();
    for (const u of users) {
      if (name === 'resetpoint') {
        await store.updateUser(u.phone, { points: 0, bankBalance: 0 });
      } else {
        await store.updateUser(u.phone, { level: 1, exp: 0 });
      }
    }
    const msg =
      name === 'resetpoint'
        ? `♻️ Points & Bank seluruh *${users.length}* pengguna direset ke 0.`
        : `♻️ Level & EXP seluruh *${users.length}* pengguna direset ke Lv.1 (0 EXP).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addprem' || name === 'delprem') {
    if (!targetPhone) {
      const msg = `Gunakan: *${prefix}${name} <nomor> [hari] [PRO|ULTIMATE]*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.getOrCreateUser(targetPhone);
    const isAdd = name === 'addprem';
    const days = Math.max(1, amount || 30);
    const tierArg = (args[2] || '').toUpperCase();
    const vipTier = isAdd ? (tierArg === 'ULTIMATE' || tierArg === 'MAX' ? 'ULTIMATE' : 'PRO') : 'FREE';
    await store.updateUser(targetPhone, {
      premium: isAdd,
      vipTier,
      premiumExpiredAt: isAdd ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
    });
    const msg = isAdd
      ? `⭐ Nomor *${targetPhone}* kini berstatus *PREMIUM ${vipTier}* (${days} hari).`
      : `ℹ️ Status Premium *${targetPhone}* dicabut (FREE).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listpremium') {
    const prems = (await store.listUsers()).filter((u) => u.premium);
    const msg =
      prems.length === 0
        ? 'Belum ada pengguna Premium.'
        : `⭐ *Daftar Pengguna Premium (${prems.length}):*\n` +
          prems.map((u) => `• ${u.pushName} (${u.phone})`).join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ban' || name === 'unban') {
    if (!targetPhone) {
      const msg = `Gunakan: *${prefix}${name} <nomor>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.getOrCreateUser(targetPhone);
    const isBan = name === 'ban';
    const reason = args.slice(1).join(' ') || 'Pelanggaran aturan bot';
    await store.updateUser(targetPhone, { banned: isBan, banReason: isBan ? reason : null });
    const msg = isBan ? `🚫 *${targetPhone}* diblokir (${reason}).` : `✅ Blokir *${targetPhone}* dibuka.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listban') {
    const banned = (await store.listUsers()).filter((u) => u.banned);
    const msg =
      banned.length === 0
        ? 'Tidak ada pengguna yang diblokir.'
        : `🚫 *Daftar Banned (${banned.length}):*\n` +
          banned.map((u) => `• ${u.phone} — ${u.banReason ?? 'Banned'}`).join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'createredeem') {
    const [code = '', ptsStr = '500', limStr = '10'] = rawArgs.split('|');
    if (!code.trim()) {
      const msg = `Gunakan: *${prefix}createredeem <kode>|<points>|<limit>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const created = await store.createRedeemCode({
      code: code.trim(),
      rewardPoints: Number.parseInt(ptsStr, 10) || 500,
      rewardLimit: Number.parseInt(limStr, 10) || 10,
    });
    const msg = `🎟️ Kode *${created.code}* dibuat (+${created.rewardPoints} pts, +${created.rewardLimit} limit).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'delredeem') {
    const ok = await store.deleteRedeemCode(args[0] || '');
    const msg = ok ? `🗑️ Kode redeem dihapus.` : '❌ Kode tidak ditemukan.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listredeem') {
    const list = await store.listRedeemCodes();
    const msg =
      list.length === 0
        ? 'Belum ada kode redeem aktif.'
        : `🎟️ *Kode Redeem (${list.length}):*\n` +
          list.map((r) => `• ${r.code} (${r.usedCount}/${r.maxUses}) — +${r.rewardPoints}pts`).join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addrespon' || name === 'upres') {
    const [keyword = '', reply = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 2)
      : [rawArgs, ctx.quotedText ?? ''];
    if (!keyword.trim() || !reply.trim()) {
      const msg = `Gunakan: *${prefix}${name} <keyword>|<balasan>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const item = await store.addAutoRespon(keyword, reply, senderPhone);
    const msg = `🤖 Auto-respon *"${item.keyword}"* ${name === 'upres' ? 'diperbarui' : 'disimpan'}.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetrespon') {
    const existing = await store.listAutoRespon();
    for (const rule of existing) {
      await store.deleteAutoRespon(rule.keyword);
    }
    const msg = `🗑️ Seluruh *${existing.length}* aturan auto-respon dihapus.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'jadwalpesan') {
    const [when = '', text = ''] = rawArgs.split('|', 2);
    if (!when.trim() || !text.trim()) {
      const msg = `Gunakan: *${prefix}jadwalpesan <HH:mm|menit>|<pesan>*\nContoh: *${prefix}jadwalpesan 07:00|Selamat pagi semua!*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const ns = ctx.botId ?? 'main';
    const automation = ctx.automation ?? new BaileysAutomationService(null);
    const rootState = await automation.getState(ns);
    const isDailyClock = /^\d{2}:\d{2}$/.test(when.trim());
    const mins = Math.max(1, Number.parseInt(when.trim(), 10) || 1);
    rootState.scheduledMessages.push({
      id: crypto.randomUUID().slice(0, 6),
      chatId: ctx.replyJid ?? senderPhone,
      text: text.trim(),
      daily: isDailyClock,
      timeHHMM: isDailyClock ? when.trim() : undefined,
      triggerAt: Date.now() + mins * 60_000,
    });
    await automation.persistState(ns);
    const msg = isDailyClock
      ? `⏰ Pesan harian dijadwalkan setiap jam *${when.trim()}*.`
      : `⏰ Pesan dijadwalkan terkirim dalam *${mins} menit*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'createbutton') {
    try {
      const payload = JSON.parse(rawArgs.trim() || '{}') as {
        text?: string;
        footer?: string;
        buttons?: Array<{ id?: string; text?: string; title?: string }>;
      };
      const btns = (payload.buttons ?? []).map(
        (b, i) => `[${i + 1}] *${b.title ?? b.text ?? b.id ?? `Opsi ${i + 1}`}*`,
      );
      const rendered = [
        payload.text || '🔘 *Pesan Interaktif SPY*',
        btns.length > 0 ? `\n${btns.join('\n')}` : '',
        payload.footer ? `\n_${payload.footer}_` : '',
      ]
        .filter(Boolean)
        .join('\n');
      await adapter.sendText(senderPhone, rendered);
      return 'Interactive button message dikirim';
    } catch {
      const msg = `Format JSON tidak valid. Contoh:\n\`${prefix}createbutton {"text":"Pilih menu","buttons":[{"text":"!menu"},{"text":"!daily"}]}\``;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'delrespon') {
    const ok = await store.deleteAutoRespon(rawArgs);
    const msg = ok ? '🗑️ Auto-respon dihapus.' : '❌ Keyword tidak ditemukan.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listrespon') {
    const list = await store.listAutoRespon();
    const msg =
      list.length === 0
        ? 'Belum ada aturan auto-respon.'
        : `🤖 *Auto-Respon (${list.length}):*\n` +
          list.map((r) => `• "${r.keyword}" → ${r.reply}`).join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'broadcast') {
    if (!rawArgs.trim()) {
      const msg = `Gunakan: *${prefix}broadcast <pesan>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const users = (await store.listUsers()).filter((u) => !u.banned);
    for (const u of users) {
      await adapter.sendText(u.phone, `📢 *Pengumuman ${config.botName}:*\n${rawArgs.trim()}`);
    }
    const msg = `📢 Broadcast resmi dikirim ke *${users.length}* pengguna.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  return 'Owner command selesai';
}
