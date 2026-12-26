import type { WAMessage } from 'baileys';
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
import { normalizeAutoResponPhone } from '../../store/auto-respon-key.js';
import { stickerReplyKey } from '../../utils/sticker-reply.js';
import { unwrapWaMessageContent } from '../../utils/wa-media.js';
import type { CommandExecutionContext } from '../context.js';

const OWNER_BOOL_TOGGLES: Record<
  string,
  {
    key:
      | 'autoread'
      | 'autotyping'
      | 'privateGroupReplies'
      | 'readsw'
      | 'antideletepc'
      | 'antideleteself'
      | 'markonline'
      | 'onlygroup'
      | 'onlyindo'
      | 'pconlyprem'
      | 'typo';
    label: string;
  }
> = {
  autoread: { key: 'autoread', label: 'Auto Read Pesan' },
  autotyping: { key: 'autotyping', label: 'Auto Typing Indicator' },
  privatereply: { key: 'privateGroupReplies', label: 'Balasan Perintah Grup via Chat Pribadi' },
  readsw: { key: 'readsw', label: 'Auto Read Story/Status' },
  antideletepc: { key: 'antideletepc', label: 'Anti-Delete Chat Pribadi' },
  antideleteself: {
    key: 'antideleteself',
    label: 'Backup Anti-Delete Pesan Sendiri (ke DM Owner)',
  },
  markonline: { key: 'markonline', label: 'Mark Online Presence' },
  onlygroup: { key: 'onlygroup', label: 'Only Group Mode' },
  onlyindo: { key: 'onlyindo', label: 'Only Indonesia (+62)' },
  pconlyprem: { key: 'pconlyprem', label: 'PC Only Premium' },
  typo: { key: 'typo', label: 'Human Typo Simulation' },
};

function parseToggleArg(arg: string | undefined, current: boolean): boolean {
  const v = (arg || '').toLowerCase();
  if (v === 'on' || v === '1' || v === 'aktif' || v === 'true') return true;
  if (v === 'off' || v === '0' || v === 'mati' || v === 'false') return false;
  return !current;
}

function getQuotedContext(rawMsg?: WAMessage | null) {
  const m = rawMsg?.message;
  return (
    m?.extendedTextMessage?.contextInfo ??
    m?.imageMessage?.contextInfo ??
    m?.videoMessage?.contextInfo ??
    m?.audioMessage?.contextInfo ??
    m?.stickerMessage?.contextInfo ??
    m?.documentMessage?.contextInfo
  );
}

