import crypto from 'node:crypto';
import type { WAMessage } from 'baileys';
import sharp from 'sharp';
import {
  checkTwoStepConfirmation,
  formatNumber,
  formatWibTime,
  spyCard,
  spyEmptyList,
  spyUsageError,
} from '../../core/formatter.js';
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
  const prefix = ctx.prefix || config.prefix;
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
      const chatAlarms = rootState.alarms.filter((a) => a.chatId === chatId);
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${chatId}:${senderPhone}`,
        command: 'resetalarm',
        prefix,
        args,
        title: 'KONFIRMASI RESET ALARM',
        impactSummary: `*${formatNumber(chatAlarms.length)} alarm harian* pada obrolan ini akan dihapus permanen.`,
        riskLevel: 'MEDIUM',
      });
      if (!gate.confirmed) {
        await adapter.sendText(senderPhone, gate.promptCard!);
        return gate.promptCard!;
      }
      rootState.alarms = rootState.alarms.filter((a) => a.chatId !== chatId);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'ALARM DIRESET',
        badge: `${formatNumber(chatAlarms.length)} DIHAPUS`,
        sections: [{ lines: [`Seluruh *${formatNumber(chatAlarms.length)} alarm* di obrolan ini telah dihapus.`] }],
        footer: `Buat alarm baru dengan ${prefix}alarm Sahur|04:15.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'delalarm' || name === 'disablealarm' || name === 'enablealarm') {
      if (!text) {
        const msg = spyUsageError({
          command: name,
          prefix,
          reason: 'Nama alarm target belum dimasukkan.',
          usage: `${prefix}${name} <nama_alarm>`,
          examples: [`${prefix}${name} Sahur`, `${prefix}listjadwal`],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const targetName = text.toLowerCase();
      const idx = rootState.alarms.findIndex(
        (a) => a.chatId === chatId && a.name.toLowerCase() === targetName,
      );
      if (idx === -1) {
        const msg = spyCard({
          title: 'ALARM TIDAK DITEMUKAN',
          badge: text.slice(0, 16),
          sections: [{ lines: [`Alarm *"${text}"* tidak ditemukan pada obrolan ini.`] }],
          footer: `Cek daftar alarm aktif melalui ${prefix}listjadwal.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const matchedName = rootState.alarms[idx]!.name;
      if (name === 'delalarm') {
        rootState.alarms.splice(idx, 1);
      } else {
        rootState.alarms[idx]!.enabled = name === 'enablealarm';
      }
      await automation.persistState(ns);
      const msg = spyCard({
        title: name === 'delalarm' ? 'ALARM DIHAPUS' : name === 'enablealarm' ? 'ALARM DIAKTIFKAN' : 'ALARM DINONAKTIFKAN',
        badge: matchedName,
        sections: [
          {
            lines: [
              `• Nama Alarm: *${matchedName}*`,
              `• Status: *${name === 'delalarm' ? 'Dihapus' : name === 'enablealarm' ? 'Aktif' : 'Nonaktif'}*`,
            ],
          },
        ],
        footer: `Lihat seluruh jadwal obrolan dengan ${prefix}listjadwal.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const [alarmNameRaw = 'Bangun', clockRaw = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 2)
      : [args[1] || 'Alarm', args[0] || ''];
    if (!/^\d{2}:\d{2}$/.test(clockRaw.trim())) {
      const msg = spyUsageError({
        command: 'alarm',
        prefix,
        reason: 'Format jam alarm tidak dikenali sistem (gunakan HH:mm 24 jam).',
        usage: `${prefix}alarm <nama>|<HH:mm>`,
        examples: [`${prefix}alarm Sahur|04:15`, `${prefix}alarm Standup|09:30`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const alarmTitle = alarmNameRaw.trim() || 'Alarm';
    const existing = rootState.alarms.find(
      (a) => a.chatId === chatId && a.name.toLowerCase() === alarmTitle.toLowerCase(),
    );
    if (existing) {
      existing.timeHHMM = clockRaw.trim();
      existing.enabled = true;
    } else {
      rootState.alarms.push({
        id: crypto.randomUUID().slice(0, 6),
        name: alarmTitle,
        chatId,
        ownerPhone: senderPhone,
        timeHHMM: clockRaw.trim(),
        enabled: true,
      });
    }
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'ALARM HARIAN DISIMPAN',
      badge: `${clockRaw.trim()} WIB`,
      sections: [
        {
          lines: [
            `• Nama Alarm: *${alarmTitle}*`,
            `• Jam Berbunyi: *${clockRaw.trim()} WIB*`,
            '• Status: *Aktif Setiap Hari*',
          ],
        },
      ],
      footer: `Lihat semua jadwal dengan ${prefix}listjadwal.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'reminder' || name === 'delreminder' || name === 'resetreminder' || name === 'listjadwal') {
    if (name === 'resetreminder') {
      const chatRems = rootState.reminders.filter((r) => r.chatId === chatId);
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${chatId}:${senderPhone}`,
        command: 'resetreminder',
        prefix,
        args,
        title: 'KONFIRMASI RESET PENGINGAT',
        impactSummary: `*${formatNumber(chatRems.length)} pengingat aktif* di obrolan ini akan dihapus permanen.`,
        riskLevel: 'MEDIUM',
      });
      if (!gate.confirmed) {
        await adapter.sendText(senderPhone, gate.promptCard!);
        return gate.promptCard!;
      }
      rootState.reminders = rootState.reminders.filter((r) => r.chatId !== chatId);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'PENGINGAT DIRESET',
        badge: `${formatNumber(chatRems.length)} DIHAPUS`,
        sections: [{ lines: [`Seluruh *${formatNumber(chatRems.length)} pengingat* di obrolan ini dihapus.`] }],
        footer: `Buat pengingat baru via ${prefix}reminder Minum|15|Jangan lupa minum.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'delreminder') {
      if (!text) {
        const msg = spyUsageError({
          command: 'delreminder',
          prefix,
          reason: 'Nama pengingat target yang ingin dihapus belum dimasukkan.',
          usage: `${prefix}delreminder <nama_pengingat>`,
          examples: [`${prefix}delreminder Minum`, `${prefix}listjadwal`],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const target = text.toLowerCase();
      const beforeLen = rootState.reminders.length;
      rootState.reminders = rootState.reminders.filter(
        (r) => !(r.chatId === chatId && r.name.toLowerCase() === target),
      );
      await automation.persistState(ns);
      const removed = beforeLen - rootState.reminders.length;
      const msg = spyCard({
        title: removed > 0 ? 'PENGINGAT DIHAPUS' : 'PENGINGAT TIDAK DITEMUKAN',
        badge: text.slice(0, 16),
        sections: [
          {
            lines: [
              removed > 0
                ? `• Pengingat *"${text}"* (${removed} item) telah dihapus.`
                : `• Tidak ditemukan pengingat bernama *"${text}"* di chat ini.`,
            ],
          },
        ],
        footer: `Periksa daftar pengingat aktif lewat ${prefix}listjadwal.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (name === 'listjadwal') {
      const alarms = rootState.alarms.filter((a) => a.chatId === chatId);
      const rems = rootState.reminders.filter((r) => r.chatId === chatId);
      if (alarms.length === 0 && rems.length === 0) {
        const msg = spyEmptyList({
          title: 'JADWAL OBROLAN',
          description: 'Belum ada alarm maupun pengingat yang terdaftar pada obrolan ini.',
          nextCommand: `${prefix}alarm Sahur|04:15`,
          footer: `Atau tambah pengingat cepat dengan ${prefix}reminder Minum|10|Waktunya minum.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'JADWAL AKTIF OBROLAN',
        badge: `${formatNumber(alarms.length + rems.length)} ITEM`,
        sections: [
          {
            heading: `Alarm (${alarms.length})`,
            lines:
              alarms.length > 0
                ? alarms.map((a) => `• [${a.enabled ? 'ON' : 'OFF'}] *${a.name}* (${a.timeHHMM} WIB)`)
                : ['• Tidak ada alarm harian.'],
          },
          {
            heading: `Pengingat (${rems.length})`,
            lines:
              rems.length > 0
                ? rems.map((r) => `• *${r.name}*: "${r.label}" (${formatWibTime(r.triggerAt)})`)
                : ['• Tidak ada pengingat sementara.'],
          },
        ],
        footer: `Hapus seluruh alarm/pengingat dengan ${prefix}resetalarm atau ${prefix}resetreminder.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const [remName = 'Ingatkan', minStr = '', label = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 3)
      : ['Tugas', args[0] || '', args.slice(1).join(' ')];
    const mins = Number.parseInt(minStr.trim(), 10);
    if (!mins || mins < 1) {
      const msg = spyUsageError({
        command: 'reminder',
        prefix,
        reason: 'Durasi menit pengingat (minimal 1 menit) belum dimasukkan.',
        usage: `${prefix}reminder <nama>|<menit>|<pesan>`,
        examples: [
          `${prefix}reminder Deploy|15|Cek server Railway`,
          `${prefix}reminder Minum|30|Waktunya minum air`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const triggerAt = Date.now() + mins * 60_000;
    const remTitle = remName.trim() || 'Tugas';
    rootState.reminders.push({
      id: crypto.randomUUID().slice(0, 6),
      name: remTitle,
      chatId,
      ownerPhone: senderPhone,
      triggerAt,
      label: label.trim() || remTitle,
    });
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'PENGINGAT AKTIF',
      badge: `+${mins} MENIT`,
      sections: [
        {
          lines: [
            `• Nama: *${remTitle}*`,
            `• Pesan: "${label.trim() || remTitle}"`,
            `• Waktu Pengiriman: *${formatWibTime(triggerAt)}*`,
          ],
        },
      ],
      footer: `Lihat seluruh jadwal aktif dengan ${prefix}listjadwal.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 2. OCR, RemoveBG, SNOBG
  if (name === 'ocr') {
    if (!ctx.mediaBase64) {
      const msg = spyUsageError({
        command: 'ocr',
        prefix,
        reason: 'Belum ada lampiran gambar untuk dipindai teksnya.',
        usage: `Kirim/balas foto dengan caption ${prefix}ocr`,
        examples: [`${prefix}ocr (kirim bersama foto)`, `${prefix}menu tools`],
      });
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
            const msg = spyCard({
              title: 'HASIL EKSTRAKSI OCR',
              badge: 'VISION AI',
              sections: [{ lines: [extracted] }],
              footer: 'Salin teks di atas sesuai kebutuhan.',
            });
            await adapter.sendText(senderPhone, msg);
            return msg;
          }
        }
      } catch {
        // fallback below
      }
    }
    const meta = await sharp(cleanBase64Image(ctx.mediaBase64)).metadata().catch(() => null);
    const msg = spyCard({
      title: 'METADATA GAMBAR OCR',
      badge: (meta?.format ?? 'IMAGE').toUpperCase(),
      sections: [
        {
          lines: [
            `• Dimensi: *${meta?.width ?? '?'} x ${meta?.height ?? '?'} px*`,
            '• Status AI Vision: Atur `GEMINI_API_KEY` di environment untuk pembacaan teks otomatis.',
          ],
        },
      ],
      footer: `Ketik ${prefix}menu tools untuk alat gambar lainnya.`,
    });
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
      spyCard({
        title: 'REMOVE BACKGROUND',
        badge: 'PNG TRANSPARAN',
        sections: [{ lines: ['Latar belakang solid berhasil dipisahkan menjadi berkas PNG transparan.'] }],
        footer: `Ubah ke stiker langsung dengan ${prefix}snobg.`,
      }),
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
          const { convertMedia } = await import('../../services/media-converter.js');
          const voiceNote = await convertMedia(audioBuf, 'voice-note', 'audio/mpeg');
          await ctx.baileysSocket.sendMessage(ctx.replyJid, {
            audio: voiceNote,
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true,
          });
          return 'Voice note TTS dikirim';
        }
        await adapter.sendDocumentBuffer(
          senderPhone,
          audioBuf,
          'audio/mpeg',
          `tts-${lang}.mp3`,
          spyCard({
            title: 'TEXT TO SPEECH',
            badge: lang.toUpperCase(),
            sections: [{ lines: [`• Teks: "${spoken}"`] }],
            footer: `Ketik ${prefix}tts en <teks> untuk suara bahasa Inggris.`,
          }),
        );
        return 'Audio TTS MP3 dikirim';
      }
    } catch {
      // fallback text notice
    }
    const fallback = spyCard({
      title: 'TEXT TO SPEECH',
      badge: `${lang.toUpperCase()} • OFFLINE`,
      sections: [
        {
          lines: [
            `• Teks: "${spoken}"`,
            '• Status: Layanan suara Google sedang tidak dapat dijangkau host saat ini.',
          ],
        },
      ],
      footer: `Coba ulangi ${prefix}tts ${lang} <teks> beberapa saat lagi.`,
    });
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
          const msg = spyCard({
            title: 'TAUTAN DIPERPENDEK',
            badge: 'TINYURL',
            sections: [
              {
                lines: [
                  `• Tautan Pendek: ${shortUrl}`,
                  `• Tautan Asal: ${url}`,
                ],
              },
            ],
            footer: `Buat tautan lain dengan ${prefix}shortlink <url>.`,
          });
          await adapter.sendText(senderPhone, msg);
          return msg;
        }
      }
    } catch {
      // fallback deterministic hash
    }
    ctx.limitChargeable = false;
    const msg = spyCard({
      title: 'SHORTLINK BELUM TERSEDIA',
      badge: 'TINYURL OFFLINE',
      sections: [
        {
          lines: [
            `• Target Asal: ${url}`,
            '• Tautan pendek belum dibuat karena layanan tidak merespons.',
          ],
        },
      ],
      footer: `Coba lagi lewat ${prefix}shortlink <url>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ssweb') {
    const rawUrl = text.startsWith('http') ? text : `https://${text || 'nodejs.org'}`;
    try {
      const target = new URL(rawUrl);
      if (!['http:', 'https:'].includes(target.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?)/i.test(target.hostname)) {
        throw new Error('URL publik HTTP/HTTPS diperlukan.');
      }
      const res = await fetch(`https://image.thum.io/get/png/width/900/${target.toString()}`, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) {
        throw new Error(`Layanan screenshot tidak menghasilkan gambar (HTTP ${res.status}).`);
      }
      const image = Buffer.from(await res.arrayBuffer());
      if (!image.length || image.length > 16 * 1024 * 1024) throw new Error('Gambar kosong atau melebihi 16 MB.');
      await adapter.sendImageBuffer(senderPhone, image, res.headers.get('content-type')!.split(';')[0]!, spyCard({
        title: 'PRATINJAU SITUS WEB',
        badge: `${prefix}ssweb`,
        sections: [{ lines: [`• URL: ${rawUrl}`] }],
        footer: `Pratinjau dibuat pada ${formatWibTime()}.`,
      }));
      return 'Screenshot web dikirim';
    } catch (err) {
      ctx.limitChargeable = false;
      const msg = spyCard({ title: 'SCREENSHOT WEB GAGAL',
        sections: [{ lines: [err instanceof Error ? err.message : 'Halaman tidak dapat dipotret.'] }] });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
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
            const msg = spyCard({
              title: 'UNGGAH MEDIA KE URL',
              badge: 'CATBOX CDN',
              sections: [
                {
                  lines: [
                    `• Tautan Langsung: ${url}`,
                    `• Ukuran: *${formatNumber(Math.round(buf.byteLength / 1024))} KB*`,
                    `• Waktu: ${formatWibTime()}`,
                  ],
                },
              ],
              footer: 'Salin tautan di atas untuk dibagikan atau dipakai di tool lain.',
            });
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
    const msg = spyCard({
      title: 'DIGEST MEDIA',
      badge: 'SHA-256',
      sections: [
        {
          lines: [
            `• Digest: \`sha256:${digest}\``,
            `• Ukuran: *${ctx.mediaBase64 ? `${formatNumber(Math.round(ctx.mediaBase64.length * 0.75))} bytes` : `${formatNumber(text.length)} karakter`}*`,
          ],
        },
      ],
      footer: `Kirim gambar bersama caption ${prefix}tourl untuk mengunggah ke CDN publik.`,
    });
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
    const msg = spyCard({
      title: 'DETEKSI PERANGKAT',
      badge: adapter.channel.toUpperCase(),
      sections: [
        {
          lines: [
            `• Perkiraan Klien: *${deviceGuess}*`,
            `• ID Pesan: \`${msgId || '-'}\``,
            `• Kanal Koneksi: *${adapter.channel}*`,
          ],
        },
      ],
      footer: `Balas pesan target lalu ketik ${prefix}cekperangkat untuk meneliti pengirim lain.`,
    });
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
              caption: name === 'ptvtovideo' ? '🎬 Video bulat dikonversi ke video MP4 standar.' : undefined,
            });
            return `${name} selesai dikirim`;
          }
          if (hasVideo) {
            await ctx.baileysSocket.sendMessage(ctx.replyJid, {
              video: buf,
              viewOnce: name === 'toviewonce',
              caption: name === 'readviewonce' ? '👁️ Media sekali lihat dibuka menjadi pesan permanen.' : undefined,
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
              caption: name === 'readviewonce' ? '👁️ Media sekali lihat dibuka menjadi pesan permanen.' : undefined,
            });
          }
          return `${name} selesai`;
        }
      } catch {
        // fallback below
      }
    }
    if (name === 'readviewonce' && quoted && hasViewOnceWrapper(quoted.message)) {
      const msg = spyCard({
        title: 'MEDIA VIEW-ONCE TERTAHAN',
        badge: 'PHONE-ONLY',
        sections: [
          {
            lines: [
              'Media sekali lihat ini ditahan oleh server WhatsApp (*Phone-Only / mediaKey kosong*).',
              '• Solusi: Hanya dapat dilihat langsung melalui perangkat HP utama.',
            ],
          },
        ],
        footer: 'Batasan ini diterapkan langsung oleh protokol enkripsi WhatsApp.',
      });
      await adapter.sendText(chatId, msg);
      return msg;
    }
    if (ctx.mediaBase64) {
      const buf = cleanBase64Image(ctx.mediaBase64);
      await adapter.sendImageBuffer(
        chatId,
        buf,
        'image/png',
        spyCard({
          title: 'KONVERSI MEDIA',
          badge: `${prefix}${name}`,
          sections: [{ lines: [`• Media diproses melalui \`${prefix}${name}\`.`] }],
          footer: `Balas langsung media lain bersama ${prefix}${name} kapan saja.`,
        }),
      );
      return `${name} diproses`;
    }
    const msg = spyUsageError({
      command: name,
      prefix,
      reason: 'Tidak ada media yang dibalas/dilampirkan untuk dikonversi.',
      usage: `Balas foto, video, atau pesan View-Once dengan ${prefix}${name}`,
      examples: [
        `${prefix}${name} (reply pesan media)`,
        `${prefix}menu tools`,
      ],
    });
    await adapter.sendText(chatId, msg);
    return msg;
  }

  return '';
}

export async function handleAdvancedStickerPackCommand(
  ctx: CommandExecutionContext,
): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, user, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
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
        spyCard({
          title: 'ARSIP STIKER ZIP',
          badge: `${entries.length} WEBP`,
          sections: [
            {
              lines: [
                `• Nama Pack: *${label}*`,
                `• Jumlah File: *${entries.length} stiker WebP 512x512*`,
                `• Ukuran ZIP: *${formatNumber(zipBuf.byteLength)} bytes*`,
              ],
            },
          ],
          footer: `Ekstrak arsip atau kirim langsung ke Telegram/WhatsApp Studio (${prefix}setwm).`,
        }),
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
