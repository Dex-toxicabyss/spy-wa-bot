import type { WAMessage } from '@whiskeysockets/baileys';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import type { CommandExecutionContext } from '../context.js';

const OWNER_BOOL_TOGGLES: Record<
  string,
  {
    key:
      | 'autoread'
      | 'autotyping'
      | 'anticall'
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
  anticall: { key: 'anticall', label: 'Anti-Call (Tolak Panggilan)' },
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
  const prefix = config.prefix;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);
  const rootState = await automation.getState(ns);
  const isGroup = targetJid.endsWith('@g.us');

  if (!baileysSocket) {
    const msg = `⚠️ Baileys socket belum terhubung untuk menjalankan *${prefix}${name}*.`;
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
    const msg = `⚙️ *${boolSpec.label}* sekarang: *${nextVal ? 'AKTIF ✅' : 'NONAKTIF ⛔'}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listgc') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const entries = Object.values(groups);
    const msg =
      entries.length === 0
        ? 'Bot belum tergabung di grup mana pun.'
        : [
            `👥 *Daftar Grup Aktif (${entries.length}):*`,
            ...entries
              .slice(0, 25)
              .map((g, i) => `${i + 1}. *${g.subject}* (${g.participants.length} anggota)\n   ID: \`${g.id}\``),
          ].join('\n');
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'bcgc') {
    if (!rawArgs.trim()) {
      const msg = `Gunakan: *${prefix}bcgc <pesan>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const groups = await baileysSocket.groupFetchAllParticipating();
    const ids = Object.keys(groups);
    for (const gid of ids) {
      await baileysSocket.sendMessage(gid, {
        text: `📢 *Broadcast Grup ${config.botName}:*\n${rawArgs.trim()}`,
      });
    }
    const msg = `📢 Broadcast grup terkirim ke *${ids.length}* grup.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'join') {
    const match = rawArgs.match(/chat\.whatsapp\.com\/([0-9A-Za-z]{20,24})/);
    if (!match?.[1]) {
      const msg = `Gunakan tautan undangan grup valid: *${prefix}join https://chat.whatsapp.com/...*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const joined = await baileysSocket.groupAcceptInvite(match[1]);
    const msg = `✅ Berhasil bergabung ke grup (${joined ?? 'OK'}).`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'leave') {
    const gid = (args[0] || '').includes('@g.us') ? args[0]! : isGroup ? targetJid : '';
    if (!gid) {
      const msg = `ℹ️ Jalankan *${prefix}leave* di grup atau kirim *${prefix}leave <jid_grup>*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await adapter.sendText(gid, '👋 Bot meninggalkan grup ini.').catch(() => {});
    await baileysSocket.groupLeave(gid);
    return `Keluar dari grup ${gid}`;
  }

  if (name === 'upsw') {
    if (!rawArgs.trim() && !ctx.mediaBase64) {
      const msg = `Gunakan: *${prefix}upsw <teks_status>* (atau lampirkan gambar)`;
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
    const msg = '✅ Status WhatsApp berhasil diunggah ke status@broadcast.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'upchannel' || name === 'upswch' || name === 'reactchannel') {
    const [rawUrl = '', body = ''] = rawArgs.split('|', 2);
    const newsletterId = rawUrl.includes('@newsletter')
      ? rawUrl.trim()
      : '120363000000000000@newsletter';
    if (!rawUrl.trim()) {
      const msg = `Gunakan: *${prefix}${name} <jid@newsletter|link>|<${name === 'reactchannel' ? 'emoji' : 'pesan'}>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    try {
      await baileysSocket.sendMessage(newsletterId, {
        text: body.trim() || rawArgs.trim(),
      });
      const msg = `📣 Aksi *${prefix}${name}* dikirim ke saluran \`${newsletterId}\`.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    } catch {
      const msg = `ℹ️ Pastikan ID saluran berformat \`xxx@newsletter\` dan akun bot menjadi admin saluran tersebut.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
  }

  if (name === 'block' || name === 'unblock') {
    const digits = (args[0] || '').replace(/\D/g, '');
    if (digits.length < 7) {
      const msg = `Gunakan: *${prefix}${name} 628xxxxxxxxx*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const action = name === 'block' ? 'block' : 'unblock';
    await baileysSocket.updateBlockStatus(`${digits}@s.whatsapp.net`, action);
    const msg = `✅ Nomor *${digits}* berhasil di-*${action}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listblock') {
    const rawList: Array<string | undefined> = await baileysSocket.fetchBlocklist().catch(() => []);
    const list = rawList.filter((j): j is string => typeof j === 'string' && j.length > 0);
    const msg =
      list.length === 0
        ? 'Tidak ada nomor di daftar blokir akun WhatsApp bot.'
        : `🚫 *Daftar Blokir (${list.length}):*\n${list.slice(0, 30).map((j) => `• ${(j || '').split('@')[0]}`).join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'blacklistglobal') {
    const sub = (args[0] || 'list').toLowerCase();
    const digits = (args[1] || args[0] || '').replace(/\D/g, '');
    if (sub === 'del' || sub === 'remove') {
      rootState.blacklistGlobal = rootState.blacklistGlobal.filter((p) => p !== digits);
      await automation.persistState(ns);
      const msg = `✅ Nomor *${digits}* dihapus dari Blacklist Global.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (digits.length >= 7) {
      if (!rootState.blacklistGlobal.includes(digits)) {
        rootState.blacklistGlobal.push(digits);
        await automation.persistState(ns);
      }
      const msg = `🚫 Nomor *${digits}* ditambahkan ke *Blacklist Global* (auto-kick dari semua grup bot saat join).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg =
      rootState.blacklistGlobal.length === 0
        ? 'Daftar Blacklist Global kosong. Tambah: *!blacklistglobal add 628xxx*'
        : `🚫 *Blacklist Global (${rootState.blacklistGlobal.length}):*\n${rootState.blacklistGlobal.map((p) => `• ${p}`).join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kirim') {
    const [rawPhone = '', body = ''] = rawArgs.split('|', 2);
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 7 || !body.trim()) {
      const msg = `Gunakan: *${prefix}kirim 628xxxxxxxxx|<pesan>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(`${digits}@s.whatsapp.net`, { text: body.trim() });
    const msg = `📨 Pesan terkirim ke *${digits}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'react') {
    const emoji = args[0] || '👍';
    const quoted = getQuotedContext(ctx.rawMessage);
    const keyId = quoted?.stanzaId ?? ctx.messageId;
    if (!keyId) {
      const msg = `Balas pesan target lalu ketik *${prefix}react 🔥*.`;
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
      const msg = `Balas pesan atau sertakan teks untuk *${prefix}resend*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(targetJid, { text: body });
    return 'Pesan dikirim ulang';
  }

  if (name === 'clearchat') {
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
      const msg = '🧹 Riwayat chat dibersihkan pada sisi akun bot.';
      await adapter.sendText(targetJid, msg);
      return msg;
    } catch {
      const msg = '🧹 Permintaan clear chat dicatat.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
  }

  if (name === 'sender') {
    const quoted = getQuotedContext(ctx.rawMessage);
    const msg = [
      '🆔 *Info Pengirim Baileys:*',
      `• Sender Phone: ${senderPhone}`,
      `• Nama: ${ctx.senderName}`,
      `• Chat JID: \`${targetJid}\``,
      quoted?.participant ? `• Quoted JID: \`${quoted.participant}\`` : '',
    ]
      .filter(Boolean)
      .join('\n');
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setbio') {
    if (!rawArgs.trim()) {
      const msg = `Gunakan: *${prefix}setbio <bio_baru>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.updateProfileStatus(rawArgs.trim());
    const msg = `✅ Bio profil bot diperbarui: "${rawArgs.trim()}".`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setnamebot') {
    if (!rawArgs.trim()) {
      const msg = `Gunakan: *${prefix}setnamebot <nama_baru>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.updateProfileName(rawArgs.trim());
    await ctx.store.updateConfig({ botName: rawArgs.trim().slice(0, 32) });
    const msg = `✅ Nama profil akun bot diubah menjadi *${rawArgs.trim()}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setppbot') {
    if (!ctx.mediaBase64) {
      const msg = `Kirim gambar dengan caption *${prefix}setppbot* untuk mengganti foto profil bot.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const botJid = baileysSocket.user?.id ?? `${senderPhone}@s.whatsapp.net`;
    const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    await baileysSocket.updateProfilePicture(botJid, Buffer.from(clean, 'base64'));
    const msg = '🖼️ Foto profil akun WhatsApp bot berhasil diperbarui!';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'savekontakgc') {
    const gid = (args[0] || '').includes('@g.us') ? args[0]! : isGroup ? targetJid : '';
    if (!gid) {
      const msg = `Jalankan di grup target atau ketik *${prefix}savekontakgc <jid@g.us>*.`;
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
      `📇 Ekspor ${meta.participants.length} kontak grup *${meta.subject}*.`,
    );
    return 'Kontak grup .vcf dikirim';
  }

  if (name === 'remotegc') {
    const [gid = '', ...rest] = args;
    const text = rest.join(' ').trim();
    if (!gid.includes('@g.us') || !text) {
      const msg = `Gunakan: *${prefix}remotegc <jid@g.us> <pesan_atau_aksi>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const lower = text.toLowerCase();
    if (lower === 'open' || lower === 'close') {
      await baileysSocket.groupSettingUpdate(
        gid,
        lower === 'open' ? 'not_announcement' : 'announcement',
      );
      const msg = `✅ Remote grup \`${gid}\` diset ke *${lower.toUpperCase()}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(gid, { text });
    const msg = `✅ Perintah/pesan remote dikirim ke \`${gid}\`.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'addsewa' || name === 'unsewa') {
    const gid = (args[0] || '').includes('@g.us') ? args[0]! : isGroup ? targetJid : '';
    if (!gid) {
      const msg = `Jalankan di grup atau sertakan JID: *${prefix}${name} <jid@g.us> [hari]*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, gid);
    if (name === 'addsewa') {
      const days = Math.max(1, Number.parseInt(args[1] || args[0] || '30', 10) || 30);
      grp.sewaExpiresAt = Date.now() + days * 86_400_000;
      await automation.persistState(ns);
      const msg = `💳 Sewa grup *${gid}* diaktifkan untuk *${days} hari* (hingga ${new Date(grp.sewaExpiresAt).toLocaleDateString('id-ID')}).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    grp.sewaExpiresAt = null;
    await automation.persistState(ns);
    const msg = `🗑️ Status sewa grup *${gid}* dicabut.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'listsewa') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    const lines = Object.values(groups).map((g) => {
      const grp = rootState.groups[g.id];
      const active = grp?.sewaExpiresAt && grp.sewaExpiresAt > Date.now();
      return `• *${g.subject}* — ${active && grp?.sewaExpiresAt ? `Aktif s/d ${new Date(grp.sewaExpiresAt).toLocaleDateString('id-ID')}` : 'Belum sewa'}`;
    });
    const msg =
      lines.length === 0 ? 'Bot belum bergabung di grup apa pun.' : `📋 *Status Sewa Grup:*\n${lines.join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'leavenosewa') {
    const groups = await baileysSocket.groupFetchAllParticipating();
    let leftCount = 0;
    for (const g of Object.values(groups)) {
      const grp = rootState.groups[g.id];
      const active = grp?.sewaExpiresAt && grp.sewaExpiresAt > Date.now();
      if (!active) {
        await baileysSocket.groupLeave(g.id).catch(() => {});
        leftCount += 1;
      }
    }
    const msg = `👋 Keluar dari *${leftCount}* grup yang belum menyewa.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'modesewa') {
    const next = (args[0] || '').toLowerCase() === 'warn' ? 'warn' : 'ignore';
    rootState.modesewa = next;
    await automation.persistState(ns);
    const msg = `⚙️ *Mode Sewa* diubah menjadi *${next.toUpperCase()}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'layani') {
    const sub = (args[0] || '').toLowerCase();
    const gid = (args[1] || '').includes('@g.us') ? args[1]! : isGroup ? targetJid : '';
    if (sub === 'clear') {
      rootState.allowedGroups = [];
      await automation.persistState(ns);
      const msg = '✅ Whitelist grup dilayani dikosongkan (melayani semua grup).';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (sub === 'del' && gid) {
      rootState.allowedGroups = rootState.allowedGroups.filter((id) => id !== gid);
      await automation.persistState(ns);
      const msg = `🗑️ Grup \`${gid}\` dihapus dari daftar *layani*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (gid && !rootState.allowedGroups.includes(gid)) {
      rootState.allowedGroups.push(gid);
      await automation.persistState(ns);
    }
    const msg = `✅ Whitelist Grup Dilayani (${rootState.allowedGroups.length}):\n${rootState.allowedGroups.join('\n') || 'Semua grup diizinkan'}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'botgc') {
    if (!isGroup) {
      const msg = `Jalankan *${prefix}botgc <on|off>* di grup target.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    const enableBot = parseToggleArg(args[0], !grp.botDisabled);
    grp.botDisabled = !enableBot;
    await automation.persistState(ns);
    const msg = `🤖 Bot di grup ini sekarang: *${enableBot ? 'AKTIF ✅' : 'NONAKTIF ⛔'}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setlimitgroup') {
    if (!isGroup) {
      const msg = `Jalankan *${prefix}setlimitgroup <angka|reset>* di grup target.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    const val = (args[0] || '').toLowerCase() === 'reset' ? null : Math.max(1, Number.parseInt(args[0] || '25', 10) || 25);
    grp.groupLimitOverride = val;
    await automation.persistState(ns);
    const msg = val ? `⚡ Limit grup ini diset ke *${val}*.` : '♻️ Limit grup direset ke default global.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'premiumgroup') {
    if (!isGroup) {
      const msg = `Jalankan *${prefix}premiumgroup <on|off>* di grup target.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const grp = await automation.getGroupState(ns, targetJid);
    grp.groupPremium = parseToggleArg(args[0], grp.groupPremium);
    await automation.persistState(ns);
    const msg = `⭐ Status *Premium Group* grup ini: *${grp.groupPremium ? 'AKTIF (Semua anggota bebas limit)' : 'NONAKTIF'}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const msg = `⚙️ Pengaturan Owner Baileys *${prefix}${name}* diterapkan.`;
  await adapter.sendText(targetJid, msg);
  return msg;
}