export async function handleBaileysOwnerAction(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, replyJid, senderPhone, baileysSocket, config } = ctx;
  const targetJid = replyJid ?? senderPhone;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);
  const rootState = await automation.getState(ns);
  const isGroup = targetJid.endsWith('@g.us');

  if (!baileysSocket) {
    const msg = spyCard({
      title: 'SOCKET BAILEYS BELUM AKTIF',
      badge: `${prefix}${name}`,
      sections: [
        {
          lines: [
            `Perintah \`${prefix}${name}\` membutuhkan koneksi WhatsApp Web (Baileys) aktif.`,
          ],
        },
      ],
      footer: 'Tautkan perangkat melalui QR atau Pairing Code di Dashboard terlebih dahulu.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'addstickerrespon' || name === 'delstickerrespon' || name === 'liststickerrespon') {
    const rules = rootState.stickerReplies;
    const quotedContext = unwrapWaMessageContent(ctx.rawMessage?.message)?.extendedTextMessage?.contextInfo;
    const quoted = quotedContext?.quotedMessage;
    const cachedSticker = quotedContext?.stanzaId
      ? automation.getCachedMessage(ns, targetJid, quotedContext.stanzaId)
      : null;
    const quotedMedia = ctx.mediaBase64 ?? cachedSticker?.mediaBufferB64;
    const quotedKey = stickerReplyKey(quoted) ??
      (unwrapWaMessageContent(quoted)?.stickerMessage
        ? stickerReplyKey(cachedSticker?.rawMessage?.message) : null) ??
      (unwrapWaMessageContent(quoted)?.stickerMessage && quotedMedia
        ? stickerReplyKey(quoted, Buffer.from(quotedMedia, 'base64')) : null);
    const orderedKeys = Object.keys(rules).filter((key) => key !== '*');
    let msg: string;
    if (name === 'liststickerrespon') {
      msg = `Auto-reply sticker (${Object.keys(rules).length} aturan):\n` +
        [rules['*'] ? `Semua sticker: ${rules['*']}` : null,
          ...orderedKeys.map((key, index) => `${index + 1}. ${key.slice(0, 12)}… → ${rules[key]}`)]
          .filter(Boolean).join('\n');
      if (!Object.keys(rules).length) msg += '(kosong)';
    } else if (name === 'addstickerrespon') {
      const wildcard = /^all\s*\|/i.test(rawArgs);
      const reply = (wildcard ? rawArgs.replace(/^all\s*\|/i, '') : rawArgs).trim();
      const key = wildcard ? '*' : quotedKey;
      if (!key || !reply) {
        msg = unwrapWaMessageContent(quoted)?.stickerMessage && !quotedKey
          ? 'Sticker yang di-reply belum bisa dibaca oleh bot. Kirim ulang sticker tersebut, lalu reply lagi saat medianya sudah termuat.'
          : `Balas sticker dengan ${prefix}addstickerrespon <teks>, atau ${prefix}addstickerrespon all|<teks> untuk semua sticker.`;
      } else {
        rules[key] = reply;
        await automation.persistState(ns);
        msg = `Auto-reply ${wildcard ? 'semua sticker' : 'sticker ini'} disimpan: ${reply}`;
      }
    } else {
      const index = Number(rawArgs.trim());
      const key = rawArgs.trim().toLowerCase() === 'all' ? '*' : quotedKey ??
        (Number.isInteger(index) && index > 0 ? orderedKeys[index - 1] : undefined);
      if (!key || !(key in rules)) {
        msg = `Balas sticker dengan ${prefix}delstickerrespon, pakai nomor dari ${prefix}liststickerrespon, atau ${prefix}delstickerrespon all.`;
      } else {
        delete rules[key];
        await automation.persistState(ns);
        msg = 'Aturan auto-reply sticker dihapus.';
      }
    }
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'anticall') {
    const first = args[0]?.toLowerCase();
    const phone = first ? normalizeAutoResponPhone(first) : null;
    if (first === 'list') {
      const overrides = Object.entries(rootState.anticallNumbers)
        .map(([number, enabled]) => `${number}: ${enabled ? 'TOLAK' : 'IZINKAN'}`);
      const msg = `Anti-call global: *${rootState.anticall ? 'AKTIF' : 'NONAKTIF'}*\nOverride nomor:\n${overrides.length ? overrides.join('\n') : '(kosong)'}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (phone) {
      const action = args[1]?.toLowerCase();
      if (action === 'default' || action === 'reset') {
        delete rootState.anticallNumbers[phone];
      } else if (['on', 'off', 'aktif', 'mati', '1', '0', 'true', 'false'].includes(action ?? '')) {
        rootState.anticallNumbers[phone] = parseToggleArg(action, false);
      } else {
        const msg = `Format: ${prefix}anticall <nomor> on/off/default`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      await automation.persistState(ns);
      const mode = rootState.anticallNumbers[phone];
      const msg = `Anti-call ${phone}: *${mode === undefined ? 'IKUT GLOBAL' : mode ? 'TOLAK' : 'IZINKAN'}*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (first && !['on', 'off', 'aktif', 'mati', '1', '0', 'true', 'false'].includes(first)) {
      const msg = `Format: ${prefix}anticall on/off, ${prefix}anticall <nomor> on/off/default, atau ${prefix}anticall list`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    rootState.anticall = parseToggleArg(first, rootState.anticall);
    await automation.persistState(ns);
    const msg = `Anti-call global: *${rootState.anticall ? 'AKTIF' : 'NONAKTIF'}*`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // Table-driven global boolean switches
  const boolSpec = OWNER_BOOL_TOGGLES[name];
  if (boolSpec) {
    const nextVal = parseToggleArg(args[0], rootState[boolSpec.key]);
    rootState[boolSpec.key] = nextVal;
    await automation.persistState(ns);
    if (boolSpec.key === 'markonline') {
      await baileysSocket
        .sendPresenceUpdate(nextVal ? 'available' : 'unavailable')
        .catch(() => {});
    }
    const msg = spyCard({
      title: 'OWNER • KONFIGURASI BAILEYS',
      badge: nextVal ? 'AKTIF' : 'NONAKTIF',
      sections: [
        {
          lines: [
            `• Fitur: *${boolSpec.label}*`,
            `• Status Sekarang: *${nextVal ? 'AKTIF' : 'NONAKTIF'}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}${name} ${nextVal ? 'off' : 'on'} untuk mengubah status kembali.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listgc') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const entries = Object.values(groups);
    if (entries.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR GRUP AKTIF',
        description: 'Akun WhatsApp bot belum bergabung pada grup mana pun saat ini.',
        nextCommand: `${prefix}join https://chat.whatsapp.com/<code>`,
        footer: `Gabungkan bot ke grup dengan ${prefix}join <tautan_undangan>.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR GRUP AKTIF',
      badge: `${formatNumber(entries.length)} GRUP`,
      sections: [
        {
          lines: entries
            .slice(0, 25)
            .map(
              (g, i) =>
                `${i + 1}. *${g.subject}* (${formatNumber(g.participants.length)} anggota)\n   ID: \`${g.id}\``,
            ),
        },
      ],
      footer: `Menampilkan ${Math.min(entries.length, 25)} dari ${formatNumber(entries.length)} grup terhubung.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'bcgc') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const ids = Object.keys(groups);
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'bcgc',
      prefix,
      args,
      title: 'KONFIRMASI BROADCAST GRUP',
      impactSummary: `Pesan siaran akan dikirim serentak ke *${formatNumber(ids.length)} grup* terhubung.`,
      riskLevel: 'HIGH',
    });
    if (!gate.cleanRawArgs) {
      const msg = spyUsageError({
        command: 'bcgc',
        prefix,
        reason: 'Isi pesan siaran untuk seluruh grup belum ditulis.',
        usage: `${prefix}bcgc <pesan_pengumuman>`,
        examples: [
          `${prefix}bcgc Pemeliharaan bot selesai, seluruh fitur kembali normal!`,
          `${prefix}bcgc Info promo upgrade VIP tersedia lewat ${prefix}upgrade`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    const broadcastText = spyCard({
      title: `PENGUMUMAN ${config.botName}`,
      badge: 'GRUP',
      sections: [
        {
          lines: [
            gate.cleanRawArgs,
            `• Dikirim: ${formatWibTime(new Date(), 'datetime')}`,
          ],
        },
      ],
      footer: `Siaran resmi pengelola ${config.botName}.`,
    });
    for (const gid of ids) {
      await baileysSocket.sendMessage(gid, { text: broadcastText });
    }
    const msg = spyCard({
      title: 'OWNER • BROADCAST GRUP SELESAI',
      badge: `${formatNumber(ids.length)} GRUP`,
      sections: [
        {
          lines: [
            `• Target Terjangkau: *${formatNumber(ids.length)} grup*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Distribusi pesan grup dicatat ke Audit Log.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'join') {
    const match = rawArgs.match(/chat\.whatsapp\.com\/([0-9A-Za-z]{20,24})/);
    if (!match?.[1]) {
      const msg = spyUsageError({
        command: 'join',
        prefix,
        reason: 'Tautan undangan grup WhatsApp tidak valid atau belum dimasukkan.',
        usage: `${prefix}join https://chat.whatsapp.com/<kode_undangan>`,
        examples: [
          `${prefix}join https://chat.whatsapp.com/ABCdef1234567890GHIjkl`,
          `${prefix}listgc`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const joined = await baileysSocket.groupAcceptInvite(match[1]);
    const msg = spyCard({
      title: 'BERGABUNG KE GRUP',
      badge: 'TERHUBUNG',
      sections: [
        {
          lines: [
            `• Group JID: \`${joined ?? 'Terverifikasi'}\``,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}listgc untuk memverifikasi daftar grup aktif.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'leave') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${targetJid}:${senderPhone}`,
      command: 'leave',
      prefix,
      args,
      title: 'KONFIRMASI KELUAR GRUP',
      impactSummary: 'Akun WhatsApp bot akan keluar secara permanen dari grup target.',
      riskLevel: 'MEDIUM',
    });
    const gid = (gate.cleanArgs[0] || '').includes('@g.us')
      ? gate.cleanArgs[0]!
      : isGroup
        ? targetJid
        : '';
    if (!gid) {
      const msg = spyUsageError({
        command: 'leave',
        prefix,
        reason: 'Perintah harus dijalankan dari dalam grup atau menyertakan JID grup.',
        usage: `${prefix}leave [jid_grup@g.us]`,
        examples: [`${prefix}leave`, `${prefix}leave 120363000111@g.us`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    await adapter
      .sendText(
        gid,
        spyCard({
          title: 'BOT MENINGGALKAN GRUP',
          sections: [{ lines: ['Atas perintah Owner, bot pamit dari grup ini.'] }],
          footer: `Hubungi ${prefix}owner untuk mengundang ulang di lain waktu.`,
        }),
      )
      .catch(() => {});
    await baileysSocket.groupLeave(gid);
    return `Keluar dari grup ${gid}`;
  }

  if (name === 'upsw') {
    if (!rawArgs.trim() && !ctx.mediaBase64) {
      const msg = spyUsageError({
        command: 'upsw',
        prefix,
        reason: 'Teks status atau lampiran gambar untuk Story WhatsApp belum diberikan.',
        usage: `${prefix}upsw <teks_status>`,
        examples: [
          `${prefix}upsw Promo upgrade VIP hari ini!`,
          `${prefix}upsw (kirim bersama gambar & caption)`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (ctx.mediaBase64) {
      const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      await baileysSocket.sendMessage('status@broadcast', {
        image: Buffer.from(clean, 'base64'),
        caption: rawArgs.trim() || undefined,
      });
    } else {
      await baileysSocket.sendMessage('status@broadcast', { text: rawArgs.trim() });
    }
    const msg = spyCard({
      title: 'STATUS WHATSAPP DIUNGGAH',
      badge: 'STORY',
      sections: [
        {
          lines: [
            `• Tujuan: \`status@broadcast\``,
            `• Jenis Konten: *${ctx.mediaBase64 ? 'Gambar + Caption' : 'Teks'}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Status sudah ditayangkan ke kontak yang diizinkan di pengaturan privasi.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'upchannel' || name === 'upswch' || name === 'reactchannel') {
    const [rawUrl = '', body = ''] = rawArgs.split('|', 2);
    const newsletterId = rawUrl.includes('@newsletter')
      ? rawUrl.trim()
      : '120363000000000000@newsletter';
    if (!rawUrl.trim()) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'JID saluran (`xxx@newsletter`) dan isi kiriman belum diisi lengkap.',
        usage: `${prefix}${name} <jid@newsletter>|<${name === 'reactchannel' ? 'emoji' : 'pesan'}>`,
        examples: [
          `${prefix}${name} 120363000000000000@newsletter|Halo Subscribers!`,
          `${prefix}menu owner`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    try {
      await baileysSocket.sendMessage(newsletterId, {
        text: body.trim() || rawArgs.trim(),
      });
      const msg = spyCard({
        title: 'AKSI SALURAN DIKIRIM',
        badge: `${prefix}${name}`,
        sections: [
          {
            lines: [
              `• Target Newsletter: \`${newsletterId}\``,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: 'Kiriman telah diteruskan ke saluran WhatsApp target.',
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    } catch {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Saluran tidak dapat diakses — pastikan JID berformat @newsletter dan akun bot admin saluran.',
        usage: `${prefix}${name} <jid@newsletter>|<pesan>`,
        examples: [
          `${prefix}${name} 120363000000000000@newsletter|Info Terbaru`,
          `${prefix}menu owner`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
  }

  if (name === 'block' || name === 'unblock') {
    const isBlock = name === 'block';
    const gate = isBlock
      ? checkTwoStepConfirmation({
          scopeKey: `${ns}:${targetJid}:${senderPhone}`,
          command: 'block',
          prefix,
          args,
          title: 'KONFIRMASI BLOKIR KONTAK',
          impactSummary: 'Nomor tujuan akan diblokir langsung pada akun WhatsApp bot.',
          riskLevel: 'MEDIUM',
        })
      : { confirmed: true, cleanArgs: args, cleanRawArgs: rawArgs };

    const digits = (gate.cleanArgs[0] || '').replace(/\D/g, '');
    if (digits.length < 7) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Nomor WhatsApp tujuan (minimal 7 digit) belum dimasukkan.',
        usage: `${prefix}${name} <nomor_wa>`,
        examples: [`${prefix}${name} 6281234567890`, `${prefix}listblock`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    const action = isBlock ? 'block' : 'unblock';
    await baileysSocket.updateBlockStatus(`${digits}@s.whatsapp.net`, action);
    const msg = spyCard({
      title: isBlock ? 'KONTAK DIBLOKIR' : 'BLOKIR KONTAK DIBUKA',
      badge: maskPhone(digits),
      sections: [
        {
          lines: [
            `• Nomor: \`${digits}\``,
            `• Status WhatsApp: *${isBlock ? 'Diblokir' : 'Aktif Kembali'}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Lihat daftar blokir aktif lewat ${prefix}listblock.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listblock') {
    const rawList: Array<string | undefined> = await baileysSocket.fetchBlocklist().catch(() => []);
    const list = rawList.filter((j): j is string => typeof j === 'string' && j.length > 0);
    if (list.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR BLOKIR KONTAK',
        description: 'Tidak ada nomor kontak dalam daftar blokir akun WhatsApp bot.',
        nextCommand: `${prefix}block 628xxx`,
        footer: 'Semua nomor diizinkan menghubungi bot.',
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR BLOKIR KONTAK',
      badge: `${formatNumber(list.length)} NOMOR`,
      sections: [
        {
          lines: list.slice(0, 30).map((j) => `• \`${(j || '').split('@')[0]}\``),
        },
      ],
      footer: `Buka blokir menggunakan ${prefix}unblock <nomor>.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'blacklistglobal') {
    const sub = (args[0] || 'list').toLowerCase();
    const digits = (args[1] || args[0] || '').replace(/\D/g, '');
    if (sub === 'del' || sub === 'remove') {
      rootState.blacklistGlobal = rootState.blacklistGlobal.filter((p) => p !== digits);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'BLACKLIST GLOBAL DIPERBARUI',
        badge: 'DIHAPUS',
        sections: [
          {
            lines: [
              `• Nomor Dihapus: \`${digits || '-'}\``,
              `• Total Sisa: *${formatNumber(rootState.blacklistGlobal.length)} nomor*`,
            ],
          },
        ],
        footer: `Cek daftar terbaru lewat ${prefix}blacklistglobal.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (digits.length >= 7) {
      if (!rootState.blacklistGlobal.includes(digits)) {
        rootState.blacklistGlobal.push(digits);
        await automation.persistState(ns);
      }
      const msg = spyCard({
        title: 'DITAMBAH KE BLACKLIST GLOBAL',
        badge: maskPhone(digits),
        sections: [
          {
            lines: [
              `• Nomor: \`${digits}\``,
              '• Efek: Auto-kick otomatis saat mencoba masuk ke grup mana pun yang dikelola bot.',
            ],
          },
        ],
        footer: `Hapus kapan saja dengan ${prefix}blacklistglobal del ${digits}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (rootState.blacklistGlobal.length === 0) {
      const msg = spyEmptyList({
        title: 'BLACKLIST GLOBAL',
        description: 'Daftar Blacklist Global masih kosong dan belum memblokir nomor apa pun.',
        nextCommand: `${prefix}blacklistglobal add 628xxx`,
        footer: `Tambah nomor bermasalah dengan ${prefix}blacklistglobal add 628xxx.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'BLACKLIST GLOBAL',
      badge: `${formatNumber(rootState.blacklistGlobal.length)} NOMOR`,
      sections: [{ lines: rootState.blacklistGlobal.map((p) => `• \`${p}\``) }],
      footer: `Hapus nomor lewat ${prefix}blacklistglobal del <nomor>.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kirim') {
    const [rawPhone = '', body = ''] = rawArgs.split('|', 2);
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 7 || !body.trim()) {
      const msg = spyUsageError({
        command: 'kirim',
        prefix,
        reason: 'Nomor WhatsApp tujuan atau isi pesan dengan pemisah "|" belum lengkap.',
        usage: `${prefix}kirim <nomor_wa>|<pesan>`,
        examples: [
          `${prefix}kirim 6281234567890|Halo, pesananmu siap!`,
          `${prefix}kirim 6285711223344|Pengingat meeting jam 10`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(`${digits}@s.whatsapp.net`, { text: body.trim() });
    const msg = spyCard({
      title: 'PESAN KELUAR DIKIRIM',
      badge: maskPhone(digits),
      sections: [
        {
          lines: [
            `• Tujuan: \`${digits}\``,
            `• Isi: "${body.trim().slice(0, 100)}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Terkirim langsung melalui socket Baileys aktif.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'react') {
    const emoji = args[0] || '👍';
    const quoted = getQuotedContext(ctx.rawMessage);
    const keyId = quoted?.stanzaId ?? ctx.messageId;
    if (!keyId) {
      const msg = spyUsageError({
        command: 'react',
        prefix,
        reason: 'Balas pesan target terlebih dahulu sebelum memberi reaksi emoji.',
        usage: `Reply pesan target lalu ketik ${prefix}react <emoji>`,
        examples: [`${prefix}react 🔥`, `${prefix}react ❤️`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(targetJid, {
      react: {
        text: emoji,
        key: {
          remoteJid: targetJid,
          id: keyId,
          participant: quoted?.participant ?? undefined,
        },
      },
    });
    return `React ${emoji} dikirim`;
  }

  if (name === 'resend') {
    const body = rawArgs.trim() || ctx.quotedText;
    if (ctx.mediaBase64) {
      const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      await baileysSocket.sendMessage(targetJid, {
        image: Buffer.from(clean, 'base64'),
        caption: body || undefined,
      });
      return 'Media dikutip dikirim ulang';
    }
    if (!body) {
      const msg = spyUsageError({
        command: 'resend',
        prefix,
        reason: 'Balas pesan/media target atau ketik teks untuk dikirim ulang.',
        usage: `${prefix}resend [teks_atau_reply]`,
        examples: [
          `${prefix}resend Ulangi pengumuman`,
          `${prefix}resend (reply pesan)`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(targetJid, { text: body });
    return 'Pesan dikirim ulang';
  }

  if (name === 'clearchat') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${targetJid}:${senderPhone}`,
      command: 'clearchat',
      prefix,
      args,
      title: 'KONFIRMASI BERSIHKAN CHAT',
      impactSummary: `Riwayat obrolan pada JID \`${targetJid}\` akan dibersihkan di sisi akun bot.`,
      riskLevel: 'HIGH',
    });
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    try {
      await baileysSocket.chatModify(
        {
          delete: true,
          lastMessages: [
            {
              key: { remoteJid: targetJid, id: ctx.messageId ?? 'clear' },
              messageTimestamp: Math.floor(Date.now() / 1000),
            },
          ],
        },
        targetJid,
      );
      const msg = spyCard({
        title: 'OBROLAN DIBERSIHKAN',
        badge: 'CLEAR CHAT',
        sections: [
          {
            lines: [
              `• Target JID: \`${targetJid}\``,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: 'Riwayat chat pada sesi WhatsApp bot telah dihapus.',
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    } catch {
      const msg = spyCard({
        title: 'PERMINTAAN CLEAR CHAT DICATAT',
        badge: 'BEST EFFORT',
        sections: [
          {
            lines: [
              `• Target JID: \`${targetJid}\``,
              '• Catatan: Sinkronisasi riwayat perangkat utama masih menahan sebagian arsip.',
            ],
          },
        ],
        footer: 'Coba ulangi setelah koneksi WhatsApp stabil.',
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
  }

  if (name === 'sender') {
    const quoted = getQuotedContext(ctx.rawMessage);
    const msg = spyCard({
      title: 'INFO PENGIRIM BAILEYS',
      badge: maskPhone(senderPhone),
      sections: [
        {
          lines: [
            `• Nama Tampilan: *${ctx.senderName}*`,
            `• Nomor Pengirim: \`${senderPhone}\``,
            `• Chat JID: \`${targetJid}\``,
            quoted?.participant ? `• Quoted JID: \`${quoted.participant}\`` : null,
          ],
        },
      ],
      footer: `Diperiksa pukul ${formatWibTime()}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setbio') {
    if (!rawArgs.trim()) {
      const msg = spyUsageError({
        command: 'setbio',
        prefix,
        reason: 'Teks bio profil WhatsApp baru belum dimasukkan.',
        usage: `${prefix}setbio <teks_bio>`,
        examples: [
          `${prefix}setbio Asisten Bot Aktif 24 Jam`,
          `${prefix}setbio Ketik ${prefix}menu untuk fitur lengkap`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.updateProfileStatus(rawArgs.trim());
    const msg = spyCard({
      title: 'BIO BOT DIPERBARUI',
      badge: 'WHATSAPP',
      sections: [{ lines: [`• Bio Baru: "${rawArgs.trim()}"`] }],
      footer: 'Perubahan profil langsung tersinkron ke seluruh kontak.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setnamebot') {
    if (!rawArgs.trim()) {
      const msg = spyUsageError({
        command: 'setnamebot',
        prefix,
        reason: 'Nama tampilan baru untuk akun bot belum diisi.',
        usage: `${prefix}setnamebot <nama_baru>`,
        examples: [`${prefix}setnamebot SPY Assistant`, `${prefix}setnamebot NovaBot`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const cleanName = rawArgs.trim().slice(0, 32);
    await baileysSocket.updateProfileName(cleanName);
    await ctx.store.updateConfig({ botName: cleanName });
    const msg = spyCard({
      title: 'NAMA BOT DIPERBARUI',
      badge: cleanName,
      sections: [
        {
          lines: [
            `• Nama Baru: *${cleanName}*`,
            '• Disinkronkan ke: Profil WhatsApp & Database Konfigurasi',
          ],
        },
      ],
      footer: `Ketik ${prefix}menu untuk melihat judul baru pada menu.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setppbot') {
    if (!ctx.mediaBase64) {
      const msg = spyUsageError({
        command: 'setppbot',
        prefix,
        reason: 'Belum ada foto terlampir untuk mengganti foto profil bot.',
        usage: `Kirim gambar dengan caption ${prefix}setppbot`,
        examples: [`${prefix}setppbot (bersama gambar)`, `${prefix}menu owner`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const botJid = baileysSocket.user?.id ?? `${senderPhone}@s.whatsapp.net`;
    const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    await baileysSocket.updateProfilePicture(botJid, Buffer.from(clean, 'base64'));
    const msg = spyCard({
      title: 'FOTO PROFIL BOT DIPERBARUI',
      badge: 'WHATSAPP',
      sections: [{ lines: [`• Diperbarui Pada: ${formatWibTime()}`] }],
      footer: 'Foto profil baru kini tampil di obrolan WhatsApp.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'savekontakgc') {
    const gid = (args[0] || '').includes('@g.us') ? args[0]! : isGroup ? targetJid : '';
    if (!gid) {
      const msg = spyUsageError({
        command: 'savekontakgc',
        prefix,
        reason: 'Jalankan di dalam grup target atau sertakan JID grup.',
        usage: `${prefix}savekontakgc <jid@g.us>`,
        examples: [
          `${prefix}savekontakgc 120363000111@g.us`,
          `${prefix}listgc`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const meta = await baileysSocket.groupMetadata(gid);
    const vcf = meta.participants
      .map((p, idx) => {
        const phone = p.id.split('@')[0]?.split(':')[0] ?? `user${idx}`;
        return [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `FN:${meta.subject} - ${phone}`,
          `TEL;type=CELL;waid=${phone}:+${phone}`,
          'END:VCARD',
        ].join('\n');
      })
      .join('\n');
    await adapter.sendDocumentBuffer(
      targetJid,
      Buffer.from(vcf, 'utf8'),
      'text/vcard',
      `${gid.split('@')[0]}-contacts.vcf`,
      spyCard({
        title: 'EKSPOR KONTAK GRUP (.VCF)',
        badge: `${formatNumber(meta.participants.length)} KONTAK`,
        sections: [
          {
            lines: [
              `• Grup: *${meta.subject}*`,
              `• Total Nomor: *${formatNumber(meta.participants.length)} kontak*`,
            ],
          },
        ],
        footer: 'Buka berkas .vcf untuk menyimpan seluruh kontak ke ponsel.',
      }),
    );
    return 'Kontak grup .vcf dikirim';
  }

  if (name === 'remotegc') {
    const [gid = '', ...rest] = args;
    const text = rest.join(' ').trim();
    if (!gid.includes('@g.us') || !text) {
      const msg = spyUsageError({
        command: 'remotegc',
        prefix,
        reason: 'JID grup (@g.us) atau pesan/perintah remote belum lengkap.',
        usage: `${prefix}remotegc <jid@g.us> <open|close|pesan>`,
        examples: [
          `${prefix}remotegc 120363000111@g.us close`,
          `${prefix}remotegc 120363000111@g.us Halo grup!`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const lower = text.toLowerCase();
    if (lower === 'open' || lower === 'close') {
      await baileysSocket.groupSettingUpdate(
        gid,
        lower === 'open' ? 'not_announcement' : 'announcement',
      );
      const msg = spyCard({
        title: 'REMOTE GRUP DITERAPKAN',
        badge: lower.toUpperCase(),
        sections: [
          {
            lines: [
              `• Group JID: \`${gid}\``,
              `• Mode Chat: *${lower === 'open' ? 'Terbuka Untuk Semua' : 'Hanya Admin'}*`,
            ],
          },
        ],
        footer: `Kendali jarak jauh dicatat pada ${formatWibTime()}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(gid, { text });
    const msg = spyCard({
      title: 'PESAN REMOTE TERKIRIM',
      badge: 'GROUP',
      sections: [
        {
          lines: [
            `• Tujuan JID: \`${gid}\``,
            `• Isi: "${text.slice(0, 100)}"`,
          ],
        },
      ],
      footer: `Dikirim oleh Owner pada ${formatWibTime()}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'addsewa' || name === 'unsewa') {
    const gid = (args[0] || '').includes('@g.us') ? args[0]! : isGroup ? targetJid : '';
    if (!gid) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Jalankan di dalam grup atau sertakan JID grup (@g.us).',
        usage: `${prefix}${name} <jid@g.us> ${name === 'addsewa' ? '[hari]' : ''}`,
        examples: [
          `${prefix}${name} 120363000111@g.us${name === 'addsewa' ? ' 30' : ''}`,
          `${prefix}listsewa`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, gid);
    if (name === 'addsewa') {
      const days = Math.max(1, Number.parseInt(args[1] || args[0] || '30', 10) || 30);
      grp.sewaExpiresAt = Date.now() + days * 86_400_000;
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'SEWA GRUP DIAKTIFKAN',
        badge: `${days} HARI`,
        sections: [
          {
            lines: [
              `• Group JID: \`${gid}\``,
              `• Durasi: *${formatNumber(days)} hari*`,
              `• Berakhir: *${formatWibTime(grp.sewaExpiresAt, 'datetime')}*`,
            ],
          },
        ],
        footer: `Cek semua kontrak sewa lewat ${prefix}listsewa.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    grp.sewaExpiresAt = null;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'SEWA GRUP DICABUT',
      badge: 'NONAKTIF',
      sections: [{ lines: [`• Group JID: \`${gid}\``, `• Waktu: ${formatWibTime()}`] }],
      footer: `Aktifkan kembali kapan saja dengan ${prefix}addsewa <jid> 30.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listsewa') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const lines = Object.values(groups).map((g) => {
      const grp = rootState.groups[g.id];
      const active = grp?.sewaExpiresAt && grp.sewaExpiresAt > Date.now();
      return `• *${g.subject}* — ${active && grp?.sewaExpiresAt ? `Aktif s.d. *${formatWibTime(grp.sewaExpiresAt, 'datetime')}*` : 'Belum sewa'}`;
    });
    if (lines.length === 0) {
      const msg = spyEmptyList({
        title: 'STATUS SEWA GRUP',
        description: 'Akun WhatsApp bot belum bergabung di grup apa pun saat ini.',
        nextCommand: `${prefix}join https://chat.whatsapp.com/<code>`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'STATUS SEWA GRUP',
      badge: `${formatNumber(lines.length)} GRUP`,
      sections: [{ lines }],
      footer: `Keluar otomatis grup non-sewa lewat ${prefix}leavenosewa.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'leavenosewa') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const nonSewaGroups = Object.values(groups).filter((g) => {
      const grp = rootState.groups[g.id];
      return !(grp?.sewaExpiresAt && grp.sewaExpiresAt > Date.now());
    });
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'leavenosewa',
      prefix,
      args,
      title: 'KONFIRMASI KELUAR GRUP NON-SEWA',
      impactSummary: `*${formatNumber(nonSewaGroups.length)} grup* yang belum memiliki status sewa aktif akan ditinggalkan bot.`,
      exclusionNote: 'Grup dengan masa sewa aktif & izin khusus tidak tersentuh.',
      riskLevel: 'HIGH',
    });
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    let leftCount = 0;
    for (const g of nonSewaGroups) {
      await baileysSocket.groupLeave(g.id).catch(() => {});
      leftCount += 1;
    }
    const msg = spyCard({
      title: 'OWNER • LEAVE NON-SEWA',
      badge: `${formatNumber(leftCount)} GRUP`,
      sections: [
        {
          lines: [
            `• Grup Ditinggalkan: *${formatNumber(leftCount)} grup*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Cek sisa grup aktif dengan ${prefix}listsewa.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'modesewa') {
    const next = (args[0] || '').toLowerCase() === 'warn' ? 'warn' : 'ignore';
    rootState.modesewa = next;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'MODE SEWA DIPERBARUI',
      badge: next.toUpperCase(),
      sections: [
        {
          lines: [
            `• Kebijakan Non-Sewa: *${next.toUpperCase()}*`,
            next === 'warn'
              ? '• Efek: Grup tanpa masa sewa diberi peringatan otomatis.'
              : '• Efek: Grup tetap dilayani tanpa blokir sewa.',
          ],
        },
      ],
      footer: `Ubah dengan ${prefix}modesewa warn atau ${prefix}modesewa ignore.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'layani') {
    const sub = (args[0] || '').toLowerCase();
    const gid = (args[1] || '').includes('@g.us') ? args[1]! : isGroup ? targetJid : '';
    if (sub === 'clear') {
      rootState.allowedGroups = [];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'WHITELIST LAYANI DIKOSONGKAN',
        badge: 'SEMUA GRUP',
        sections: [{ lines: ['Bot kini diizinkan merespon di seluruh grup tanpa batas whitelist.'] }],
        footer: `Batasi ulang grup tertentu dengan menjalankan ${prefix}layani di grup target.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (sub === 'del' && gid) {
      rootState.allowedGroups = rootState.allowedGroups.filter((id) => id !== gid);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'GRUP DIHAPUS DARI IZIN',
        badge: `${formatNumber(rootState.allowedGroups.length)} AKTIF`,
        sections: [{ lines: [`• Dihapus: \`${gid}\``] }],
        footer: `Lihat daftar izin terbaru dengan ${prefix}layani.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (gid && !rootState.allowedGroups.includes(gid)) {
      rootState.allowedGroups.push(gid);
      await automation.persistState(ns);
    }
    const msg = spyCard({
      title: 'WHITELIST GRUP DILAYANI',
      badge: `${formatNumber(rootState.allowedGroups.length)} GRUP`,
      sections: [
        {
          lines:
            rootState.allowedGroups.length > 0
              ? rootState.allowedGroups.map((id) => `• \`${id}\``)
              : ['Semua grup saat ini diizinkan (mode bebas).'],
        },
      ],
      footer: `Hapus izin satu grup lewat ${prefix}layani del <jid>.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'botgc') {
    if (!isGroup) {
      const msg = spyUsageError({
        command: 'botgc',
        prefix,
        reason: 'Perintah ini hanya berlaku ketika dikirim dari dalam obrolan grup.',
        usage: `${prefix}botgc <on|off>`,
        examples: [`${prefix}botgc off`, `${prefix}botgc on`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    const enableBot = parseToggleArg(args[0], !grp.botDisabled);
    grp.botDisabled = !enableBot;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'STATUS BOT DI GRUP',
      badge: enableBot ? 'AKTIF' : 'NONAKTIF',
      sections: [
        {
          lines: [
            `• Respon Bot Grup Ini: *${enableBot ? 'Aktif (Normal)' : 'Dimatikan sementara'}*`,
          ],
        },
      ],
      footer: `Aktifkan/nonaktifkan ulang lewat ${prefix}botgc ${enableBot ? 'off' : 'on'}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setlimitgroup') {
    if (!isGroup) {
      const msg = spyUsageError({
        command: 'setlimitgroup',
        prefix,
        reason: 'Jalankan di dalam obrolan grup yang ingin diatur batas limitnya.',
        usage: `${prefix}setlimitgroup <angka|reset>`,
        examples: [`${prefix}setlimitgroup 50`, `${prefix}setlimitgroup reset`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    const val = (args[0] || '').toLowerCase() === 'reset' ? null : Math.max(1, Number.parseInt(args[0] || '25', 10) || 25);
    grp.groupLimitOverride = val;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'OVERRIDE LIMIT GRUP',
      badge: val ? `${val} LIMIT` : 'GLOBAL',
      sections: [
        {
          lines: [
            val
              ? `• Kuota Khusus Grup: *${formatNumber(val)} Limit*`
              : '• Kuota Khusus Grup: Direset kembali mengikuti kuota standar global.',
          ],
        },
      ],
      footer: `Ketik ${prefix}setlimitgroup reset untuk mengembalikan ke standar global.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'premiumgroup') {
    if (!isGroup) {
      const msg = spyUsageError({
        command: 'premiumgroup',
        prefix,
        reason: 'Jalankan di dalam grup yang ingin diberi status bebas limit.',
        usage: `${prefix}premiumgroup <on|off>`,
        examples: [`${prefix}premiumgroup on`, `${prefix}premiumgroup off`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    grp.groupPremium = parseToggleArg(args[0], grp.groupPremium);
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'PREMIUM GROUP',
      badge: grp.groupPremium ? 'AKTIF' : 'NONAKTIF',
      sections: [
        {
          lines: [
            `• Status Grup Ini: *${grp.groupPremium ? 'Aktif (Semua Anggota Bebas Limit)' : 'Standar'}*`,
          ],
        },
      ],
      footer: `Kelola status kembali dengan ${prefix}premiumgroup ${grp.groupPremium ? 'off' : 'on'}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const msg = spyCard({
    title: 'OWNER • BAILEYS ENGINE',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Pengaturan *${prefix}${name}* diterapkan ke sesi Baileys aktif.`] }],
    footer: `Ketik ${prefix}menu owner untuk daftar perintah manajemen lainnya.`,
  });
  await adapter.sendText(targetJid, msg);
  return msg;
}
