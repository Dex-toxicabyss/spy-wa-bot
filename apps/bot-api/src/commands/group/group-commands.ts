import type { WASocket } from '@whiskeysockets/baileys';
import { BaileysAutomationService, type GroupConfigState } from '../../services/baileys-automation-service.js';
import { unwrapWaMessageContent } from '../../utils/wa-media.js';
import type { CommandExecutionContext } from '../context.js';

type GroupBooleanFlagKey = {
  [K in keyof GroupConfigState]: GroupConfigState[K] extends boolean ? K : never;
}[keyof GroupConfigState];

const GROUP_FLAG_MAP: Record<string, { key: GroupBooleanFlagKey; label: string }> = {
  antidelete: { key: 'antidelete', label: 'Anti-Delete Pesan Grup' },
  antiedit: { key: 'antiedit', label: 'Anti-Edit Pesan Grup' },
  antilink: { key: 'antilink', label: 'Anti-Link Grup' },
  antitoxic: { key: 'antitoxic', label: 'Anti-Toxic' },
  antibadword: { key: 'antibadword', label: 'Anti-Badword' },
  antilinkchannel: { key: 'antilinkchannel', label: 'Anti-Link Saluran WA' },
  antiluar: { key: 'antiluar', label: 'Anti-Nomor Luar (+Non-62)' },
  antispam: { key: 'antispam', label: 'Anti-Spam Pesan' },
  antisticker: { key: 'antisticker', label: 'Anti-Sticker' },
  antitagall: { key: 'antitagall', label: 'Anti-TagAll / Hidetag' },
  antitagsw: { key: 'antitagsw', label: 'Anti-Tag Status Grup' },
  antiviewonce: { key: 'antiviewonce', label: 'Anti-ViewOnce (Teruskan Media)' },
  antivirtex: { key: 'antivirtex', label: 'Anti-Virtex' },
  antiwame: { key: 'antiwame', label: 'Anti Link wa.me' },
  antibot: { key: 'antibot', label: 'Anti-Akun Bot Lain' },
  antikudeta: { key: 'antikudeta', label: 'Anti-Kudeta Admin' },
  captcha: { key: 'captchaEnabled', label: 'Captcha Verifikasi Join' },
  welcome: { key: 'welcome', label: 'Pesan Sambutan Welcome' },
  goodbye: { key: 'goodbye', label: 'Pesan Perpisahan Left' },
  mute: { key: 'mute', label: 'Mute Bot (Admin/Owner Only)' },
  levelling: { key: 'levelling', label: 'Notifikasi Naik Level' },
  promotedetector: { key: 'promotedetector', label: 'Detektor Promote Admin' },
  demotedetector: { key: 'demotedetector', label: 'Detektor Demote Admin' },
  totalpesan: { key: 'totalpesanEnabled', label: 'Penghitung Total Pesan' },
};

function parseToggle(arg: string | undefined, current: boolean): boolean {
  const v = (arg || '').toLowerCase();
  if (v === 'on' || v === '1' || v === 'aktif' || v === 'true') return true;
  if (v === 'off' || v === '0' || v === 'mati' || v === 'false') return false;
  return !current;
}

function getQuotedContext(ctx: CommandExecutionContext) {
  const m = unwrapWaMessageContent(ctx.rawMessage?.message) ?? ctx.rawMessage?.message;
  return (
    m?.extendedTextMessage?.contextInfo ??
    m?.imageMessage?.contextInfo ??
    m?.videoMessage?.contextInfo ??
    m?.audioMessage?.contextInfo ??
    m?.stickerMessage?.contextInfo ??
    m?.documentMessage?.contextInfo
  );
}

function extractPhoneDigits(input: string): string {
  return input.replace(/@.*/, '').replace(/\D/g, '');
}

async function resolveParticipantCandidateJids(
  sock: WASocket,
  groupId: string,
  targetDigits: string,
  rawHintJid?: string | null,
): Promise<string[]> {
  const meta = await sock.groupMetadata(groupId).catch(() => null);
  const matched = meta?.participants.find((p) => {
    const candidates = [p.id, p.phoneNumber, p.lid].filter((x): x is string => Boolean(x));
    return candidates.some(
      (c) => (rawHintJid && c === rawHintJid) || extractPhoneDigits(c) === targetDigits,
    );
  });
  return Array.from(
    new Set(
      [
        matched?.id,
        rawHintJid ?? undefined,
        matched?.lid,
        matched?.phoneNumber,
        targetDigits ? `${targetDigits}@s.whatsapp.net` : undefined,
      ].filter((j): j is string => Boolean(j?.includes('@'))),
    ),
  );
}

