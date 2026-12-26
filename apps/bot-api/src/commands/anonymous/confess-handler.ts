import {
  formatWibTime,
  maskPhone,
  spyCard,
  spyEmptyList,
  spyPaywall,
  spyUsageError,
} from '../../core/formatter.js';
import type { CommandExecutionContext } from '../context.js';
import { unwrapWaMessageContent } from '../../utils/wa-media.js';

export async function handleConfessCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, store, user, config, isOwner } = ctx;
  const name = command.name;
  const prefix = config.prefix;

  if (name === 'confessmedia' && !isOwner && !user.premium) {
    const msg = spyPaywall({
      command: name,
      prefix,
      requiredTier: 'PRO',
      creditCost: 5000,
      currentCredits: user.points,
      perkHighlight: 'Kirim lampiran gambar/VN anonim lewat fitur Confess Media tanpa batas harian.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balas') {
    const replyBody = rawArgs.trim();
    if (!replyBody) {
      const msg = spyUsageError({
        command: 'balas',
        prefix,
        reason: 'Isi balasan untuk pengirim menfess belum dimasukkan.',
        usage: `${prefix}balas <isi_balasan>`,
        examples: [
          `${prefix}balas Makasih ya, semangat juga!`,
          `${prefix}balas Haha ketebak deh ini siapa`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const latestTicket = await store.findLatestConfessForTarget(senderPhone);
    if (!latestTicket) {
      const msg = spyEmptyList({
        title: 'KOTAK MENFESS',
        description: 'Belum ada pesan Menfess atau Confess masuk yang dapat dibalas saat ini.',
        nextCommand: `${prefix}confess 62812xxxx901|Halo!`,
        footer: `Mintalah temanmu mengirim menfess atau mulai duluan dengan ${prefix}confess.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const deliveredCard = spyCard({
      title: 'BALASAN ANONIM MASUK',
      badge: `#${latestTicket.id.slice(0, 6)}`,
      sections: [
        {
          lines: [
            `• Isi Balasan: "${replyBody}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Balas lagi atau kirim menfess baru dengan ${prefix}confess.`,
    });
    await adapter.sendText(latestTicket.senderPhone, deliveredCard);

    const ack = spyCard({
      title: 'BALASAN TERKIRIM',
      badge: `#${latestTicket.id.slice(0, 6)}`,
      sections: [
        {
          lines: [
            `• Status: *Terkirim Secara Anonim*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Identitas nomor kamu tetap dirahasiakan dari pengirim awal.',
    });
    await adapter.sendText(senderPhone, ack);
    return `Balas ticket ${latestTicket.id} ke ${latestTicket.senderPhone}`;
  }

  const trimmed = rawArgs.trim().toLowerCase();
  if (trimmed === 'block' || trimmed === 'stop') {
    await store.updateUser(user.phone, { confessBlocked: true });
    const msg = spyCard({
      title: 'CONFESS DIBLOKIR',
      badge: 'AKTIF',
      sections: [
        {
          lines: [
            'Penerimaan pesan Menfess / Confess untuk nomor kamu telah dihentikan.',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}confess unblock kapan saja untuk membuka kembali.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }
  if (trimmed === 'unblock') {
    await store.updateUser(user.phone, { confessBlocked: false });
    const msg = spyCard({
      title: 'CONFESS DIAKTIFKAN',
      badge: 'TERBUKA',
      sections: [
        {
          lines: [
            'Nomor kamu kembali dapat menerima pesan Menfess & Confess anonim.',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}confess block jika ingin memblokir kembali.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const [rawPhone = '', body = ''] = rawArgs.split('|', 2);
  const target = rawPhone.replace(/\D/g, '');
  if (!target || !body.trim()) {
    const msg = spyUsageError({
      command: name,
      prefix,
      reason: 'Nomor tujuan atau isi pesan rahasia belum lengkap dengan pemisah "|".',
      usage: `${prefix}${name} <nomor_wa>|<pesan_rahasia>`,
      examples: [
        `${prefix}${name} 6281234567890|Semangat ujian besok ya!`,
        `${prefix}${name} 6285711223344|Jaga kesehatan selalu.`,
      ],
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'confessmedia' && !ctx.mediaBase64) {
    const msg = spyUsageError({
      command: name,
      prefix,
      reason: 'Lampiran foto atau voice note belum ada.',
      usage: `${prefix}${name} <nomor_wa>|<pesan_rahasia> (kirim bersama media)`,
      examples: [`${prefix}${name} 6281234567890|Foto senja`],
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const targetUser = await store.getUserByPhone(target);
  if (targetUser?.confessBlocked) {
    const msg = spyCard({
      title: 'PENGIRIMAN DITAHAN',
      badge: maskPhone(target),
      sections: [
        {
          lines: [
            `• Target: *${maskPhone(target)}*`,
            '• Status: Penerima memblokir pesan Confess/Menfess masuk.',
          ],
        },
      ],
      footer: 'Hormati privasi pengguna; coba kirim ke penerima lain yang mengaktifkan fitur.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const mediaTag = name === 'confessmedia' ? 'media:attached' : null;
  const ticket = await store.createConfessTicket({
    senderPhone,
    targetPhone: target,
    message: body.trim(),
    mediaPath: mediaTag,
  });

  if (name === 'confessmedia' && ctx.mediaBase64) {
    const clean = ctx.mediaBase64.replace(/^data:[^;]+;base64,/, '');
    const mediaBuffer = Buffer.from(clean, 'base64');
    const captionCard = spyCard({
      title: 'CONFESS MEDIA RAHASIA',
      badge: `#${ticket.id.slice(0, 6)}`,
      sections: [
        {
          lines: [
            `• Pesan: "${body.trim()}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Balas dengan ${prefix}balas <pesan> atau ketik ${prefix}confess block untuk menolak.`,
    });
    const content = unwrapWaMessageContent(ctx.rawMessage?.message);
    const inlineMime = ctx.mediaBase64.match(/^data:([^;]+);base64,/)?.[1];
    const audioMime = content?.audioMessage?.mimetype ?? (inlineMime?.startsWith('audio/') ? inlineMime : undefined);
    if (audioMime) {
      if (ctx.baileysSocket) {
        await ctx.baileysSocket.sendMessage(`${target}@s.whatsapp.net`, {
          audio: mediaBuffer,
          mimetype: audioMime,
          ptt: true,
        });
        await adapter.sendText(target, captionCard);
      } else {
        await adapter.sendDocumentBuffer(target, mediaBuffer, audioMime, 'confess-audio.ogg', captionCard);
      }
    } else {
      const imageMime = content?.imageMessage?.mimetype ?? inlineMime ?? 'image/png';
      await adapter.sendImageBuffer(target, mediaBuffer, imageMime, captionCard);
    }
  } else {
    const inboundCard = spyCard({
      title: `PESAN ${name === 'confess' ? 'CONFESS' : 'MENFESS'} RAHASIA`,
      badge: `#${ticket.id.slice(0, 6)}`,
      sections: [
        {
          lines: [
            `• Isi Pesan: "${body.trim()}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Balas lewat ${prefix}balas <pesan> atau ketik ${prefix}confess block.`,
    });
    await adapter.sendText(target, inboundCard);
  }

  const confirm = spyCard({
    title: 'MENFESS TERKIRIM',
    badge: `#${ticket.id.slice(0, 6)}`,
    sections: [
      {
        lines: [
          `• Tiket ID: \`#${ticket.id.slice(0, 6)}\``,
          `• Penerima: *${maskPhone(target)}*`,
          `• Jenis: *${name === 'confessmedia' ? 'Teks + Media' : 'Teks Anonim'}*`,
          `• Waktu: ${formatWibTime()}`,
        ],
      },
    ],
    footer: `Tunggu balasan langsung masuk otomatis ke chat ini.`,
  });
  await adapter.sendText(senderPhone, confirm);
  return confirm;
}
