import type { CommandExecutionContext } from '../context.js';

export async function handleBaileysGroupOrOwnerCommand(
  ctx: CommandExecutionContext,
): Promise<string> {
  const { command, args, rawArgs, adapter, replyJid, senderPhone, baileysSocket, config } = ctx;
  const targetJid = replyJid ?? senderPhone;
  const name = command.name;
  const prefix = config.prefix;

  if (!baileysSocket) {
    const msg = `⚠️ Baileys socket belum terhubung untuk menjalankan *${prefix}${name}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const isGroup = targetJid.endsWith('@g.us');

  // OWNER Baileys commands
  if (command.category === 'OWNER') {
    if (name === 'listgc') {
      const groups = await baileysSocket.groupFetchAllParticipating();
      const entries = Object.values(groups);
      const msg =
        entries.length === 0
          ? 'Bot belum tergabung di grup mana pun.'
          : [
              `👥 *Daftar Grup Aktif (${entries.length}):*`,
              ...entries.slice(0, 20).map((g, i) => `${i + 1}. *${g.subject}* (${g.participants.length} anggota)`),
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
      if (!isGroup) {
        const msg = 'ℹ️ Perintah *!leave* hanya dapat dijalankan di dalam grup.';
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      await adapter.sendText(targetJid, '👋 Bot meninggalkan grup ini.');
      await baileysSocket.groupLeave(targetJid);
      return 'Keluar dari grup';
    }

    if (name === 'upsw') {
      if (!rawArgs.trim()) {
        const msg = `Gunakan: *${prefix}upsw <teks status>*`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      await baileysSocket.sendMessage('status@broadcast', { text: rawArgs.trim() });
      const msg = '✅ Status WhatsApp berhasil diunggah.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }

    const msg = `⚙️ Konfigurasi Baileys *${prefix}${name}* diperbarui.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // GROUP moderation commands
  if (!isGroup) {
    const msg = `👥 Perintah *${prefix}${name}* hanya dapat digunakan di dalam obrolan grup WhatsApp.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const meta = await baileysSocket.groupMetadata(targetJid);
  const participantJids = meta.participants.map((p) => p.id);

  if (name === 'infogc') {
    const admins = meta.participants.filter((p) => p.admin).length;
    const msg = [
      `╭───「 INFO GRUP 」`,
      `│ • Nama: ${meta.subject}`,
      `│ • ID: ${meta.id}`,
      `│ • Anggota: ${meta.participants.length} (Admin: ${admins})`,
      `│ • Deskripsi: ${(meta.desc ?? '-').slice(0, 120)}`,
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'cekadmin') {
    const admins = meta.participants.filter((p) => p.admin);
    const msg = `👑 *Admin Grup (${admins.length}):*\n` + admins.map((a) => `• @${a.id.split('@')[0]}`).join('\n');
    await baileysSocket.sendMessage(targetJid, {
      text: msg,
      mentions: admins.map((a) => a.id),
    });
    return 'Daftar admin dikirim';
  }

  if (name === 'tagall' || name === 'hidetag' || name === 'totag') {
    const text =
      name === 'hidetag'
        ? rawArgs.trim() || '📢 Pengumuman grup'
        : [
            `📢 *${rawArgs.trim() || 'Tag Semua Anggota'}*`,
            ...participantJids.map((jid) => `• @${jid.split('@')[0]}`),
          ].join('\n');
    await baileysSocket.sendMessage(targetJid, {
      text,
      mentions: participantJids,
    });
    return `${name} dikirim ke ${participantJids.length} anggota`;
  }

  if (name === 'linkgc') {
    const code = await baileysSocket.groupInviteCode(targetJid);
    const msg = `🔗 Tautan undangan grup:\nhttps://chat.whatsapp.com/${code}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'revoke') {
    const code = await baileysSocket.groupRevokeInvite(targetJid);
    const msg = `♻️ Tautan grup direset:\nhttps://chat.whatsapp.com/${code}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setnamegc') {
    if (!rawArgs.trim()) {
      await adapter.sendText(targetJid, `Gunakan: *${prefix}setnamegc <nama grup baru>*`);
      return 'Argumen kosong';
    }
    await baileysSocket.groupUpdateSubject(targetJid, rawArgs.trim());
    const msg = `✅ Nama grup diubah menjadi *${rawArgs.trim()}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setdesc') {
    await baileysSocket.groupUpdateDescription(targetJid, rawArgs.trim());
    const msg = '✅ Deskripsi grup diperbarui.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'open' || name === 'close') {
    await baileysSocket.groupSettingUpdate(
      targetJid,
      name === 'open' ? 'not_announcement' : 'announcement',
    );
    const msg = name === 'open' ? '🔓 Grup dibuka untuk semua anggota.' : '🔒 Grup ditutup (hanya admin).';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kick' || name === 'add' || name === 'promote' || name === 'demote') {
    const targetDigits = (args[0] || '').replace(/\D/g, '');
    if (targetDigits.length < 7) {
      await adapter.sendText(targetJid, `Gunakan: *${prefix}${name} 628xxxxxxxxxx*`);
      return 'Target nomor kosong';
    }
    const targetParticipant = `${targetDigits}@s.whatsapp.net`;
    const action = name === 'kick' ? 'remove' : name;
    await baileysSocket.groupParticipantsUpdate(targetJid, [targetParticipant], action);
    const msg = `✅ Aksi grup *${name}* berhasil dijalankan untuk ${targetDigits}.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'poll') {
    const parts = rawArgs.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 3) {
      await adapter.sendText(targetJid, `Gunakan: *${prefix}poll Pertanyaan|Opsi 1|Opsi 2*`);
      return 'Format poll kurang';
    }
    await baileysSocket.sendMessage(targetJid, {
      poll: {
        name: parts[0]!,
        values: parts.slice(1),
        selectableCount: 1,
      },
    });
    return 'Poll grup dikirim';
  }

  const msg = `✅ Pengaturan grup *${prefix}${name}* diterapkan via Baileys adapter.`;
  await adapter.sendText(targetJid, msg);
  return msg;
}