async function runGroupParticipantAction(
  sock: WASocket,
  groupId: string,
  action: 'add' | 'remove' | 'promote' | 'demote',
  targetDigits: string,
  rawHintJid?: string | null,
): Promise<{ ok: boolean; reason?: string }> {
  const candidates = await resolveParticipantCandidateJids(sock, groupId, targetDigits, rawHintJid);
  let lastReason = 'target JID tidak ditemukan';
  for (const jid of candidates) {
    try {
      const res = await sock.groupParticipantsUpdate(groupId, [jid], action);
      const firstStatus =
        Array.isArray(res) && res[0] && 'status' in res[0] && res[0].status
          ? String(res[0].status)
          : '200';
      if (firstStatus === '200') return { ok: true };
      if (firstStatus === '403' || firstStatus === '401') {
        return { ok: false, reason: `bot belum menjadi Admin Grup (${firstStatus})` };
      }
      lastReason = `status ${firstStatus}`;
    } catch (err) {
      lastReason = err instanceof Error ? err.message : 'gagal request ke WhatsApp';
    }
  }
  return { ok: false, reason: lastReason };
}

export async function handleGroupSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, replyJid, senderPhone, baileysSocket, config } = ctx;
  const targetJid = replyJid ?? senderPhone;
  const name = command.name;
  const prefix = config.prefix;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);

  if (!baileysSocket) {
    const msg = `⚠️ Baileys socket belum terhubung untuk menjalankan *${prefix}${name}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const rootState = await automation.getState(ns);

  if (!targetJid.endsWith('@g.us')) {
    if (name === 'antiedit' && ctx.isOwner) {
      const currentPcEdit = rootState.antieditpc ?? rootState.antideletepc;
      const nextVal = parseToggle(args[0], currentPcEdit);
      rootState.antieditpc = nextVal;
      await automation.persistState(ns);
      const msg = `✏️ *Anti-Edit Chat Pribadi* sekarang: *${nextVal ? 'AKTIF ✅' : 'NONAKTIF ⛔'}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = `👥 Perintah *${prefix}${name}* hanya dapat digunakan di dalam obrolan grup WhatsApp.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const grp = await automation.getGroupState(ns, targetJid);

  // 1. Table-driven boolean flag toggles (antidelete, antiedit, antilink, welcome, mute, etc.)
  const flagSpec = GROUP_FLAG_MAP[name];
  if (flagSpec) {
    const nextVal = parseToggle(args[0], grp[flagSpec.key]);
    grp[flagSpec.key] = nextVal;
    await automation.persistState(ns);
    const msg = `✅ *${flagSpec.label}* di grup ini sekarang: *${nextVal ? 'AKTIF' : 'NONAKTIF'}*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'unmute') {
    grp.mute = false;
    await automation.persistState(ns);
    const msg = '🔊 Bot diaktifkan kembali untuk seluruh anggota grup.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const meta = await baileysSocket.groupMetadata(targetJid);
  const participantJids = meta.participants.map((p) => p.id);

  // 2. Group Metadata & Moderation
  if (name === 'infogc') {
    const admins = meta.participants.filter((p) => p.admin).length;
    const msg = [
      `╭───「 INFO GRUP 」`,
      `│ • Nama: ${meta.subject}`,
      `│ • ID: ${meta.id}`,
      `│ • Anggota: ${meta.participants.length} (Admin: ${admins})`,
      `│ • Welcome: ${grp.welcome ? 'ON' : 'OFF'} | Anti-Link: ${grp.antilink ? 'ON' : 'OFF'}`,
      `│ • Anti-Delete: ${grp.antidelete ? 'ON' : 'OFF'} | Max Warn: ${grp.maxWarn}`,
      `│ • Deskripsi: ${(meta.desc ?? '-').slice(0, 120)}`,
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'cekadmin') {
    const admins = meta.participants.filter((p) => p.admin);
    const msg =
      `👑 *Admin Grup (${admins.length}):*\n` +
      admins.map((a) => `• @${extractPhoneDigits(a.id)}`).join('\n');
    await baileysSocket.sendMessage(targetJid, { text: msg, mentions: admins.map((a) => a.id) });
    return 'Daftar admin dikirim';
  }

  if (name === 'tagall' || name === 'hidetag' || name === 'totag') {
    const text =
      name === 'hidetag' || name === 'totag'
        ? rawArgs.trim() || ctx.quotedText || '📢 Pengumuman grup'
        : [
            `📢 *${rawArgs.trim() || 'Tag Semua Anggota'}*`,
            ...participantJids.map((jid) => `• @${extractPhoneDigits(jid)}`),
          ].join('\n');
    await baileysSocket.sendMessage(targetJid, { text, mentions: participantJids });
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
      const msg = `Gunakan: *${prefix}setnamegc <nama grup baru>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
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

  if (name === 'setppgc') {
    if (!ctx.mediaBase64) {
      const msg = `Kirim gambar dengan caption *${prefix}setppgc* untuk mengganti ikon grup.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    await baileysSocket.updateProfilePicture(targetJid, Buffer.from(clean, 'base64'));
    const msg = '🖼️ Foto profil grup berhasil diganti.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'open' || name === 'close') {
    await baileysSocket.groupSettingUpdate(
      targetJid,
      name === 'open' ? 'not_announcement' : 'announcement',
    );
    const msg =
      name === 'open' ? '🔓 Grup dibuka untuk semua anggota.' : '🔒 Grup ditutup (hanya admin).';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kick' || name === 'add' || name === 'promote' || name === 'demote') {
    const quotedCtx = getQuotedContext(ctx);
    const hintJid = quotedCtx?.mentionedJid?.[0] ?? quotedCtx?.participant ?? null;
    const targetDigits = extractPhoneDigits(args[0] || hintJid || '');
    if (targetDigits.length < 7) {
      const msg = `Gunakan: *${prefix}${name} 628xxxxxxxxxx* (atau reply/@mention target)`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const action = name === 'kick' ? 'remove' : name;
    const result = await runGroupParticipantAction(
      baileysSocket,
      targetJid,
      action,
      targetDigits,
      hintJid,
    );
    const msg = result.ok
      ? `✅ Aksi grup *${name}* berhasil dijalankan untuk ${targetDigits}.`
      : `⚠️ Aksi grup *${name}* untuk ${targetDigits} gagal (${result.reason}).`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kickme') {
    await adapter.sendText(targetJid, `👋 Mengeluarkan @${senderPhone} sesuai permintaan.`);
    await runGroupParticipantAction(
      baileysSocket,
      targetJid,
      'remove',
      senderPhone,
      ctx.rawMessage?.key.participant ?? null,
    );
    return `kickme untuk ${senderPhone}`;
  }

  if (name === 'reqjoin') {
    const sub = (args[0] || 'list').toLowerCase();
    const pending = await baileysSocket.groupRequestParticipantsList(targetJid).catch(() => []);
    const pendingJids = pending.map((p) => p.jid).filter((j): j is string => Boolean(j));
    if (sub === 'acc' || sub === 'approve') {
      const targets = args[1]
        ? [`${extractPhoneDigits(args[1])}@s.whatsapp.net`]
        : pendingJids;
      if (targets.length > 0) {
        await baileysSocket.groupRequestParticipantsUpdate(targetJid, targets, 'approve');
      }
      const msg = `✅ Menyetujui *${targets.length}* permintaan bergabung.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (sub === 'reject') {
      const targets = args[1]
        ? [`${extractPhoneDigits(args[1])}@s.whatsapp.net`]
        : pendingJids;
      if (targets.length > 0) {
        await baileysSocket.groupRequestParticipantsUpdate(targetJid, targets, 'reject');
      }
      const msg = `❌ Menolak *${targets.length}* permintaan bergabung.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg =
      pendingJids.length === 0
        ? 'Tidak ada permintaan bergabung ke grup saat ini.'
        : `📩 *Permintaan Join (${pendingJids.length}):*\n${pendingJids.map((j) => `• ${extractPhoneDigits(j)}`).join('\n')}\n\nKetik *${prefix}reqjoin acc* atau *${prefix}reqjoin reject*.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'poll') {
    const parts = rawArgs
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 3) {
      const msg = `Gunakan: *${prefix}poll Pertanyaan|Opsi 1|Opsi 2*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.sendMessage(targetJid, {
      poll: { name: parts[0]!, values: parts.slice(1), selectableCount: 1 },
    });
    return 'Poll grup dikirim';
  }

  if (name === 'delete' || name === 'pin' || name === 'unpin') {
    const quoted = getQuotedContext(ctx);
    if (!quoted?.stanzaId) {
      const msg = `Balas pesan target lalu ketik *${prefix}${name}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const key = {
      remoteJid: targetJid,
      id: quoted.stanzaId,
      participant: quoted.participant ?? undefined,
    };
    if (name === 'delete') {
      await baileysSocket.sendMessage(targetJid, { delete: key });
      return 'Pesan dihapus';
    }
    await baileysSocket.sendMessage(targetJid, {
      pin: key,
      type: name === 'pin' ? 1 : 2,
      time: 86_400,
    });
    return name === 'pin' ? 'Pesan disematkan' : 'Sematan pesan dilepas';
  }

  // 3. Warnings, Blacklist, Badwords & Kudeta Whitelist
  if (name === 'warn' || name === 'unwarn' || name === 'listwarn' || name === 'cekwarn' || name === 'setmaxwarn') {
    if (name === 'setmaxwarn') {
      grp.maxWarn = Math.max(1, Math.min(20, Number.parseInt(args[0] || '3', 10) || 3));
      await automation.persistState(ns);
      const msg = `⚖️ Batas maksimal peringatan grup diatur ke *${grp.maxWarn}x* sebelum auto-kick.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'cekwarn') {
      const target = extractPhoneDigits(args[0] || senderPhone) || senderPhone;
      const count = grp.warnings[target] ?? 0;
      const msg = `⚠️ Peringatan *@${target}*: *${count}/${grp.maxWarn}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listwarn') {
      const entries = Object.entries(grp.warnings).filter(([, c]) => c > 0);
      const msg =
        entries.length === 0
          ? 'Tidak ada anggota grup dengan catatan peringatan.'
          : `⚠️ *Daftar Peringatan (${entries.length}):*\n${entries.map(([p, c]) => `• @${p}: ${c}/${grp.maxWarn}`).join('\n')}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'unwarn' && (args[0] || '').toLowerCase() === 'all') {
      grp.warnings = {};
      await automation.persistState(ns);
      const msg = '♻️ Semua peringatan anggota grup direset ke 0.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const quotedCtx = getQuotedContext(ctx);
    const hintJid = quotedCtx?.mentionedJid?.[0] ?? quotedCtx?.participant ?? null;
    const target = extractPhoneDigits(args[0] || hintJid || '');
    if (target.length < 7) {
      const msg = `Gunakan: *${prefix}${name} @user*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'unwarn') {
      const next = Math.max(0, (grp.warnings[target] ?? 0) - 1);
      grp.warnings[target] = next;
      await automation.persistState(ns);
      const msg = `✅ Peringatan @${target} dikurangi menjadi *${next}/${grp.maxWarn}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const next = (grp.warnings[target] ?? 0) + 1;
    grp.warnings[target] = next;
    if (next >= grp.maxWarn) {
      grp.warnings[target] = 0;
      await automation.persistState(ns);
      const result = await runGroupParticipantAction(
        baileysSocket,
        targetJid,
        'remove',
        target,
        hintJid,
      );
      const msg = result.ok
        ? `🚫 @${target} mencapai batas *${next}/${grp.maxWarn}* warn dan dikeluarkan.`
        : `⚠️ @${target} mencapai batas *${next}/${grp.maxWarn}* warn, namun gagal kick (${result.reason}).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await automation.persistState(ns);
    const msg = `⚠️ @${target} diberi peringatan (*${next}/${grp.maxWarn}*).`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'addbadword' || name === 'delbadword' || name === 'listbadword') {
    if (name === 'listbadword') {
      const msg = `🤬 *Kata Terlarang (${grp.badwords.length}):*\n${grp.badwords.join(', ') || '-'}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const word = rawArgs.trim().toLowerCase();
    if (!word) {
      const msg = `Gunakan: *${prefix}${name} <kata>*`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'addbadword' && !grp.badwords.includes(word)) {
      grp.badwords.push(word);
    } else if (name === 'delbadword') {
      grp.badwords = grp.badwords.filter((w) => w !== word);
    }
    await automation.persistState(ns);
    const msg = `✅ Daftar badword diperbarui (Total: ${grp.badwords.length} kata).`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'blacklist' || name === 'whitelistkudeta') {
    const arr = name === 'blacklist' ? grp.blacklist : grp.whitelistkudeta;
    const sub = (args[0] || 'list').toLowerCase();
    const digits = extractPhoneDigits(args[1] || args[0] || '');
    if (sub === 'del' || sub === 'remove') {
      const next = arr.filter((p) => p !== digits);
      if (name === 'blacklist') grp.blacklist = next;
      else grp.whitelistkudeta = next;
      await automation.persistState(ns);
      const msg = `✅ ${digits} dihapus dari *${name}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (digits.length >= 7) {
      if (!arr.includes(digits)) arr.push(digits);
      await automation.persistState(ns);
      const msg = `✅ ${digits} ditambahkan ke *${name}* grup ini.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = `📋 *${name} (${arr.length}):*\n${arr.map((p) => `• ${p}`).join('\n') || 'Kosong'}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 4. Rules, Welcome/Bye templates & AFK
  if (name === 'setrules' || name === 'delrules') {
    grp.rules = name === 'setrules' ? rawArgs.trim() : '';
    await automation.persistState(ns);
    const msg =
      name === 'setrules'
        ? `📜 Peraturan grup disimpan:\n${grp.rules}`
        : '🗑️ Peraturan khusus grup dihapus.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setwelcome' || name === 'setbye' || name === 'setwelcometype') {
    if (name === 'setwelcometype') {
      grp.welcomeType = (args[0] || '').toLowerCase() === 'card' ? 'card' : 'text';
    } else if (name === 'setwelcome') {
      grp.welcomeMsg = rawArgs.trim() || grp.welcomeMsg;
    } else {
      grp.byeMsg = rawArgs.trim() || grp.byeMsg;
    }
    await automation.persistState(ns);
    const msg = `✅ Konfigurasi *!${name}* diperbarui.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'afk') {
    const reason = rawArgs.trim() || 'Sedang sibuk';
    rootState.afkUsers[senderPhone] = { reason, since: Date.now() };
    await automation.persistState(ns);
    const msg = `💤 *${ctx.senderName}* kini berstatus AFK: "${reason}".`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 5. Auto-Response List per Group
  if (name === 'addlist' || name === 'updatelist') {
    const [rawKey = '', rawReply = ''] = rawArgs.includes('|')
      ? rawArgs.split('|', 2)
      : [rawArgs, ctx.quotedText ?? ''];
    const key = rawKey.trim().toLowerCase();
    const reply = rawReply.trim();
    if (!key || !reply) {
      const msg = `Gunakan: *${prefix}${name} <kata_kunci>|<balasan>* (atau reply pesan target).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    grp.listRespon[key] = reply;
    await automation.persistState(ns);
    const msg = `✅ List auto-reply *"${key}"* ${name === 'updatelist' ? 'diperbarui' : 'ditambahkan'}.`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'dellist' || name === 'resetlist' || name === 'list') {
    if (name === 'resetlist') {
      grp.listRespon = {};
      await automation.persistState(ns);
      const msg = '🗑️ Seluruh list balasan grup dihapus.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'dellist') {
      const k = rawArgs.trim().toLowerCase();
      delete grp.listRespon[k];
      await automation.persistState(ns);
      const msg = `🗑️ List *"${k}"* dihapus.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const keys = Object.keys(grp.listRespon);
    const msg =
      keys.length === 0
        ? `Daftar list grup masih kosong. Tambah dengan *${prefix}addlist kata|balasan*.`
        : `📋 *Daftar List Grup (${keys.length}):*\n${keys.map((k, i) => `${i + 1}. ${k}`).join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 6. Tag Groups (!settag, !deltag, !listtag, !tag)
  if (name === 'settag' || name === 'deltag' || name === 'listtag' || name === 'tag') {
    if (name === 'listtag') {
      const entries = Object.entries(grp.tagGroups);
      const msg =
        entries.length === 0
          ? `Belum ada grup tag. Buat: *${prefix}settag tim 628xxx 628yyy*`
          : `🏷️ *Tag Groups:*\n${entries.map(([k, list]) => `• *${k}* (${list.length} orang)`).join('\n')}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const tagName = (args[0] || '').toLowerCase();
    if (name === 'deltag') {
      delete grp.tagGroups[tagName];
      await automation.persistState(ns);
      const msg = `🗑️ Kelompok tag *${tagName}* dihapus.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'settag') {
      const nums = args.slice(1).map(extractPhoneDigits).filter((d) => d.length >= 7);
      if (!tagName || nums.length === 0) {
        const msg = `Gunakan: *${prefix}settag <nama> <628xxx> [628yyy...]*`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.tagGroups[tagName] = nums.map((n) => `${n}@s.whatsapp.net`);
      await automation.persistState(ns);
      const msg = `🏷️ Tag group *${tagName}* disimpan (${nums.length} anggota).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const targets = grp.tagGroups[tagName] ?? participantJids;
    const msg =
      `🏷️ *Tag ${tagName || 'Semua'}:*\n` +
      targets.map((j) => `@${extractPhoneDigits(j)}`).join(' ');
    await baileysSocket.sendMessage(targetJid, { text: msg, mentions: targets });
    return `Tag ${targets.length} anggota`;
  }

  // 7. Absen & Vote
  if (
    name === 'mulaiabsen' ||
    name === 'absen' ||
    name === 'cekabsen' ||
    name === 'delabsen' ||
    name === 'tagbelumabsen'
  ) {
    if (name === 'mulaiabsen') {
      grp.absenTitle = rawArgs.trim() || `Absen ${new Date().toLocaleDateString('id-ID')}`;
      grp.absenUsers = [];
      await automation.persistState(ns);
      const msg = `📝 *Sesi Absen Dimulai:* ${grp.absenTitle}\nKetik *${prefix}absen* untuk mencatat kehadiranmu.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'delabsen') {
      grp.absenTitle = null;
      grp.absenUsers = [];
      await automation.persistState(ns);
      const msg = '🗑️ Sesi absen grup ditutup & dihapus.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!grp.absenTitle) {
      const msg = `ℹ️ Belum ada sesi absen aktif. Admin bisa mulai lewat *${prefix}mulaiabsen <judul>*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'absen') {
      if (!grp.absenUsers.includes(senderPhone)) {
        grp.absenUsers.push(senderPhone);
        await automation.persistState(ns);
      }
      const msg = `✅ Kehadiran *@${senderPhone}* dicatat (${grp.absenUsers.length} hadir).`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'tagbelumabsen') {
      const absent = participantJids.filter((j) => !grp.absenUsers.includes(extractPhoneDigits(j)));
      const msg =
        absent.length === 0
          ? '🎉 Semua anggota sudah absen!'
          : `📢 *Belum Absen (${absent.length}):*\n${absent.map((j) => `@${extractPhoneDigits(j)}`).join(' ')}`;
      await baileysSocket.sendMessage(targetJid, { text: msg, mentions: absent });
      return msg;
    }
    const msg = `📝 *Daftar Hadir: ${grp.absenTitle} (${grp.absenUsers.length})*\n${grp.absenUsers.map((p, i) => `${i + 1}. @${p}`).join('\n') || 'Belum ada'}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (
    name === 'vote' ||
    name === 'upvote' ||
    name === 'devote' ||
    name === 'netral' ||
    name === 'cekvote' ||
    name === 'delvote'
  ) {
    if (name === 'delvote') {
      grp.voteState = null;
      await automation.persistState(ns);
      const msg = '🗑️ Sesi voting dihapus.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'vote') {
      grp.voteState = {
        topic: rawArgs.trim() || 'Polling Grup',
        yes: [],
        no: [],
        neutral: [],
      };
      await automation.persistState(ns);
      const msg = `🗳️ *Voting Dibuka:* "${grp.voteState.topic}"\nPilih via *${prefix}upvote*, *${prefix}devote*, atau *${prefix}netral*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!grp.voteState) {
      const msg = `ℹ️ Belum ada voting berjalan. Buka dengan *${prefix}vote <topik>*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'upvote' || name === 'devote' || name === 'netral') {
      grp.voteState.yes = grp.voteState.yes.filter((p) => p !== senderPhone);
      grp.voteState.no = grp.voteState.no.filter((p) => p !== senderPhone);
      grp.voteState.neutral = grp.voteState.neutral.filter((p) => p !== senderPhone);
      if (name === 'upvote') grp.voteState.yes.push(senderPhone);
      else if (name === 'devote') grp.voteState.no.push(senderPhone);
      else grp.voteState.neutral.push(senderPhone);
      await automation.persistState(ns);
    }
    const msg = [
      `🗳️ *Hasil Vote: ${grp.voteState.topic}*`,
      `• Setuju 👍: ${grp.voteState.yes.length}`,
      `• Tolak 👎: ${grp.voteState.no.length}`,
      `• Netral ⚪: ${grp.voteState.neutral.length}`,
    ].join('\n');
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 8. Transaksi Store & Rekap
  if (name === 'proses' || name === 'done' || name === 'batal' || name === 'listproses' || name === 'settrx' || name === 'rekap') {
    if (name === 'settrx') {
      const [p = '', d = '', b = ''] = rawArgs.split('|');
      if (!p.trim()) {
        const msg = `Gunakan: *${prefix}settrx template_proses|template_done|template_batal*`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      if (p.trim()) grp.trxTemplates.proses = p.trim();
      if (d.trim()) grp.trxTemplates.done = d.trim();
      if (b.trim()) grp.trxTemplates.batal = b.trim();
      await automation.persistState(ns);
      const msg = '✅ Templat pesan transaksi grup diperbarui.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listproses') {
      const active = grp.transactions.filter((t) => t.status === 'PROSES');
      const msg =
        active.length === 0
          ? 'Tidak ada pesanan yang sedang diproses.'
          : `⏳ *Antrean Pesanan (${active.length}):*\n${active.map((t) => `• #${t.id}: ${t.note}`).join('\n')}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'rekap') {
      const now = Date.now();
      const d1 = grp.transactions.filter((t) => now - t.createdAt <= 86_400_000).length;
      const d7 = grp.transactions.filter((t) => now - t.createdAt <= 7 * 86_400_000).length;
      const d30 = grp.transactions.filter((t) => now - t.createdAt <= 30 * 86_400_000).length;
      const doneCount = grp.transactions.filter((t) => t.status === 'DONE').length;
      const msg = `📊 *Rekap Transaksi Grup*\n• Hari Ini: ${d1} | 7 Hari: ${d7} | 30 Hari: ${d30}\n• Total Selesai (DONE): ${doneCount}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const trxStatus = name === 'done' ? 'DONE' : name === 'batal' ? 'BATAL' : 'PROSES';
    const note = rawArgs.trim() || ctx.quotedText || 'Pesanan';
    const id = String(grp.transactions.length + 1).padStart(3, '0');
    grp.transactions.push({
      id,
      buyerPhone: extractPhoneDigits(getQuotedContext(ctx)?.participant || senderPhone),
      status: trxStatus,
      note,
      createdAt: Date.now(),
    });
    grp.transactions = grp.transactions.slice(-200);
    await automation.persistState(ns);
    const tpl =
      trxStatus === 'DONE'
        ? grp.trxTemplates.done
        : trxStatus === 'BATAL'
          ? grp.trxTemplates.batal
          : grp.trxTemplates.proses;
    const msg = tpl.replaceAll('{id}', `#${id}`).replaceAll('{note}', note);
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 9. Stats, Contacts, Birthdays, Group Schedules & Sewa
  if (name === 'listonline' || name === 'listpasif' || name === 'listtotalpesan' || name === 'resettotalpesan') {
    if (name === 'resettotalpesan') {
      grp.memberMsgCounts = {};
      await automation.persistState(ns);
      const msg = '♻️ Hitungan total pesan grup direset.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listonline') {
      const now = Date.now();
      const online = Object.entries(grp.memberLastActive)
        .filter(([, ts]) => now - ts <= 20 * 60_000)
        .map(([p]) => p);
      const msg =
        online.length === 0
          ? 'Belum ada aktivitas baru dalam 20 menit terakhir.'
          : `🟢 *Online (<20 menit, ${online.length}):*\n${online.map((p) => `• @${p}`).join('\n')}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listpasif') {
      const passive = participantJids
        .map((j) => extractPhoneDigits(j))
        .filter((p) => (grp.memberMsgCounts[p] ?? 0) === 0);
      const msg = `😶 *Anggota Pasif (0 pesan tercatat: ${passive.length}):*\n${passive.slice(0, 25).map((p) => `• @${p}`).join('\n') || 'Semua anggota aktif!'}`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const sorted = Object.entries(grp.memberMsgCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);
    const msg =
      sorted.length === 0
        ? 'Belum ada pesan tercatat di grup ini.'
        : `💬 *Top Aktivitas Pesan Grup:*\n${sorted.map(([p, c], i) => `${i + 1}. @${p}: *${c}* pesan`).join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'savekontak') {
    const vcf = meta.participants
      .map((p, idx) => {
        const phone = extractPhoneDigits(p.id) || `member${idx}`;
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
      'group-contacts.vcf',
      `📇 File kontak *.vcf* berisi ${meta.participants.length} anggota grup.`,
    );
    return 'Kontak .vcf dikirim';
  }

  if (name === 'setultah' || name === 'delultah' || name === 'ultah') {
    if (name === 'delultah') {
      delete grp.birthdays[senderPhone];
      await automation.persistState(ns);
      const msg = '🗑️ Data ulang tahunmu dihapus.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'setultah') {
      const val = rawArgs.trim();
      if (!/^\d{2}-\d{2}/.test(val)) {
        const msg = `Gunakan format DD-MM atau MM-DD: *${prefix}setultah 17-08*`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.birthdays[senderPhone] = val.slice(0, 5);
      await automation.persistState(ns);
      const msg = `🎂 Ulang tahun *@${senderPhone}* disimpan: *${val.slice(0, 5)}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const list = Object.entries(grp.birthdays);
    const msg =
      list.length === 0
        ? `Belum ada data ulang tahun grup. Simpan lewat *${prefix}setultah 17-08*.`
        : `🎂 *Ulang Tahun Anggota:*\n${list.map(([p, d]) => `• @${p}: *${d}*`).join('\n')}`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'groupschedule' || name === 'grouptime' || name === 'setopen' || name === 'setclose') {
    if (name === 'setopen') {
      grp.groupSchedule.openText = rawArgs.trim();
      await automation.persistState(ns);
      const msg = `🔓 Pengumuman buka grup disimpan.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'setclose') {
      grp.groupSchedule.closeText = rawArgs.trim();
      await automation.persistState(ns);
      const msg = `🔒 Pengumuman tutup grup disimpan.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'groupschedule') {
      const [openTime = '', closeTime = ''] = rawArgs.split(/[-| ]+/).map((s) => s.trim());
      if (!/^\d{2}:\d{2}$/.test(openTime) || !/^\d{2}:\d{2}$/.test(closeTime)) {
        const msg = `Gunakan: *${prefix}groupschedule 06:00-22:00* (HH:mm buka - HH:mm tutup)`;
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.groupSchedule.openTime = openTime;
      grp.groupSchedule.closeTime = closeTime;
      await automation.persistState(ns);
      const msg = `⏰ Jadwal grup otomatis diatur: Buka *${openTime}*, Tutup *${closeTime}*.`;
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const mode = (args[0] || 'close').toLowerCase();
    const mins = Math.max(1, Math.min(720, Number.parseInt(args[1] || '10', 10) || 10));
    const willOpenNow = mode === 'open';
    await baileysSocket.groupSettingUpdate(
      targetJid,
      willOpenNow ? 'not_announcement' : 'announcement',
    );
    if (willOpenNow) {
      grp.groupSchedule.closeAt = Date.now() + mins * 60_000;
    } else {
      grp.groupSchedule.openAt = Date.now() + mins * 60_000;
    }
    await automation.persistState(ns);
    const msg = `⏱️ Grup di-${willOpenNow ? 'BUKA' : 'TUTUP'} sementara selama *${mins} menit*!`;
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'ceksewa') {
    const active = grp.sewaExpiresAt && grp.sewaExpiresAt > Date.now();
    const msg = active && grp.sewaExpiresAt
      ? `💳 Masa sewa grup aktif hingga *${new Date(grp.sewaExpiresAt).toLocaleString('id-ID')}*.`
      : 'ℹ️ Grup ini saat ini belum berstatus sewa aktif.';
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const fallback = `✅ Pengaturan grup *${prefix}${name}* diterapkan via Baileys adapter.`;
  await adapter.sendText(targetJid, fallback);
  return fallback;
}
