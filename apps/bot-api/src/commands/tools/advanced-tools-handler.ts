import crypto from 'node:crypto';
import type { WAMessage } from '@whiskeysockets/baileys';
import sharp from 'sharp';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import { renderMakerImagePng, renderTextStickerWebp } from '../../services/media-renderer.js';
import {
  downloadWaMediaBuffer,
  hasViewOnceWrapper,
  unwrapWaMessageContent,
} from '../../utils/wa-media.js';
import { buildStoreZipBuffer } from '../../utils/zip-builder.js';
import type { CommandExecutionContext } from '../context.js';

function cleanBase64Image(raw: string): Buffer {
  return Buffer.from(raw.replace(/^data:image\/[a-zA-Z+]+;base64,/, ''), 'base64');
}

async function removeSolidCornerBackground(imgBuffer: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(imgBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const bgR = data[0] ?? 255;
  const bgG = data[1] ?? 255;
  const bgB = data[2] ?? 255;
  const threshold = 42;

  for (let i = 0; i < data.length; i += 4) {
    const dr = Math.abs(data[i]! - bgR);
    const dg = Math.abs(data[i + 1]! - bgG);
    const db = Math.abs(data[i + 2]! - bgB);
    const isNearWhite = data[i]! > 236 && data[i + 1]! > 236 && data[i + 2]! > 236;
    if ((dr < threshold && dg < threshold && db < threshold) || isNearWhite) {
      data[i + 3] = 0;
    }
  }

  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

function getQuotedWaMessage(ctx: CommandExecutionContext): WAMessage | null {
  const m = unwrapWaMessageContent(ctx.rawMessage?.message) ?? ctx.rawMessage?.message;
  const q =
    m?.extendedTextMessage?.contextInfo ??
    m?.imageMessage?.contextInfo ??
    m?.videoMessage?.contextInfo ??
    m?.audioMessage?.contextInfo;
  if (!q?.quotedMessage || !ctx.replyJid) return null;
  return {
    key: {
      remoteJid: ctx.replyJid,
      id: q.stanzaId ?? '',
      participant: q.participant ?? undefined,
    },
    message: q.quotedMessage,
  } as WAMessage;
}

export async function handleAdvancedToolsCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, senderPhone, senderName, config, user } = ctx;
  const name = command.name;
  const prefix = config.prefix;
  const text = rawArgs.trim();
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);
  const rootState = await automation.getState(ns);
  const chatId = ctx.replyJid ?? senderPhone;

  // 1. Alarms & Reminders Scheduler
  if (
    name === 'alarm' ||
    name === 'delalarm' ||
    name === 'disablealarm' ||
    name === 'enablealarm' ||
    name === 'resetalarm'
  ) {
    if (name === 'resetalarm') {
      rootState.alarms = rootState.alarms.filter((a) => a.chatId !== chatId);
      await automation.persistState(ns);
      const msg = '🗑️ Seluruh alarm pada obrolan ini dihapus.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'delalarm' || name === 'disablealarm' || name === 'enablealarm') {
      const targetName = text.toLowerCase();
      const idx = rootState.alarms.findIndex(
        (a) => a.chatId === chatId && a.name.toLowerCase() === targetName,
      );
      if (idx === -1) {
        const msg = `ℹ️ Alarm *"${text}"* tidak ditemukan di chat ini.`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      if (name === 'delalarm') {
        rootState.alarms.splice(idx, 1);
      } else {
        rootState.alarms[idx]!.enabled = name === 'enablealarm';
      }
      await automation.persistState(ns);
      const msg = `✅ Alarm *"${text}"* ${name === 'delalarm' ? 'dihapus' : name === 'enablealarm' ? 'diaktifkan' : 'dinonaktifkan'}.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const [alarmNameRaw = 'Bangun', clockRaw = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 2)
      : [args[1] || 'Alarm', args[0] || ''];
    if (!/^\d{2}:\d{2}$/.test(clockRaw.trim())) {
      const msg = `Gunakan: *${prefix}alarm <nama>|<HH:mm>* (Contoh: *${prefix}alarm Sahur|04:00*)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const existing = rootState.alarms.find(
      (a) => a.chatId === chatId && a.name.toLowerCase() === alarmNameRaw.trim().toLowerCase(),
    );
    if (existing) {
      existing.timeHHMM = clockRaw.trim();
      existing.enabled = true;
    } else {
      rootState.alarms.push({
        id: crypto.randomUUID().slice(0, 6),
        name: alarmNameRaw.trim(),
        chatId,
        ownerPhone: senderPhone,
        timeHHMM: clockRaw.trim(),
        enabled: true,
      });
    }
    await automation.persistState(ns);
    const msg = `⏰ Alarm *"${alarmNameRaw.trim()}"* disetel setiap hari jam *${clockRaw.trim()}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'reminder' || name === 'delreminder' || name === 'resetreminder' || name === 'listjadwal') {
    if (name === 'resetreminder') {
      rootState.reminders = rootState.reminders.filter((r) => r.chatId !== chatId);
      await automation.persistState(ns);
      const msg = '🗑️ Seluruh pengingat pada obrolan ini dihapus.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'delreminder') {
      const target = text.toLowerCase();
      rootState.reminders = rootState.reminders.filter(
        (r) => !(r.chatId === chatId && r.name.toLowerCase() === target),
      );
      await automation.persistState(ns);
      const msg = `🗑️ Pengingat *"${text}"* dihapus (jika ada).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'listjadwal') {
      const alarms = rootState.alarms.filter((a) => a.chatId === chatId);
      const rems = rootState.reminders.filter((r) => r.chatId === chatId);
      const msg = [
        `📅 *Jadwal Aktif Obrolan Ini*`,
        `• Alarm (${alarms.length}):`,
        ...alarms.map((a) => `  - [${a.enabled ? 'ON' : 'OFF'}] *${a.name}* (${a.timeHHMM})`),
        `• Pengingat (${rems.length}):`,
        ...rems.map((r) => `  - *${r.name}*: "${r.label}" (${new Date(r.triggerAt).toLocaleTimeString('id-ID')})`),
      ].join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const [remName = 'Ingatkan', minStr = '', label = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 3)
      : ['Tugas', args[0] || '', args.slice(1).join(' ')];
    const mins = Number.parseInt(minStr.trim(), 10);
    if (!mins || mins < 1) {
      const msg = `Gunakan: *${prefix}reminder <nama>|<menit>|<pesan>* (Contoh: *${prefix}reminder Deploy|15|Cek server Railway*)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const triggerAt = Date.now() + mins * 60_000;
    rootState.reminders.push({
      id: crypto.randomUUID().slice(0, 6),
      name: remName.trim(),
      chatId,
      ownerPhone: senderPhone,
      triggerAt,
      label: label.trim() || remName.trim(),
    });
    await automation.persistState(ns);
    const msg = `🔔 Pengingat *"${remName.trim()}"* aktif untuk *${mins} menit* ke depan (${new Date(triggerAt).toLocaleTimeString('id-ID')}).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 2. OCR, RemoveBG, SNOBG
  if (name === 'ocr') {
    if (!ctx.mediaBase64) {
      const msg = `Kirim atau balas gambar dengan caption *${prefix}ocr* untuk mengekstrak teksnya.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (ctx.env.GEMINI_API_KEY) {
      try {
        const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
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
                    { text: 'Extract and return only the visible text from this image accurately.' },
                    { inlineData: { mimeType: 'image/png', data: clean } },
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
          const extracted = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (extracted) {
            const msg = `🔍 *Hasil OCR:*\n${extracted}`;
            await adapter.sendText(senderPhone, msg);
            return msg;
          }
        }
      } catch {
        // fallback below
      }
    }
    const meta = await sharp(cleanBase64Image(ctx.mediaBase64)).metadata().catch(() => null);
    const msg = `🔍 Gambar diterima (${meta?.width ?? '?'}x${meta?.height ?? '?'} ${meta?.format ?? 'image'}). Set \`GEMINI_API_KEY\` di env untuk ekstraksi teks OCR penuh via Vision AI.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'removebg' || name === 'snobg') {
    const sourceBuf = ctx.mediaBase64
      ? cleanBase64Image(ctx.mediaBase64)
      : await renderMakerImagePng('avatar', text || senderName, senderName);
    const transparentPng = await removeSolidCornerBackground(sourceBuf);
    if (name === 'snobg') {
      const webp = await renderTextStickerWebp(
        text || 'NoBG',
        'sticker',
        senderName,
        transparentPng.toString('base64'),
        { pack: user.stickerPack, author: user.stickerAuthor },
      );
      await adapter.sendStickerBuffer(senderPhone, webp, 'snobg.webp');
      return 'Sticker no-background dikirim';
    }
    await adapter.sendImageBuffer(
      senderPhone,
      transparentPng,
      'image/png',
      '🪄 Latar belakang solid berhasil dihapus (PNG transparan).',
      'removebg.png',
    );
    return 'RemoveBG PNG dikirim';
  }

  // 3. TTS, Shortlink, SSWeb, ToUrl, CekPerangkat
  if (name === 'tts') {
    const lang = (args[0] || 'id').toLowerCase();
    const spoken = args.slice(1).join(' ').trim() || ctx.quotedText || 'Halo dari SPY Bot';
    try {
      const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(lang)}&client=tw-ob&q=${encodeURIComponent(spoken.slice(0, 200))}`;
      const res = await fetch(ttsUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const audioBuf = Buffer.from(await res.arrayBuffer());
        if (ctx.baileysSocket && ctx.replyJid) {
          await ctx.baileysSocket.sendMessage(ctx.replyJid, {
            audio: audioBuf,
            mimetype: 'audio/mp4',
            ptt: true,
          });
          return 'Voice note TTS dikirim';
        }
        await adapter.sendDocumentBuffer(
          senderPhone,
          audioBuf,
          'audio/mpeg',
          `tts-${lang}.mp3`,
          `🗣️ *TTS (${lang}):* ${spoken}`,
        );
        return 'Audio TTS MP3 dikirim';
      }
    } catch {
      // fallback text notice
    }
    const fallback = `🗣️ *TTS (${lang}):* "${spoken}" (Endpoint audio Google sedang tidak terjangkau).`;
    await adapter.sendText(senderPhone, fallback);
    return fallback;
  }

  if (name === 'shortlink') {
    const url = text || 'https://developers.facebook.com';
    try {
      const tiny = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (tiny.ok) {
        const shortUrl = (await tiny.text()).trim();
        if (shortUrl.startsWith('http')) {
          const msg = `🔗 *Shortlink:* ${shortUrl}\nAsal: ${url}`;
          await adapter.sendText(senderPhone, msg);
          return msg;
        }
      }
    } catch {
      // fallback deterministic hash
    }
    const code = crypto.createHash('sha1').update(url).digest('hex').slice(0, 7);
    const msg = `🔗 Shortlink offline fallback: https://spy.link/${code} -> ${url}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ssweb') {
    const rawUrl = text.startsWith('http') ? text : `https://${text || 'nodejs.org'}`;
    let pageTitle = rawUrl;
    try {
      const res = await fetch(rawUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const html = await res.text();
        const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (m?.[1]) pageTitle = `${m[1].trim().slice(0, 48)} (${rawUrl})`;
      }
    } catch {
      // use rawUrl
    }
    const png = await renderMakerImagePng('banner', pageTitle, senderName);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `🖥️ Preview Web: ${rawUrl}`);
    return 'Snapshot web dikirim';
  }

  if (name === 'tourl') {
    if (ctx.mediaBase64) {
      try {
        const buf = cleanBase64Image(ctx.mediaBase64);
        const form = new FormData();
        form.append('reqtype', 'fileupload');
        form.append('fileToUpload', new Blob([new Uint8Array(buf)], { type: 'image/png' }), 'spy-upload.png');
        const up = await fetch('https://catbox.moe/user/api.php', {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(8000),
        });
        if (up.ok) {
          const url = (await up.text()).trim();
          if (url.startsWith('https://')) {
            const msg = `☁️ *Upload Berhasil:* ${url}`;
            await adapter.sendText(senderPhone, msg);
            return msg;
          }
        }
      } catch {
        // fallback summary below
      }
    }
    const digest = crypto
      .createHash('sha256')
      .update(ctx.mediaBase64 ?? text ?? 'spy')
      .digest('hex')
      .slice(0, 12);
    const msg = `🔗 *Media Digest:* \`sha256:${digest}\` (${ctx.mediaBase64 ? `${Math.round(ctx.mediaBase64.length * 0.75)} bytes` : text.length + ' chars'})`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekperangkat') {
    const qCtx = ctx.rawMessage?.message?.extendedTextMessage?.contextInfo;
    const msgId = qCtx?.stanzaId ?? ctx.messageId ?? '';
    const deviceGuess = msgId.startsWith('3EB0') || msgId.startsWith('BAE5')
      ? 'WhatsApp Web / Baileys Bot'
      : msgId.startsWith('3A')
        ? 'iPhone / iOS'
        : msgId.length >= 28
          ? 'Android / Multi-Device'
          : adapter.channel;
    const msg = `📱 *Deteksi Perangkat*\n• Perkiraan Klien: *${deviceGuess}*\n• ID Pesan: \`${msgId || '-'}\`\n• Channel: ${adapter.channel}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ptvtovideo' || name === 'toptv' || name === 'readviewonce' || name === 'toviewonce') {
    const quoted = getQuotedWaMessage(ctx);
    if (ctx.baileysSocket && ctx.replyJid && quoted) {
      try {
        const buf = await downloadWaMediaBuffer(quoted, { sock: ctx.baileysSocket });
        if (Buffer.isBuffer(buf)) {
          const innerQuoted = unwrapWaMessageContent(quoted.message);
          const hasVideo = Boolean(innerQuoted?.videoMessage);
          const hasAudio = Boolean(innerQuoted?.audioMessage);
          if (name === 'toptv' || (name === 'ptvtovideo' && hasVideo)) {
            await ctx.baileysSocket.sendMessage(ctx.replyJid, {
              video: buf,
              ptv: name === 'toptv',
              caption: name === 'ptvtovideo' ? '🎬 Video bulat dikonversi ke video biasa.' : undefined,
            });
            return `${name} berhasil dikirim`;
          }
          if (hasVideo) {
            await ctx.baileysSocket.sendMessage(ctx.replyJid, {
              video: buf,
              viewOnce: name === 'toviewonce',
              caption: name === 'readviewonce' ? '👁️ Media sekali lihat dibuka!' : undefined,
            });
          } else if (hasAudio) {
            await ctx.baileysSocket.sendMessage(ctx.replyJid, {
              audio: buf,
              mimetype: innerQuoted?.audioMessage?.mimetype ?? 'audio/mp4',
              ptt: Boolean(innerQuoted?.audioMessage?.ptt),
              viewOnce: name === 'toviewonce',
            });
          } else {
            await ctx.baileysSocket.sendMessage(ctx.replyJid, {
              image: buf,
              viewOnce: name === 'toviewonce',
              caption: name === 'readviewonce' ? '👁️ Media sekali lihat dibuka!' : undefined,
            });
          }
          return `${name} selesai`;
        }
      } catch {
        // fallback below
      }
    }
    if (name === 'readviewonce' && quoted && hasViewOnceWrapper(quoted.message)) {
      const msg =
        '⚠️ Media View-Once ini ditahan oleh server WhatsApp (*Phone-Only / mediaKey kosong*) sehingga tidak bisa dibuka dari WhatsApp Web / Baileys.';
      await adapter.sendText(chatId, msg);
      return msg;
    }
    if (ctx.mediaBase64) {
      const buf = cleanBase64Image(ctx.mediaBase64);
      await adapter.sendImageBuffer(chatId, buf, 'image/png', `👁️ Output *!${name}*`);
      return `${name} diproses`;
    }
    const msg = `Balas foto/video/PTV target dengan *${prefix}${name}*.`;
    await adapter.sendText(chatId, msg);
    return msg;
  }

  return '';
}

export async function handleAdvancedStickerPackCommand(
  ctx: CommandExecutionContext,
): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, user } = ctx;
  const name = command.name;
  const label = rawArgs.trim() || `${senderName} Pack`;

  if (name === 'ziptelestick' || name === 'telestick' || name === 'stickerly' || name === 'createstickerpack') {
    const entries = await Promise.all(
      [1, 2, 3].map(async (idx) => ({
        filename: `sticker-${idx}.webp`,
        data: await renderTextStickerWebp(
          `${label} #${idx}`,
          idx === 1 ? 'brat' : idx === 2 ? 'qc' : 'sticker',
          senderName,
          ctx.mediaBase64,
          { pack: user.stickerPack, author: user.stickerAuthor },
        ),
      })),
    );

    if (name === 'ziptelestick') {
      const zipBuf = buildStoreZipBuffer(entries);
      await adapter.sendDocumentBuffer(
        senderPhone,
        zipBuf,
        'application/zip',
        `${label.toLowerCase().replace(/[^a-z0-9]/g, '-') || 'stickers'}.zip`,
        `📦 Paket stiker *${label}* (${entries.length} file WebP 512x512 dalam ZIP).`,
      );
      return 'Sticker pack ZIP dikirim';
    }

    for (const item of entries) {
      await adapter.sendStickerBuffer(senderPhone, item.data, item.filename);
    }
    return `Pack ${label} (${entries.length} stiker) dikirim`;
  }

  return '';
}
