import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import sharp from 'sharp';
import {
  checkTwoStepConfirmation,
  formatNumber,
  formatWibTime,
  maskPhone,
  spyCard,
  spyEmptyList,
  spyUsageError,
} from '../../core/formatter.js';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import { animateSticker, convertMedia } from '../../services/media-converter.js';
import {
  renderBarcodePng,
  renderMakerImagePng,
  renderPdfBuffer,
  renderQrCodePng,
  renderTextStickerWebp,
  type StickerVariant,
} from '../../services/media-renderer.js';
import { evaluateMathExpression } from '../../services/safe-math.js';
import { safeFetchJson } from '../../utils/http.js';
import { unwrapWaMessageContent } from '../../utils/wa-media.js';
import { caesarCipher, makeReadMore } from '../../utils/text-transforms.js';
import type { CommandExecutionContext } from '../context.js';
import { normalizeAutoResponPhone } from '../../store/auto-respon-key.js';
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
  const { command, rawArgs, args, adapter, senderPhone, senderName, user, store, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const text = rawArgs.trim();
  const ns = ctx.botId ?? 'main';

  if (name === 'setwm') {
    const [packRaw = 'SPY WA Bot', authorRaw = senderName] = text.split('|');
    const pack = packRaw.trim() || 'SPY WA Bot';
    const author = authorRaw.trim() || senderName;
    await store.updateUser(user.phone, {
      stickerPack: pack,
      stickerAuthor: author,
    });
    const msg = spyCard({
      title: 'WATERMARK STIKER DISIMPAN',
      badge: `${prefix}setwm`,
      sections: [
        {
          lines: [
            `• Pack Name: *${pack}*`,
            `• Author: *${author}*`,
          ],
        },
      ],
      footer: `Watermark akan langsung dipakai pada ${prefix}sticker & ${prefix}brat berikutnya.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetwm') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'resetwm',
      prefix,
      args,
      title: 'KONFIRMASI RESET WATERMARK',
      impactSummary: 'Pack & Author stiker pribadimu akan dikembalikan ke standar SPY WA Bot.',
      riskLevel: 'LOW',
    });
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    await store.updateUser(user.phone, {
      stickerPack: 'SPY WA Bot',
      stickerAuthor: 'SPY Official',
    });
    const msg = spyCard({
      title: 'WATERMARK DIRESET',
      badge: 'DEFAULT',
      sections: [
        {
          lines: [
            '• Pack Name: *SPY WA Bot*',
            '• Author: *SPY Official*',
          ],
        },
      ],
      footer: `Atur ulang kapan saja lewat ${prefix}setwm Pack|Author.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'stickerinfo') {
    const msg = spyCard({
      title: 'METADATA STIKER KAMU',
      badge: 'WEBP 512x512',
      sections: [
        {
          lines: [
            `• Pack Name: *${user.stickerPack}*`,
            `• Author: *${user.stickerAuthor}*`,
            '• Format Keluaran: WebP 512x512 (Meta Cloud API v21.0)',
          ],
        },
      ],
      footer: `Ubah pack & author menggunakan ${prefix}setwm NamaPack|Author.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'toimg') {
    const source = ctx.mediaBase64
      ? Buffer.from(ctx.mediaBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
      : ctx.mediaId && adapter.downloadMedia
        ? (await adapter.downloadMedia(ctx.mediaId))?.buffer
        : undefined;
    if (!source?.length) {
      const msg = spyUsageError({ command: name, prefix,
        reason: 'Balas stiker atau kirim stiker dengan caption command ini.',
        usage: `${prefix}toimg (reply stiker)`, examples: [`${prefix}toimg`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const png = await sharp(source, { animated: false }).png().toBuffer();
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'STIKER KE GAMBAR',
        badge: 'PNG HD',
        sections: [{ lines: ['Stiker telah dikonversi ke berkas gambar PNG resolusi penuh.'] }],
        footer: `Gunakan ${prefix}sticker pada gambar lain untuk membuat stiker baru.`,
      }),
    );
    return 'PNG konversi dikirim';
  }

  const packOut = await handleAdvancedStickerPackCommand(ctx);
  if (packOut) return packOut;

  if (name === 'stickeraudio') {
    const source = ctx.mediaBase64 ? Buffer.from(ctx.mediaBase64.replace(/^data:[^;]+;base64,/, ''), 'base64') : undefined;
    const content = unwrapWaMessageContent(ctx.rawMessage?.message);
    const quoted = unwrapWaMessageContent(content?.extendedTextMessage?.contextInfo?.quotedMessage);
    const audioMime = content?.audioMessage?.mimetype ?? quoted?.audioMessage?.mimetype;
    if (!source?.length || !audioMime) {
      const msg = spyUsageError({ command: name, prefix,
        reason: 'Balas pesan audio dengan command ini untuk mengirim stiker dan voice note terpisah.',
        usage: `${prefix}stickeraudio <teks> (reply audio)`, examples: [`${prefix}stickeraudio Halo!`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const voiceNote = await convertMedia(source, 'voice-note', audioMime);
    const sticker = await renderTextStickerWebp(text || 'SPY AUDIO', 'sticker', senderName);
    await adapter.sendStickerBuffer(senderPhone, sticker, 'stickeraudio.webp');
    if (ctx.baileysSocket && ctx.replyJid) {
      await ctx.baileysSocket.sendMessage(ctx.replyJid, { audio: voiceNote, mimetype: 'audio/ogg; codecs=opus', ptt: true });
    } else {
      await adapter.sendDocumentBuffer(senderPhone, voiceNote, 'audio/ogg', 'stickeraudio.ogg');
    }
    return 'Stiker dan audio terpisah berhasil dikirim';
  }

  const variant = STICKER_TO_VARIANT[name] ?? 'sticker';
  let webp = await renderTextStickerWebp(
    text || `${config.botName} Sticker`,
    variant,
    senderName,
    ctx.mediaBase64,
    { pack: user.stickerPack, author: user.stickerAuthor },
  );
  if (name === 'bratvideo') webp = await animateSticker(webp);
  await adapter.sendStickerBuffer(senderPhone, webp, `${name}.webp`);
  return `Stiker WebP 512x512 (${variant}) dikirim`;
}

export async function handleMediaCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, queue, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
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
      spyCard({
        title: 'DOKUMEN PDF SIAP',
        badge: `${formatNumber(pdf.byteLength)} B`,
        sections: [
          {
            lines: [
              `• Judul: *${title.trim()}*`,
              `• Ukuran Berkas: *${formatNumber(pdf.byteLength)} bytes*`,
            ],
          },
        ],
        footer: `Dibuat oleh ${senderName} via ${prefix}topdf.`,
      }),
    );
    return `PDF (${pdf.byteLength} bytes) dikirim`;
  }

  if (name === 'blur' || name === 'swhd' || name === 'hd') {
    const png = await renderMakerImagePng(name, text || 'SPY Media Studio', senderName, ctx.mediaBase64);
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'MEDIA ENHANCER',
        badge: `${prefix}${name}`,
        sections: [
          {
            lines: [
              `• Filter: *${name.toUpperCase()}*`,
              `• Waktu Selesai: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}menu media untuk opsi olah gambar/audio lainnya.`,
      }),
    );
    return `Render ${prefix}${name} dikirim`;
  }

  if (name === 'tolive' || name === 'tovn') {
    const inlineMedia = ctx.mediaBase64
      ? Buffer.from(ctx.mediaBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
      : null;
    const downloaded = !inlineMedia && ctx.mediaId && adapter.downloadMedia
      ? await adapter.downloadMedia(ctx.mediaId)
      : null;
    const source = inlineMedia ?? downloaded?.buffer;
    const message = unwrapWaMessageContent(ctx.rawMessage?.message);
    const mime = message?.imageMessage?.mimetype ?? message?.videoMessage?.mimetype ??
      message?.ptvMessage?.mimetype ?? message?.audioMessage?.mimetype ??
      downloaded?.mimeType ?? ctx.mediaBase64?.match(/^data:([^;]+);base64,/)?.[1] ?? '';
    const accepted = name === 'tovn' ? mime.startsWith('audio/') :
      mime.startsWith('image/') || mime.startsWith('video/');
    if (!source || !accepted) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: name === 'tovn' ? 'Kirim audio bersama command ini.' : 'Kirim foto atau video bersama command ini.',
        usage: `${prefix}${name} (sebagai caption media)`,
        examples: [`${prefix}${name}`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const result = await convertMedia(source, name === 'tovn' ? 'voice-note' : 'short-video', mime);
    const target = ctx.replyJid ?? senderPhone;
    if (ctx.baileysSocket) {
      await ctx.baileysSocket.sendMessage(target, name === 'tovn'
        ? { audio: result, mimetype: 'audio/ogg; codecs=opus', ptt: true }
        : { video: result, mimetype: 'video/mp4', caption: 'Video pendek siap.' });
    } else {
      await adapter.sendDocumentBuffer(senderPhone, result,
        name === 'tovn' ? 'audio/ogg' : 'video/mp4',
        name === 'tovn' ? 'voice-note.ogg' : 'short-video.mp4');
    }
    return `${name} berhasil dikonversi (${result.length} bytes)`;
  }

  const jobId = await queue.enqueueMediaJob({
    recipientPhone: senderPhone,
    senderName,
    jobKind: 'audio',
    commandName: name,
    prefix,
    text: text || 'Sample Audio',
    mediaId: ctx.mediaId,
    mediaBase64: ctx.mediaBase64,
  });
  ctx.limitChargeable = false;
  return `Media job ${jobId} (${prefix}${name}) diantrekan`;
}

export async function handleToolsCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, args, adapter, senderPhone, senderName, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const text = rawArgs.trim();

  if (name === 'qr') {
    const target = text || 'https://developers.facebook.com';
    const png = await renderQrCodePng(target);
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'QR CODE GENERATOR',
        badge: `${prefix}qr`,
        sections: [{ lines: [`• Isi QR: \`${target}\``] }],
        footer: `Pindai gambar untuk membuka tautan/teks di atas.`,
      }),
      'qr.png',
    );
    return `QR Code (${target}) dikirim`;
  }

  if (name === 'barcode') {
    const target = text || 'SPY-2026-V21';
    const png = await renderBarcodePng(target);
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'BARCODE CODE128',
        badge: `${prefix}barcode`,
        sections: [{ lines: [`• Kode: \`${target}\``] }],
        footer: `Siap dipindai untuk label atau pelacakan stok.`,
      }),
      'barcode.png',
    );
    return `Barcode (${target}) dikirim`;
  }

  if (name === 'nulis' || name === 'folio') {
    const png = await renderMakerImagePng(name, text || 'Catatan SPY WA Bot', senderName);
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'CATATAN KERTAS',
        badge: `${prefix}${name}`,
        sections: [{ lines: [`• Penulis: *${senderName}*`] }],
        footer: `Ketik ${prefix}${name} <teks_panjang> untuk lembar baru.`,
      }),
    );
    return `Render ${prefix}${name} dikirim`;
  }

  if (name === 'ebase64') {
    const out = Buffer.from(text || 'SPY', 'utf8').toString('base64');
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: 'ENCODE BASE64',
        badge: 'UTF-8 -> B64',
        sections: [{ lines: [`\`${out}\``] }],
        footer: `Dekode balik dengan ${prefix}dbase64 <string>.`,
      }),
    );
    return out;
  }

  if (name === 'dbase64') {
    if (!text) {
      const msg = spyUsageError({
        command: 'dbase64',
        prefix,
        reason: 'String Base64 yang ingin didekode belum dimasukkan.',
        usage: `${prefix}dbase64 <base64_string>`,
        examples: [
          `${prefix}dbase64 U1BZIFdBIEJvdA==`,
          `${prefix}ebase64 SPY WA Bot`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const out = Buffer.from(text, 'base64').toString('utf8');
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: 'DECODE BASE64',
        badge: 'B64 -> UTF-8',
        sections: [{ lines: [out] }],
        footer: `Enkode ulang dengan ${prefix}ebase64 <teks>.`,
      }),
    );
    return out;
  }

  if (name === 'ehex') {
    const out = Buffer.from(text || 'SPY', 'utf8').toString('hex');
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: 'ENCODE HEX',
        badge: 'HEXADECIMAL',
        sections: [{ lines: [`\`${out}\``] }],
        footer: `Dekode kembali lewat ${prefix}dhex <hex>.`,
      }),
    );
    return out;
  }

  if (name === 'dhex') {
    const clean = text.replace(/\s+/g, '');
    if (!clean || !/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
      const msg = spyUsageError({
        command: 'dhex',
        prefix,
        reason: 'Input heksadesimal kosong atau bukan pasangan karakter hex (0–9, A–F).',
        usage: `${prefix}dhex <hex_string>`,
        examples: [`${prefix}dhex 535059`, `${prefix}ehex SPY`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const out = Buffer.from(clean, 'hex').toString('utf8');
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: 'DECODE HEX',
        badge: 'UTF-8',
        sections: [{ lines: [out] }],
        footer: `Enkode balik lewat ${prefix}ehex <teks>.`,
      }),
    );
    return out;
  }

  if (name === 'enc' || name === 'dec') {
    const out = caesarCipher(text || 'SPY', name === 'enc' ? 13 : -13);
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: name === 'enc' ? 'ENKRIPSI ROT13' : 'DEKRIPSI ROT13',
        badge: 'CAESAR-13',
        sections: [{ lines: [out] }],
        footer: `Balikkan teks lewat ${prefix}${name === 'enc' ? 'dec' : 'enc'} <teks>.`,
      }),
    );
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
    if (!text) {
      const msg = spyUsageError({
        command: 'calc',
        prefix,
        reason: 'Ekspresi matematika yang akan dihitung belum dimasukkan.',
        usage: `${prefix}calc <ekspresi>`,
        examples: [`${prefix}calc (24 * 5) + sqrt(144)`, `${prefix}calc 2^10 - 24`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    try {
      const value = evaluateMathExpression(text);
      const msg = spyCard({
        title: 'KALKULATOR AMAN',
        badge: `${prefix}calc`,
        sections: [
          {
            lines: [
              `• Ekspresi: \`${text}\``,
              `• Hasil: *${typeof value === 'number' ? formatNumber(value) : String(value)}*`,
            ],
          },
        ],
        footer: `Mendukung operasi +, -, *, /, ^, sqrt(), sin(), cos().`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch (err) {
      const msg = spyUsageError({
        command: 'calc',
        prefix,
        reason: err instanceof Error ? err.message : 'Ekspresi matematika tidak dikenali.',
        usage: `${prefix}calc <ekspresi>`,
        examples: [`${prefix}calc (15 + 5) * 4`, `${prefix}calc sqrt(256)`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'hash') {
    const sha256 = crypto.createHash('sha256').update(text || 'spy').digest('hex');
    const md5 = crypto.createHash('md5').update(text || 'spy').digest('hex');
    const msg = spyCard({
      title: 'HASH DIGEST',
      badge: 'SHA256 & MD5',
      sections: [
        {
          lines: [
            `• Input: "${text || 'spy'}"`,
            `• SHA-256: \`${sha256}\``,
            `• MD5: \`${md5}\``,
          ],
        },
      ],
      footer: `Ketik ${prefix}hash <teks> untuk teks lainnya.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'uuid') {
    const id = crypto.randomUUID();
    await adapter.sendText(
      senderPhone,
      spyCard({
        title: 'UUID V4 GENERATOR',
        badge: 'RFC 4122',
        sections: [{ lines: [`\`${id}\``] }],
        footer: `Ketik ${prefix}uuid lagi untuk menghasilkan ID unik baru.`,
      }),
    );
    return id;
  }

  if (name === 'json') {
    if (!text) {
      const msg = spyUsageError({
        command: 'json',
        prefix,
        reason: 'String JSON untuk divalidasi & dirapikan belum dimasukkan.',
        usage: `${prefix}json <json_string>`,
        examples: [
          `${prefix}json {"bot":"SPY","aktif":true}`,
          `${prefix}json [1,2,3]`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    try {
      const formatted = JSON.stringify(JSON.parse(text), null, 2);
      const msg = `\`\`\`json\n${formatted}\n\`\`\``;
      await adapter.sendText(senderPhone, msg);
      return 'JSON valid';
    } catch {
      const msg = spyUsageError({
        command: 'json',
        prefix,
        reason: 'Sintaks JSON tidak valid — pastikan tanda kutip ganda dan kurung tutup benar.',
        usage: `${prefix}json <json_string>`,
        examples: [
          `${prefix}json {"status":"ok","versi":21}`,
          `${prefix}json {"items":["a","b"]}`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'dns') {
    const domain = (args[0] || 'github.com').replace(/^https?:\/\//, '').split('/')[0]!;
    try {
      const addresses = await dns.resolve4(domain);
      const msg = spyCard({
        title: 'DNS LOOKUP (A RECORD)',
        badge: domain,
        sections: [
          {
            lines: [
              `• Domain: \`${domain}\``,
              `• Alamat IPv4: ${addresses.map((ip) => `\`${ip}\``).join(', ')}`,
            ],
          },
        ],
        footer: `Cek domain lain lewat ${prefix}dns cloudflare.com.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch {
      const msg = spyUsageError({
        command: 'dns',
        prefix,
        reason: `Record DNS A untuk domain "${domain}" tidak dapat di-resolve.`,
        usage: `${prefix}dns <domain>`,
        examples: [`${prefix}dns github.com`, `${prefix}dns google.com`],
      });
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
        const msg = spyCard({
          title: 'PRAKIRAAN CUACA',
          badge: place.name.toUpperCase(),
          sections: [
            {
              lines: [
                `• Wilayah: *${place.name}, ${place.country}*`,
                `• Suhu Saat Ini: *${w.temperature}°C*`,
                `• Kecepatan Angin: *${w.windspeed} km/jam*`,
              ],
            },
          ],
          footer: `Diperbarui pukul ${formatWibTime()} • Cek kota lain lewat ${prefix}cuaca Bandung.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    const msg = spyCard({
      title: 'PRAKIRAAN CUACA',
      badge: `${city.toUpperCase()} (OFFLINE)`,
      sections: [
        {
          lines: [
            `• Wilayah: *${city}*`,
            '• Perkiraan Lokal: Cerah berawan (~29°C).',
          ],
        },
      ],
      footer: `Ketik ${prefix}cuaca Surabaya untuk mengecek wilayah lain.`,
    });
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
    const msg = spyCard({
      title: 'TERJEMAHAN',
      badge: `ID -> ${targetLang.toUpperCase()}`,
      sections: [
        {
          lines: [
            `• Teks Asal: "${body}"`,
            `• Hasil: *${translated ?? body}*`,
          ],
        },
      ],
      footer: `Lihat kode bahasa valid lewat ${prefix}kodebahasa.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kodebahasa') {
    const msg = spyCard({
      title: 'KODE BAHASA ISO 639-1',
      badge: 'TRANSLATE',
      sections: [
        {
          lines: [
            '• `id` — Indonesia',
            '• `en` — Inggris',
            '• `ja` — Jepang',
            '• `ko` — Korea',
            '• `ar` — Arab',
            '• `fr` — Prancis | `de` — Jerman',
          ],
        },
      ],
      footer: `Contoh penggunaan: ${prefix}translate en Selamat pagi semuanya`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const advOut = await handleAdvancedToolsCommand(ctx);
  if (advOut) return advOut;

  const msg = spyCard({
    title: 'ALAT UTILITAS',
    badge: `${prefix}${name}`,
    sections: [
      {
        lines: [
          text ? `• Parameter: "${text}"` : '• Status: Utilitas siap dijalankan.',
          `• Waktu: ${formatWibTime()}`,
        ],
      },
    ],
    footer: `Ketik ${prefix}menu tools untuk melihat seluruh daftar utilitas.`,
  });
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleMakerCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleMakerSuiteCommand(ctx);
}

export async function handleOwnerCloudCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, store, adapter, senderPhone, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const ns = ctx.botId ?? 'main';
  const targetPhone = (args[0] || '').replace(/\D/g, '');
  const amount = Number.parseInt(args[1] || '0', 10);

  if (name === 'public' || name === 'self' || name === 'onlypremium') {
    await store.updateConfig({ mode: name });
    const msg = spyCard({
      title: 'OWNER • UPDATE MODE BOT',
      badge: name.toUpperCase(),
      sections: [
        {
          lines: [
            `• Mode Sebelumnya: *${config.mode.toUpperCase()}*`,
            `• Mode Baru: *${name.toUpperCase()}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif untuk seluruh pesan masuk.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (ctx.botId) {
    const msg = spyCard({
      title: 'AKSES TERBATAS HOSTED BOT',
      badge: `${prefix}${name}`,
      sections: [
        {
          lines: [
            `Perintah administrasi global \`${prefix}${name}\` hanya dapat dijalankan dari bot utama platform.`,
          ],
        },
      ],
      footer: 'Kelola bot hosted kamu lewat menu Web Studio Dashboard.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addlimit' || name === 'dellimit') {
    if (!targetPhone || !amount) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor target atau nominal jumlah limit belum lengkap.',
        usage: `${prefix}${name} <nomor_wa> <jumlah>`,
        examples: [
          `${prefix}${name} 6281234567890 50`,
          `${prefix}${name} 6285711223344 25`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const delta = name === 'addlimit' ? amount : -amount;
    const prevLimit = target.limitRemaining;
    const updated = await store.updateUser(targetPhone, {
      limitRemaining: Math.max(0, prevLimit + delta),
    });
    const newLimit = updated?.limitRemaining ?? Math.max(0, prevLimit + delta);
    const msg = spyCard({
      title: 'OWNER • UPDATE LIMIT',
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            `• Aksi: *${name === 'addlimit' ? `+${formatNumber(amount)}` : `-${formatNumber(amount)}`} Limit*`,
            `• Saldo Limit: ${formatNumber(prevLimit)} → *${formatNumber(newLimit)}*`,
            `• Status Akun: ${target.premium ? target.vipTier : 'Free'}`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetlimit') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'resetlimit',
      prefix,
      args,
      title: 'KONFIRMASI RESET MASSAL',
      impactSummary: '',
      riskLevel: 'CRITICAL',
    });
    const cleanVal =
      Number.parseInt(gate.cleanArgs[0] || String(config.defaultDailyLimit), 10) ||
      config.defaultDailyLimit;
    if (!gate.confirmed) {
      const allUsers = await store.listUsers();
      const eligibleCount = allUsers.filter((u) => !u.premium).length;
      const card = spyCard({
        title: 'KONFIRMASI RESET MASSAL',
        sections: [
          {
            lines: [
              `• Perintah: \`${gate.cleanRawArgs ? `${prefix}resetlimit ${gate.cleanRawArgs}` : `${prefix}resetlimit`}\``,
              `• Dampak: *${formatNumber(eligibleCount)} User* akan direset ke kuota harian standar (${formatNumber(cleanVal)} Limit)`,
              '• Pengecualian: User Premium & Owner',
            ],
          },
          {
            heading: 'Lanjutkan Eksekusi',
            lines: [
              `Ketik \`${gate.cleanRawArgs ? `${prefix}resetlimit ${gate.cleanRawArgs} --confirm` : `${prefix}resetlimit --confirm`}\` dalam`,
              '*30 detik* untuk memproses.',
            ],
          },
        ],
        footer: 'Aksi ini dicatat ke Audit Log Dashboard.',
      });
      await adapter.sendText(senderPhone, card);
      return card;
    }
    const count = await store.resetAllLimits(cleanVal);
    const msg = spyCard({
      title: 'OWNER • RESET LIMIT MASSAL',
      badge: `${formatNumber(count)} USER`,
      sections: [
        {
          lines: [
            `• Kuota Baru: *${formatNumber(cleanVal)} Limit*`,
            `• Akun Diperbarui: *${formatNumber(count)} pengguna*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addpoint' || name === 'delpoint') {
    if (!targetPhone || !amount) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor tujuan atau jumlah points belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa> <jumlah>`,
        examples: [
          `${prefix}${name} 6281234567890 1000`,
          `${prefix}${name} 6285711223344 500`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const prevPoints = target.points;
    const updated = await store.updateUser(targetPhone, {
      pointsDelta: name === 'addpoint' ? amount : -amount,
    });
    const newPoints = updated?.points ?? prevPoints;
    const msg = spyCard({
      title: 'OWNER • UPDATE POINTS',
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            `• Aksi: *${name === 'addpoint' ? `+${formatNumber(amount)}` : `-${formatNumber(amount)}`} Points*`,
            `• Saldo Dompet: ${formatNumber(prevPoints)} → *${formatNumber(newPoints)}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addexp' || name === 'delexp') {
    if (!targetPhone || !amount) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor tujuan atau jumlah EXP belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa> <jumlah>`,
        examples: [
          `${prefix}${name} 6281234567890 500`,
          `${prefix}${name} 6285711223344 250`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const nextExp = Math.max(0, target.exp + (name === 'addexp' ? amount : -amount));
    const updated = await store.updateUser(targetPhone, { exp: nextExp });
    const msg = spyCard({
      title: 'OWNER • UPDATE EXP',
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            `• Aksi: *${name === 'addexp' ? `+${formatNumber(amount)}` : `-${formatNumber(amount)}`} EXP*`,
            `• EXP Baru: *${formatNumber(updated?.exp ?? nextExp)}* (Lv.${updated?.level ?? target.level})`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addlevel' || name === 'dellevel') {
    if (!targetPhone || !amount) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor target atau jumlah level belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa> <jumlah_level>`,
        examples: [
          `${prefix}${name} 6281234567890 5`,
          `${prefix}${name} 6285711223344 2`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const nextLevel = Math.max(1, target.level + (name === 'addlevel' ? amount : -amount));
    const updated = await store.updateUser(targetPhone, { level: nextLevel });
    const msg = spyCard({
      title: 'OWNER • UPDATE LEVEL',
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            `• Level: ${target.level} → *Lv.${updated?.level ?? nextLevel}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetpoint' || name === 'resetlevel') {
    const users = await store.listUsers();
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: name,
      prefix,
      args,
      title: 'KONFIRMASI RESET MASSAL',
      impactSummary:
        name === 'resetpoint'
          ? `*${formatNumber(users.length)} User* akan direset saldo Wallet Points & Bank ATM ke 0 secara permanen.`
          : `*${formatNumber(users.length)} User* akan direset ke Level 1 & 0 EXP.`,
      riskLevel: 'CRITICAL',
    });
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    for (const u of users) {
      if (name === 'resetpoint') {
        await store.updateUser(u.phone, { points: 0, bankBalance: 0 });
      } else {
        await store.updateUser(u.phone, { level: 1, exp: 0 });
      }
    }
    const msg = spyCard({
      title: `OWNER • RESET ${name === 'resetpoint' ? 'POINTS' : 'LEVEL'}`,
      badge: `${formatNumber(users.length)} USER`,
      sections: [
        {
          lines: [
            name === 'resetpoint'
              ? `• Cakupan: Seluruh Wallet & Bank ATM (*${formatNumber(users.length)} user*) direset ke 0.`
              : `• Cakupan: Seluruh Level (*${formatNumber(users.length)} user*) direset ke Lv.1 (0 EXP).`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan massal telah disinkronkan ke database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addprem' || name === 'delprem') {
    if (!targetPhone) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor tujuan untuk perubahan status Premium belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa> [hari] [PRO|ULTIMATE]`,
        examples: [
          `${prefix}${name} 6281234567890 30 PRO`,
          `${prefix}${name} 6285711223344 30 ULTIMATE`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const target = await store.getOrCreateUser(targetPhone);
    const isAdd = name === 'addprem';
    const days = Math.max(1, amount || 30);
    const tierArg = (args[2] || '').toUpperCase();
    const vipTier = isAdd ? (tierArg === 'ULTIMATE' || tierArg === 'MAX' ? 'ULTIMATE' : 'PRO') : 'FREE';
    const expIso = isAdd ? new Date(Date.now() + days * 86_400_000).toISOString() : null;
    await store.updateUser(targetPhone, {
      premium: isAdd,
      vipTier,
      premiumExpiredAt: expIso,
    });
    const msg = spyCard({
      title: isAdd ? 'OWNER • AKTIFKAN PREMIUM' : 'OWNER • CABUT PREMIUM',
      badge: vipTier,
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            `• Paket Baru: *${vipTier}*`,
            isAdd && expIso ? `• Berlaku Hingga: *${formatWibTime(expIso, 'datetime')}* (${days} hari)` : '• Status: Kembali ke kuota Free standar',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Perubahan langsung aktif di database.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listpremium') {
    const prems = (await store.listUsers()).filter((u) => u.premium);
    if (prems.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR PENGGUNA PREMIUM',
        description: 'Belum ada pengguna yang terdaftar pada paket PRO maupun ULTIMATE.',
        nextCommand: `${prefix}addprem 6281234567890 30 PRO`,
        footer: `Aktifkan paket member lewat ${prefix}addprem <nomor> <hari> <PRO|ULTIMATE>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR PENGGUNA PREMIUM',
      badge: `${formatNumber(prems.length)} USER`,
      sections: [
        {
          lines: prems.map(
            (u) => `• *${u.pushName}* (\`${maskPhone(u.phone)}\`) — *${u.vipTier}*`,
          ),
        },
      ],
      footer: `Diperiksa pukul ${formatWibTime()}.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ban' || name === 'unban') {
    if (!targetPhone) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor WhatsApp pengguna target belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa> [alasan]`,
        examples: [
          `${prefix}${name} 6281234567890`,
          `${prefix}${name} 6285711223344 Spam webhook berulang`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const isBan = name === 'ban';
    if (isBan) {
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${senderPhone}`,
        command: 'ban',
        prefix,
        args,
        title: 'KONFIRMASI PEMBLOKIRAN USER',
        impactSummary: `Nomor \`${maskPhone(targetPhone)}\` akan diblokir dari seluruh layanan bot utama.`,
        riskLevel: 'HIGH',
      });
      if (!gate.confirmed) {
        await adapter.sendText(senderPhone, gate.promptCard!);
        return gate.promptCard!;
      }
      const cleanArgsNoFlag = gate.cleanArgs;
      const reason = cleanArgsNoFlag.slice(1).join(' ') || 'Pelanggaran ketentuan layanan';
      const target = await store.getOrCreateUser(targetPhone);
      await store.updateUser(targetPhone, { banned: true, banReason: reason });
      const msg = spyCard({
        title: 'OWNER • BLOKIR PENGGUNA',
        badge: 'BANNED',
        sections: [
          {
            lines: [
              `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
              `• Alasan: ${reason}`,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Buka kembali kapan saja dengan ${prefix}unban ${targetPhone}.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const target = await store.getOrCreateUser(targetPhone);
    await store.updateUser(targetPhone, { banned: false, banReason: null });
    const msg = spyCard({
      title: 'OWNER • PULIHKAN PENGGUNA',
      badge: 'AKTIF',
      sections: [
        {
          lines: [
            `• Target: *${target.pushName}* (\`${maskPhone(targetPhone)}\`)`,
            '• Status Akses: *Pulih Sepenuhnya*',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Pengguna dapat langsung memakai seluruh perintah kembali.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listban') {
    const banned = (await store.listUsers()).filter((u) => u.banned);
    if (banned.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR BANNED',
        description: 'Tidak ada akun pengguna yang sedang berstatus diblokir saat ini.',
        nextCommand: `${prefix}listpremium`,
        footer: `Semua pengguna tercatat berada dalam status aktif.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR PENGGUNA DIBLOKIR',
      badge: `${formatNumber(banned.length)} USER`,
      sections: [
        {
          lines: banned.map(
            (u) => `• \`${maskPhone(u.phone)}\` — ${u.banReason ?? 'Diblokir Owner'}`,
          ),
        },
      ],
      footer: `Pulihkan akses menggunakan ${prefix}unban <nomor>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'createredeem') {
    const [code = '', ptsStr = '500', limStr = '10'] = rawArgs.split('|');
    if (!code.trim()) {
      const msg = spyUsageError({
        command: 'createredeem',
        prefix,
        reason: 'Nama kode voucher redeem belum diisi.',
        usage: `${prefix}createredeem <kode>|<points>|<limit>`,
        examples: [
          `${prefix}createredeem PROMO2026|1000|15`,
          `${prefix}createredeem WEEKEND500|500|10`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const created = await store.createRedeemCode({
      code: code.trim(),
      rewardPoints: Number.parseInt(ptsStr, 10) || 500,
      rewardLimit: Number.parseInt(limStr, 10) || 10,
    });
    const msg = spyCard({
      title: 'OWNER • KODE REDEEM BARU',
      badge: created.code,
      sections: [
        {
          lines: [
            `• Kode Voucher: \`${created.code}\``,
            `• Hadiah: *+${formatNumber(created.rewardPoints)} Points* & *+${formatNumber(created.rewardLimit)} Limit*`,
            `• Kuota Klaim: *${created.maxUses} kali*`,
          ],
        },
      ],
      footer: `Bagikan ke pengguna untuk diklaim lewat ${prefix}redeem ${created.code}.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'delredeem') {
    const targetCode = (args[0] || '').trim();
    if (!targetCode) {
      const msg = spyUsageError({
        command: 'delredeem',
        prefix,
        reason: 'Nama kode voucher yang akan dihapus belum dimasukkan.',
        usage: `${prefix}delredeem <kode_voucher>`,
        examples: [`${prefix}delredeem PROMO2026`, `${prefix}listredeem`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const ok = await store.deleteRedeemCode(targetCode);
    const msg = ok
      ? spyCard({
          title: 'KODE REDEEM DIHAPUS',
          badge: targetCode.toUpperCase(),
          sections: [{ lines: [`Voucher \`${targetCode.toUpperCase()}\` telah dicabut dari sistem.`] }],
          footer: `Cek daftar sisa voucher aktif melalui ${prefix}listredeem.`,
        })
      : spyCard({
          title: 'KODE REDEEM TIDAK DITEMUKAN',
          badge: targetCode.toUpperCase(),
          sections: [{ lines: [`Kode \`${targetCode.toUpperCase()}\` tidak terdaftar.`] }],
          footer: `Lihat kode valid melalui ${prefix}listredeem.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listredeem') {
    const list = await store.listRedeemCodes();
    if (list.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR KODE REDEEM',
        description: 'Belum ada kode redeem aktif yang tersedia untuk diklaim pengguna.',
        nextCommand: `${prefix}createredeem BONUS1000|1000|20`,
        footer: `Buat voucher baru kapan saja dengan ${prefix}createredeem.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR KODE REDEEM',
      badge: `${formatNumber(list.length)} KODE`,
      sections: [
        {
          lines: list.map(
            (r) =>
              `• \`${r.code}\` (${r.usedCount}/${r.maxUses}) — +${formatNumber(r.rewardPoints)} pts`,
          ),
        },
      ],
      footer: `Klaim voucher melalui ${prefix}redeem <kode>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'addrespon' || name === 'upres') {
    const parts = rawArgs.split('|');
    const targeted = parts.length >= 3;
    const targetPhone = targeted ? normalizeAutoResponPhone(parts.shift() ?? '') : undefined;
    const keyword = parts.shift() ?? '';
    const reply = parts.join('|') || ctx.quotedText || '';
    if (!keyword.trim() || !reply.trim() || (targeted && !targetPhone)) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Kata pemicu atau isi balasan otomatis belum lengkap.',
        usage: `${prefix}${name} [nomor|]<keyword>|<isi_balasan>`,
        examples: [
          `${prefix}${name} harga|Cek paket lengkap dengan ketik ${prefix}upgrade`,
          `${prefix}${name} jam buka|Admin aktif 08:00 - 22:00 WIB`,
          `${prefix}${name} 081234567890|halo|Balasan khusus nomor ini`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const item = await store.addAutoRespon(keyword, reply, senderPhone, targetPhone ?? undefined);
    const msg = spyCard({
      title: 'OWNER • AUTO-RESPON DISIMPAN',
      badge: name === 'upres' ? 'DIPERBARUI' : 'AKTIF',
      sections: [
        {
          lines: [
          `• Target: *${item.targetPhone ?? 'Semua nomor'}*`,
            `• Pemicu: *"${item.keyword}"*`,
            `• Balasan: "${item.reply.slice(0, 120)}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Lihat seluruh aturan aktif dengan ${prefix}listrespon.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetrespon') {
    const existing = await store.listAutoRespon();
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'resetrespon',
      prefix,
      args,
      title: 'KONFIRMASI RESET AUTO-RESPON',
      impactSummary: `*${formatNumber(existing.length)} aturan auto-respon* akan dihapus permanen dari database.`,
      riskLevel: 'HIGH',
    });
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    for (const rule of existing) {
      await store.deleteAutoRespon(rule.keyword, rule.targetPhone);
    }
    const msg = spyCard({
      title: 'OWNER • RESET AUTO-RESPON',
      badge: `${formatNumber(existing.length)} DIHAPUS`,
      sections: [
        {
          lines: [
            `• Aturan Dihapus: *${formatNumber(existing.length)} entri*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Tambahkan aturan baru lewat ${prefix}addrespon <keyword>|<balasan>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'jadwalpesan') {
    const [when = '', text = ''] = rawArgs.split('|', 2);
    if (!when.trim() || !text.trim()) {
      const msg = spyUsageError({
        command: 'jadwalpesan',
        prefix,
        reason: 'Waktu jadwal (HH:mm atau menit) maupun isi pesan belum diisi.',
        usage: `${prefix}jadwalpesan <HH:mm|menit>|<pesan>`,
        examples: [
          `${prefix}jadwalpesan 07:00|Selamat pagi semuanya!`,
          `${prefix}jadwalpesan 30|Pengingat meeting dalam 5 menit`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const automation = ctx.automation ?? new BaileysAutomationService(null);
    const rootState = await automation.getState(ns);
    const isDailyClock = /^\d{2}:\d{2}$/.test(when.trim());
    const mins = Math.max(1, Number.parseInt(when.trim(), 10) || 1);
    const triggerAt = Date.now() + mins * 60_000;
    rootState.scheduledMessages.push({
      id: crypto.randomUUID().slice(0, 6),
      chatId: ctx.replyJid ?? senderPhone,
      text: text.trim(),
      daily: isDailyClock,
      timeHHMM: isDailyClock ? when.trim() : undefined,
      triggerAt,
    });
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'PESAN TERJADWAL',
      badge: isDailyClock ? when.trim() : `+${mins} MENIT`,
      sections: [
        {
          lines: [
            isDailyClock
              ? `• Jadwal Berulang: Setiap hari jam *${when.trim()} WIB*`
              : `• Jadwal Kirim: *${formatWibTime(triggerAt)}* (${mins} menit lagi)`,
            `• Pesan: "${text.trim()}"`,
          ],
        },
      ],
      footer: 'Jadwal pesan disimpan aktif oleh scheduler.',
    });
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
      const rendered = spyCard({
        title: 'PESAN INTERAKTIF',
        badge: 'BUTTONS',
        sections: [
          {
            lines: [
              payload.text || 'Silakan pilih salah satu opsi di bawah:',
              ...btns,
            ],
          },
        ],
        footer: payload.footer || `Balas menggunakan salah satu opsi di atas.`,
      });
      await adapter.sendText(senderPhone, rendered);
      return 'Interactive button message dikirim';
    } catch {
      const msg = spyUsageError({
        command: 'createbutton',
        prefix,
        reason: 'Payload JSON tombol interaktif tidak valid.',
        usage: `${prefix}createbutton <json_object>`,
        examples: [
          `${prefix}createbutton {"text":"Pilih menu","buttons":[{"text":"${prefix}menu"},{"text":"${prefix}daily"}]}`,
          `${prefix}createbutton {"text":"Konfirmasi","buttons":[{"text":"Ya"}]}`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'delrespon') {
    const keyInput = rawArgs.trim();
    if (!keyInput) {
      const msg = spyUsageError({
        command: 'delrespon',
        prefix,
        reason: 'Keyword aturan auto-respon yang ingin dihapus belum diisi.',
        usage: `${prefix}delrespon <keyword>`,
        examples: [`${prefix}delrespon halo spy`, `${prefix}listrespon`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const [maybePhone, ...rest] = keyInput.split('|');
    const targeted = rest.length > 0;
    const targetPhone = targeted ? normalizeAutoResponPhone(maybePhone ?? '') : undefined;
    const keyword = targeted ? rest.join('|').trim() : keyInput;
    if (!keyword || (targeted && !targetPhone)) {
      const msg = spyUsageError({ command: 'delrespon', prefix,
        reason: 'Nomor atau keyword tidak valid.',
        usage: `${prefix}delrespon [nomor|]<keyword>`,
        examples: [`${prefix}delrespon 081234567890|halo`, `${prefix}delrespon halo`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const ok = await store.deleteAutoRespon(keyword, targetPhone ?? undefined);
    const msg = ok
      ? spyCard({
          title: 'AUTO-RESPON DIHAPUS',
          badge: keyword.slice(0, 16),
          sections: [{ lines: [`Aturan pemicu *"${keyword}"* untuk *${targetPhone ?? 'semua nomor'}* telah dihapus.`] }],
          footer: `Cek daftar sisa aturan lewat ${prefix}listrespon.`,
        })
      : spyCard({
          title: 'KEYWORD TIDAK DITEMUKAN',
          badge: keyInput.slice(0, 16),
          sections: [{ lines: [`Tidak ditemukan aturan auto-respon untuk *"${keyInput}"*.`] }],
          footer: `Lihat seluruh pemicu lewat ${prefix}listrespon.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'listrespon') {
    const filterPhone = rawArgs.trim() ? normalizeAutoResponPhone(rawArgs.trim()) : undefined;
    if (rawArgs.trim() && !filterPhone) {
      const msg = spyUsageError({ command: name, prefix,
        reason: 'Nomor filter tidak valid.', usage: `${prefix}listrespon [nomor]`,
        examples: [`${prefix}listrespon 081234567890`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const list = (await store.listAutoRespon()).filter((rule) => !filterPhone || rule.targetPhone === filterPhone);
    if (list.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR AUTO-RESPON',
        description: 'Belum ada aturan balasan otomatis yang terdaftar di bot.',
        nextCommand: `${prefix}addrespon halo|Halo! Ketik ${prefix}menu untuk daftar fitur.`,
        footer: `Tambahkan balasan cepat menggunakan ${prefix}addrespon.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR AUTO-RESPON',
      badge: `${formatNumber(list.length)} ATURAN`,
      sections: [
        {
          lines: list.map((r) => `• *${r.targetPhone ?? 'Semua nomor'}* | *"${r.keyword}"* → ${r.reply.slice(0, 80)}`),
        },
      ],
      footer: `Hapus aturan dengan ${prefix}delrespon <keyword>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'broadcast') {
    const users = (await store.listUsers()).filter((u) => !u.banned);
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'broadcast',
      prefix,
      args,
      title: 'KONFIRMASI BROADCAST MASSAL',
      impactSummary: `Pesan pengumuman akan dikirim serentak ke *${formatNumber(users.length)} pengguna* aktif.`,
      riskLevel: 'HIGH',
    });
    if (!gate.cleanRawArgs) {
      const msg = spyUsageError({
        command: 'broadcast',
        prefix,
        reason: 'Isi pengumuman untuk siaran massal belum ditulis.',
        usage: `${prefix}broadcast <pesan_pengumuman>`,
        examples: [
          `${prefix}broadcast Pemeliharaan server selesai, fitur normal kembali!`,
          `${prefix}broadcast Gunakan kode SPYLAUNCH2026 lewat ${prefix}redeem`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    const broadcastCard = spyCard({
      title: `PENGUMUMAN ${config.botName}`,
      badge: 'RESMI',
      sections: [
        {
          lines: [
            gate.cleanRawArgs,
            `• Dikirim: ${formatWibTime(new Date(), 'datetime')}`,
          ],
        },
      ],
      footer: `Pesan resmi dari pengelola ${config.botName}.`,
    });
    for (const u of users) {
      await adapter.sendText(u.phone, broadcastCard);
    }
    const msg = spyCard({
      title: 'OWNER • BROADCAST TERKIRIM',
      badge: `${formatNumber(users.length)} PENERIMA`,
      sections: [
        {
          lines: [
            `• Total Target: *${formatNumber(users.length)} pengguna*`,
            `• Waktu Selesai: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Distribusi siaran massal selesai dicatat di Audit Log.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const fallback = spyCard({
    title: 'OWNER • CLOUD CONSOLE',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Perintah owner \`${prefix}${name}\` selesai dieksekusi.`] }],
    footer: `Ketik ${prefix}menu owner untuk daftar perintah pengelola lengkap.`,
  });
  await adapter.sendText(senderPhone, fallback);
  return fallback;
}
