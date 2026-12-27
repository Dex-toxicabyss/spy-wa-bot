import type { WASocket } from 'baileys';
import type { MessagingAdapter } from '../../adapters/types.js';
import {
  checkTwoStepConfirmation,
  formatNumber,
  formatWibTime,
  maskPhone,
  spyCard,
  spyEmptyList,
  spyUsageError,
} from '../../core/formatter.js';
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

const MODERATION_CONTROL_NAMES = new Set([
  'warn', 'unwarn', 'listwarn', 'cekwarn', 'setmaxwarn', 'kick', 'ban',
  'promote', 'demote', 'delete', 'mute', 'unmute', 'blacklist', 'captcha',
  'addbadword', 'delbadword', 'listbadword', 'whitelistkudeta',
  'promotedetector', 'demotedetector',
]);

function ownerModerationAdapter(ctx: CommandExecutionContext, groupId: string): MessagingAdapter {
  const ownerJids = [...new Set(ctx.env.BOT_OWNER_NUMBERS
    .map((phone) => phone.replace(/\D/g, ''))
    .filter(Boolean)
    .map((phone) => `${phone}@s.whatsapp.net`))];
  if (!ownerJids.length) return ctx.adapter;
  return {
    ...ctx.adapter,
    sendText: async (_to, body) => {
      const deliveries = await Promise.allSettled(ownerJids.map((ownerJid) =>
        ctx.adapter.sendText(ownerJid, `Sumber: ${groupId}\n${body}`)));
      const success = deliveries.find((item) => item.status === 'fulfilled');
      if (success?.status === 'fulfilled') return success.value;
      throw new Error('Gagal mengirim laporan moderasi ke owner.');
    },
  };
}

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
      lastReason = err instanceof Error ? err.message : 'kendala permintaan ke WhatsApp';
    }
  }
  return { ok: false, reason: lastReason };
}

export async function handleGroupSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, replyJid, senderPhone, baileysSocket, config } = ctx;
  const targetJid = replyJid ?? senderPhone;
  const name = command.name;
  const adapter = targetJid.endsWith('@g.us') &&
    (name.startsWith('anti') || MODERATION_CONTROL_NAMES.has(name))
    ? ownerModerationAdapter(ctx, targetJid) : ctx.adapter;
  const prefix = ctx.prefix || config.prefix;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);

  if (!baileysSocket) {
    const msg = spyCard({
      title: 'KONEKSI BAILEYS DIBUTUHKAN',
      badge: `${prefix}${name}`,
      sections: [
        {
          lines: [
            `Perintah grup \`${prefix}${name}\` hanya berjalan ketika Baileys adapter terhubung.`,
          ],
        },
      ],
      footer: 'Tautkan perangkat WhatsApp di menu Dashboard terlebih dahulu.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const rootState = await automation.getState(ns);
  const globalFlagSpec = GROUP_FLAG_MAP[name];
  if (args[0]?.toLowerCase() === 'global' && globalFlagSpec) {
    if (!ctx.isOwner) {
      const msg = spyCard({ title: 'AKSES KHUSUS OWNER', sections: [{ lines: ['Pengaturan global hanya untuk owner bot.'] }] });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const mode = args[1]?.toLowerCase();
    if (!['on', 'off', 'aktif', 'mati'].includes(mode ?? '')) {
      const msg = spyUsageError({ command: name, prefix,
        reason: 'Pilih global on atau global off.',
        usage: `${prefix}${name} global <on|off>`,
        examples: [`${prefix}${name} global on`, `${prefix}${name} global off`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const enabled = mode === 'on' || mode === 'aktif';
    rootState.globalGroupFlags[globalFlagSpec.key] = enabled;
    for (const group of Object.values(rootState.groups)) group[globalFlagSpec.key] = enabled;
    await automation.persistState(ns);
    const msg = spyCard({ title: 'PENGATURAN GLOBAL GRUP', badge: enabled ? 'AKTIF' : 'NONAKTIF',
      sections: [{ lines: [
        `• Fitur: *${globalFlagSpec.label}*`,
        `• Grup yang diperbarui: *${Object.keys(rootState.groups).length}*`,
        '• Grup baru mengikuti pengaturan global ini.',
      ] }], footer: `Ubah satu grup saja dengan ${prefix}${name} <on|off> di grup tersebut.` });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (!targetJid.endsWith('@g.us')) {
    if (name === 'antiedit' && ctx.isOwner) {
      const currentPcEdit = rootState.antieditpc ?? rootState.antideletepc;
      const nextVal = parseToggle(args[0], currentPcEdit);
      rootState.antieditpc = nextVal;
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'ANTI-EDIT CHAT PRIBADI',
        badge: nextVal ? 'AKTIF' : 'NONAKTIF',
        sections: [
          {
            lines: [
              `• Status Fitur: *${nextVal ? 'Aktif Memantau' : 'Nonaktif'}*`,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Ubah status dengan ${prefix}antiedit ${nextVal ? 'off' : 'on'} di DM.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'KHUSUS OBROLAN GRUP',
      badge: `${prefix}${name}`,
      sections: [
        {
          lines: [
            `Perintah \`${prefix}${name}\` dirancang untuk obrolan grup WhatsApp.`,
            '• Ruang Saat Ini: *Chat Pribadi*',
          ],
        },
      ],
      footer: `Kirim perintah di dalam grup tempat bot bergabung.`,
    });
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
    const msg = spyCard({
      title: 'KEAMANAN & MODERASI GRUP',
      badge: nextVal ? 'AKTIF' : 'NONAKTIF',
      sections: [
        {
          lines: [
            `• Fitur: *${flagSpec.label}*`,
            `• Status Sekarang: *${nextVal ? 'AKTIF' : 'NONAKTIF'}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}${name} ${nextVal ? 'off' : 'on'} untuk mengganti status.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'unmute') {
    grp.mute = false;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'BOT DIAKTIFKAN KEMBALI',
      badge: 'UNMUTE',
      sections: [{ lines: ['Bot kembali merespon seluruh anggota di grup ini.'] }],
      footer: `Senyapkan lagi kapan saja dengan ${prefix}mute on.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const meta = await baileysSocket.groupMetadata(targetJid);
  const participantJids = meta.participants.map((p) => p.id);

  // 2. Group Metadata & Moderation
  if (name === 'infogc') {
    const admins = meta.participants.filter((p) => p.admin).length;
    const msg = spyCard({
      title: 'INFORMASI GRUP',
      badge: `${formatNumber(meta.participants.length)} ANGGOTA`,
      sections: [
        {
          lines: [
            `• Nama Grup: *${meta.subject}*`,
            `• Group JID: \`${meta.id}\``,
            `• Anggota: *${formatNumber(meta.participants.length)}* (Admin: *${admins}*)`,
          ],
        },
        {
          heading: 'Konfigurasi Proteksi',
          lines: [
            `• Welcome: *${grp.welcome ? 'ON' : 'OFF'}* | Anti-Link: *${grp.antilink ? 'ON' : 'OFF'}*`,
            `• Anti-Delete: *${grp.antidelete ? 'ON' : 'OFF'}* | Max Warn: *${grp.maxWarn}x*`,
            `• Deskripsi: ${(meta.desc ?? '-').slice(0, 120)}`,
          ],
        },
      ],
      footer: `Lihat daftar admin grup dengan ${prefix}cekadmin.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'cekadmin') {
    const admins = meta.participants.filter((p) => p.admin);
    const msg = spyCard({
      title: 'DAFTAR ADMIN GRUP',
      badge: `${formatNumber(admins.length)} ADMIN`,
      sections: [
        {
          lines:
            admins.length > 0
              ? admins.map((a) => `• @${extractPhoneDigits(a.id)}`)
              : ['Belum ada data admin terdeteksi.'],
        },
      ],
      footer: `Cek rincian konfigurasi grup lewat ${prefix}infogc.`,
    });
    await baileysSocket.sendMessage(targetJid, { text: msg, mentions: admins.map((a) => a.id) });
    return 'Daftar admin dikirim';
  }

  if (name === 'tagall' || name === 'hidetag' || name === 'totag') {
    const text =
      name === 'hidetag' || name === 'totag'
        ? rawArgs.trim() || ctx.quotedText || '📢 Pengumuman grup'
        : spyCard({
            title: 'PENGUMUMAN GRUP',
            badge: `${formatNumber(participantJids.length)} MENTION`,
            sections: [
              {
                lines: [
                  rawArgs.trim() || 'Perhatian seluruh anggota grup!',
                  ...participantJids.map((jid) => `• @${extractPhoneDigits(jid)}`),
                ],
              },
            ],
            footer: `Tag seluruh anggota oleh admin grup.`,
          });
    await baileysSocket.sendMessage(targetJid, { text, mentions: participantJids });
    return `${name} dikirim ke ${participantJids.length} anggota`;
  }

  if (name === 'linkgc') {
    const code = await baileysSocket.groupInviteCode(targetJid);
    const msg = spyCard({
      title: 'TAUTAN UNDANGAN GRUP',
      badge: 'INVITE LINK',
      sections: [{ lines: [`https://chat.whatsapp.com/${code}`] }],
      footer: `Reset tautan undangan kapan saja lewat ${prefix}revoke.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'revoke') {
    const code = await baileysSocket.groupRevokeInvite(targetJid);
    const msg = spyCard({
      title: 'TAUTAN UNDANGAN DIRESET',
      badge: 'TAUTAN BARU',
      sections: [{ lines: [`https://chat.whatsapp.com/${code}`] }],
      footer: 'Tautan undangan sebelumnya kini sudah tidak berlaku lagi.',
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setnamegc') {
    if (!rawArgs.trim()) {
      const msg = spyUsageError({
        command: 'setnamegc',
        prefix,
        reason: 'Nama baru untuk subjek grup WhatsApp belum dimasukkan.',
        usage: `${prefix}setnamegc <nama_grup_baru>`,
        examples: [
          `${prefix}setnamegc Komunitas SPY Bot`,
          `${prefix}setnamegc Tim Engineering 2026`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await baileysSocket.groupUpdateSubject(targetJid, rawArgs.trim());
    const msg = spyCard({
      title: 'NAMA GRUP DIPERBARUI',
      badge: 'TERSIMPAN',
      sections: [{ lines: [`• Nama Baru: *${rawArgs.trim()}*`] }],
      footer: `Diperbarui pada ${formatWibTime()}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setdesc') {
    await baileysSocket.groupUpdateDescription(targetJid, rawArgs.trim());
    const msg = spyCard({
      title: 'DESKRIPSI GRUP DIPERBARUI',
      badge: 'TERSIMPAN',
      sections: [
        {
          lines: [
            rawArgs.trim()
              ? `• Deskripsi Baru: "${rawArgs.trim().slice(0, 140)}"`
              : '• Deskripsi grup dikosongkan.',
          ],
        },
      ],
      footer: `Cek info terbaru grup melalui ${prefix}infogc.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'setppgc') {
    if (!ctx.mediaBase64) {
      const msg = spyUsageError({
        command: 'setppgc',
        prefix,
        reason: 'Belum ada lampiran foto untuk dijadikan ikon profil grup.',
        usage: `Kirim gambar dengan caption ${prefix}setppgc`,
        examples: [`${prefix}setppgc (kirim bersama foto)`, `${prefix}infogc`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    await baileysSocket.updateProfilePicture(targetJid, Buffer.from(clean, 'base64'));
    const msg = spyCard({
      title: 'IKON GRUP DIPERBARUI',
      badge: 'FOTO BARU',
      sections: [{ lines: [`Foto profil grup *${meta.subject}* telah diganti.`] }],
      footer: `Diperbarui pada ${formatWibTime()}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'open' || name === 'close') {
    await baileysSocket.groupSettingUpdate(
      targetJid,
      name === 'open' ? 'not_announcement' : 'announcement',
    );
    const msg = spyCard({
      title: name === 'open' ? 'GRUP DIBUKA' : 'GRUP DITUTUP',
      badge: name.toUpperCase(),
      sections: [
        {
          lines: [
            name === 'open'
              ? 'Semua anggota kini diizinkan mengirim pesan ke obrolan grup.'
              : 'Pengiriman pesan dibatasi sementara khusus untuk Admin Grup.',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ubah status kembali dengan ${prefix}${name === 'open' ? 'close' : 'open'}.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kick' || name === 'add' || name === 'promote' || name === 'demote') {
    const quotedCtx = getQuotedContext(ctx);
    const hintJid = quotedCtx?.mentionedJid?.[0] ?? quotedCtx?.participant ?? null;
    const gate =
      name === 'add'
        ? checkTwoStepConfirmation({
            scopeKey: `${ns}:${targetJid}:${senderPhone}`,
            command: 'add',
            prefix,
            args,
            title: 'KONFIRMASI TAMBAH ANGGOTA',
            impactSummary:
              'Mengundang/menambahkan nomor secara langsung memiliki risiko pembatasan spam akun WhatsApp.',
            riskLevel: 'HIGH',
          })
        : { confirmed: true, cleanArgs: args, cleanRawArgs: rawArgs };

    const targetDigits = extractPhoneDigits(gate.cleanArgs[0] || hintJid || '');
    if (targetDigits.length < 7) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Target anggota (@mention, nomor WA, atau balas pesan target) belum ditentukan.',
        usage: `${prefix}${name} <@user|nomor_wa>`,
        examples: [
          `${prefix}${name} 6285711223344`,
          `${prefix}${name} @member`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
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
      ? spyCard({
          title: `MODERASI GRUP • ${name.toUpperCase()}`,
          badge: 'SELESAI',
          sections: [
            {
              lines: [
                `• Target: \`${maskPhone(targetDigits)}\``,
                `• Aksi: *${name.toUpperCase()}* selesai dijalankan.`,
                `• Waktu: ${formatWibTime()}`,
              ],
            },
          ],
          footer: `Cek daftar anggota terkini lewat ${prefix}infogc.`,
        })
      : spyCard({
          title: `AKSI GRUP TERTAHAN`,
          badge: `${prefix}${name}`,
          sections: [
            {
              lines: [
                `• Target: \`${maskPhone(targetDigits)}\``,
                `• Kendala: ${result.reason ?? 'Bot perlu hak Admin Grup atau nomor memblokir undangan.'}`,
              ],
            },
          ],
          footer:
            name === 'add'
              ? `Gunakan ${prefix}linkgc agar calon anggota bergabung lewat tautan resmi.`
              : 'Pastikan bot sudah diangkat menjadi Admin Grup.',
        });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'kickme') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${targetJid}:${senderPhone}`,
      command: 'kickme',
      prefix,
      args,
      title: 'KONFIRMASI KELUAR MANDIRI',
      impactSummary: `Kamu (@${senderPhone}) akan dikeluarkan langsung dari grup *${meta.subject}*.`,
      riskLevel: 'MEDIUM',
    });
    if (!gate.confirmed) {
      await adapter.sendText(targetJid, gate.promptCard!);
      return gate.promptCard!;
    }
    await adapter.sendText(
      targetJid,
      spyCard({
        title: 'KELUAR ATAS PERMINTAAN SENDIRI',
        badge: maskPhone(senderPhone),
        sections: [{ lines: [`• Anggota: @${senderPhone}`, `• Grup: *${meta.subject}*`] }],
        footer: 'Sampai jumpa kembali di lain kesempatan.',
      }),
    );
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
      const msg = spyCard({
        title: 'PERMINTAAN JOIN DISETUJUI',
        badge: `${formatNumber(targets.length)} CALON`,
        sections: [{ lines: [`• Disetujui: *${formatNumber(targets.length)} permintaan*`] }],
        footer: `Periksa sisa antrean dengan ${prefix}reqjoin.`,
      });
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
      const msg = spyCard({
        title: 'PERMINTAAN JOIN DITOLAK',
        badge: `${formatNumber(targets.length)} CALON`,
        sections: [{ lines: [`• Ditolak: *${formatNumber(targets.length)} permintaan*`] }],
        footer: `Periksa antrean terbaru lewat ${prefix}reqjoin.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (pendingJids.length === 0) {
      const msg = spyEmptyList({
        title: 'PERMINTAAN GABUNG GRUP',
        description: 'Tidak ada antrean permintaan bergabung yang menunggu persetujuan admin.',
        nextCommand: `${prefix}infogc`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'ANTREAN PERMINTAAN JOIN',
      badge: `${formatNumber(pendingJids.length)} CALON`,
      sections: [
        {
          lines: pendingJids.map((j) => `• \`${extractPhoneDigits(j)}\``),
        },
      ],
      footer: `Ketik ${prefix}reqjoin acc untuk terima atau ${prefix}reqjoin reject untuk tolak.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'poll') {
    const parts = rawArgs
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 3) {
      const msg = spyUsageError({
        command: 'poll',
        prefix,
        reason: 'Jajak pendapat memerlukan 1 judul pertanyaan dan minimal 2 pilihan.',
        usage: `${prefix}poll <Judul>|<Opsi 1>|<Opsi 2>`,
        examples: [
          `${prefix}poll Jadwal Mabar|Malam Ini|Besok Malam`,
          `${prefix}poll Menu Bukber|Sate|Bakso|Soto`,
        ],
      });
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
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Belum ada pesan yang dibalas (reply) sebagai target perintah.',
        usage: `Balas pesan target lalu ketik ${prefix}${name}`,
        examples: [`${prefix}${name} (reply pesan target)`, `${prefix}infogc`],
      });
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
      const msg = spyCard({
        title: 'BATAS WARN DIPERBARUI',
        badge: `${grp.maxWarn}x MAX`,
        sections: [
          {
            lines: [
              `• Batas Auto-Kick: *${grp.maxWarn} kali peringatan*`,
              `• Grup: *${meta.subject}*`,
            ],
          },
        ],
        footer: `Pantau daftar anggota yang sudah kena warn lewat ${prefix}listwarn.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'cekwarn') {
      const target = extractPhoneDigits(args[0] || senderPhone) || senderPhone;
      const count = grp.warnings[target] ?? 0;
      const msg = spyCard({
        title: 'CEK SKOR WARN',
        badge: `${count}/${grp.maxWarn}`,
        sections: [
          {
            lines: [
              `• Anggota: @${target}`,
              `• Akumulasi Peringatan: *${count}/${grp.maxWarn}*`,
            ],
          },
        ],
        footer: `Kurangi peringatan dengan ${prefix}unwarn @user.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listwarn') {
      const entries = Object.entries(grp.warnings).filter(([, c]) => c > 0);
      if (entries.length === 0) {
        const msg = spyEmptyList({
          title: 'DAFTAR PERINGATAN GRUP',
          description: 'Tidak ada anggota grup yang sedang memiliki catatan peringatan (Warn).',
          nextCommand: `${prefix}setmaxwarn 3`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'DAFTAR PERINGATAN GRUP',
        badge: `${formatNumber(entries.length)} ANGGOTA`,
        sections: [
          {
            lines: entries.map(([p, c]) => `• @${p}: *${c}/${grp.maxWarn}* warn`),
          },
        ],
        footer: `Reset semua peringatan lewat ${prefix}unwarn all.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'unwarn' && (args[0] || '').toLowerCase() === 'all') {
      const warnedCount = Object.values(grp.warnings).filter((c) => c > 0).length;
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${targetJid}:${senderPhone}`,
        command: 'unwarn',
        prefix,
        args,
        title: 'KONFIRMASI RESET SEMUA WARN',
        impactSummary: `Seluruh catatan peringatan (*${formatNumber(warnedCount)} anggota*) di grup ini akan dinolkan.`,
        riskLevel: 'MEDIUM',
      });
      if (!gate.confirmed) {
        await adapter.sendText(targetJid, gate.promptCard!);
        return gate.promptCard!;
      }
      grp.warnings = {};
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'SEMUA WARN DIRESET',
        badge: `${formatNumber(warnedCount)} ANGGOTA`,
        sections: [{ lines: [`Catatan peringatan seluruh anggota dikembalikan ke *0/${grp.maxWarn}*.`] }],
        footer: `Cek daftar terkini melalui ${prefix}listwarn.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const quotedCtx = getQuotedContext(ctx);
    const hintJid = quotedCtx?.mentionedJid?.[0] ?? quotedCtx?.participant ?? null;
    const target = extractPhoneDigits(args[0] || hintJid || '');
    if (target.length < 7) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Anggota target belum dipilih via @mention, nomor WA, atau balas pesan.',
        usage: `${prefix}${name} <@user|nomor_wa>`,
        examples: [
          `${prefix}${name} @anggota`,
          name === 'unwarn' ? `${prefix}unwarn all` : `${prefix}listwarn`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'unwarn') {
      const prev = grp.warnings[target] ?? 0;
      const next = Math.max(0, prev - 1);
      grp.warnings[target] = next;
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'PERINGATAN DIKURANGI',
        badge: `${next}/${grp.maxWarn}`,
        sections: [
          {
            lines: [
              `• Target: @${target}`,
              `• Skor Warn: ${prev} → *${next}/${grp.maxWarn}*`,
            ],
          },
        ],
        footer: `Cek seluruh peringatan grup melalui ${prefix}listwarn.`,
      });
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
        ? spyCard({
            title: 'BATAS WARN • KICK OTOMATIS',
            badge: `WARN ${next}/${grp.maxWarn}`,
            sections: [
              {
                lines: [
                  `• Target: @${target}`,
                  `• Akumulasi: *${next}/${grp.maxWarn}* (Maksimal Tercapai)`,
                  '• Tindakan: Anggota dikeluarkan dari grup.',
                ],
              },
            ],
            footer: 'Patuhi tata tertib grup untuk menghindari tindakan otomatis.',
          })
        : spyCard({
            title: 'BATAS WARN TERCAPAI',
            badge: `WARN ${next}/${grp.maxWarn}`,
            sections: [
              {
                lines: [
                  `• Target: @${target}`,
                  `• Status: Mencapai batas *${next}/${grp.maxWarn}*, namun penindakan tertahan (${result.reason}).`,
                ],
              },
            ],
            footer: 'Pastikan bot berstatus Admin Grup agar kick otomatis berjalan.',
          });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'PERINGATAN DIBERIKAN',
      badge: `WARN ${next}/${grp.maxWarn}`,
      sections: [
        {
          lines: [
            `• Anggota: @${target}`,
            `• Akumulasi Saat Ini: *${next}/${grp.maxWarn}*`,
          ],
        },
      ],
      footer: `Jika mencapai ${grp.maxWarn} warn, anggota akan dikeluarkan otomatis.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'addbadword' || name === 'delbadword' || name === 'listbadword') {
    if (name === 'listbadword') {
      if (grp.badwords.length === 0) {
        const msg = spyEmptyList({
          title: 'DAFTAR KATA TERLARANG',
          description: 'Belum ada kata terlarang yang didaftarkan pada filter antibadword grup ini.',
          nextCommand: `${prefix}addbadword kata_kasar`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'DAFTAR KATA TERLARANG',
        badge: `${formatNumber(grp.badwords.length)} KATA`,
        sections: [{ lines: [grp.badwords.map((w) => `\`${w}\``).join(', ')] }],
        footer: `Hapus kata dari daftar lewat ${prefix}delbadword <kata>.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const word = rawArgs.trim().toLowerCase();
    if (!word) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Kata yang ingin ditambahkan atau dihapus dari filter badword belum diisi.',
        usage: `${prefix}${name} <kata>`,
        examples: [`${prefix}${name} spammer`, `${prefix}listbadword`],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'addbadword' && !grp.badwords.includes(word)) {
      grp.badwords.push(word);
    } else if (name === 'delbadword') {
      grp.badwords = grp.badwords.filter((w) => w !== word);
    }
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'FILTER BADWORD DIPERBARUI',
      badge: `${formatNumber(grp.badwords.length)} KATA`,
      sections: [
        {
          lines: [
            `• Kata: \`${word}\` (${name === 'addbadword' ? 'Ditambahkan' : 'Dihapus'})`,
            `• Total Daftar: *${formatNumber(grp.badwords.length)} kata*`,
          ],
        },
      ],
      footer: `Pastikan filter aktif melalui ${prefix}antibadword on.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'blacklist' || name === 'whitelistkudeta') {
    const arr = name === 'blacklist' ? grp.blacklist : grp.whitelistkudeta;
    const sub = (args[0] || 'list').toLowerCase();
    const digits = extractPhoneDigits(args[1] || args[0] || '');
    const titleLabel = name === 'blacklist' ? 'BLACKLIST GRUP' : 'WHITELIST ANTI-KUDETA';
    if (sub === 'del' || sub === 'remove') {
      const next = arr.filter((p) => p !== digits);
      if (name === 'blacklist') grp.blacklist = next;
      else grp.whitelistkudeta = next;
      await automation.persistState(ns);
      const msg = spyCard({
        title: `${titleLabel} DIPERBARUI`,
        badge: 'DIHAPUS',
        sections: [
          {
            lines: [
              `• Nomor Dihapus: \`${digits || '-'}\``,
              `• Sisa Entri: *${formatNumber(next.length)}*`,
            ],
          },
        ],
        footer: `Cek daftar terkini dengan ${prefix}${name}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (digits.length >= 7) {
      if (!arr.includes(digits)) arr.push(digits);
      await automation.persistState(ns);
      const msg = spyCard({
        title: `${titleLabel} DIPERBARUI`,
        badge: 'DITAMBAH',
        sections: [
          {
            lines: [
              `• Nomor Ditambahkan: \`${maskPhone(digits)}\``,
              `• Total Entri: *${formatNumber(arr.length)}*`,
            ],
          },
        ],
        footer: `Lihat seluruh entri lewat ${prefix}${name}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (arr.length === 0) {
      const msg = spyEmptyList({
        title: titleLabel,
        description: `Belum ada nomor yang tercatat pada ${titleLabel.toLowerCase()} untuk grup ini.`,
        nextCommand: `${prefix}${name} add 628xxx`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: titleLabel,
      badge: `${formatNumber(arr.length)} NOMOR`,
      sections: [{ lines: arr.map((p) => `• \`${p}\``) }],
      footer: `Hapus entri kapan saja dengan ${prefix}${name} del <nomor>.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 4. Rules, Welcome/Bye templates & AFK
  if (name === 'setrules' || name === 'delrules') {
    grp.rules = name === 'setrules' ? rawArgs.trim() : '';
    await automation.persistState(ns);
    const msg =
      name === 'setrules'
        ? spyCard({
            title: 'PERATURAN GRUP DISIMPAN',
            badge: 'RULES',
            sections: [{ lines: [grp.rules || '(Teks aturan kosong)'] }],
            footer: `Hapus peraturan kapan saja lewat ${prefix}delrules.`,
          })
        : spyCard({
            title: 'PERATURAN GRUP DIHAPUS',
            badge: 'KOSONG',
            sections: [{ lines: ['Aturan khusus grup telah dibersihkan.'] }],
            footer: `Tetapkan aturan baru via ${prefix}setrules <teks>.`,
          });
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
    const msg = spyCard({
      title: 'TEMPLAT GRUP DIPERBARUI',
      badge: `${prefix}${name}`,
      sections: [
        {
          lines: [
            `• Pengaturan: \`${prefix}${name}\` telah disimpan.`,
            name === 'setwelcometype'
              ? `• Tipe Tampilan: *${grp.welcomeType.toUpperCase()}*`
              : `• Variabel Didukung: \`@user\`, \`@group\``,
          ],
        },
      ],
      footer: `Pastikan fitur aktif melalui ${prefix}welcome on atau ${prefix}goodbye on.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'afk') {
    const groupOnly = /^(?:here|group|grup)(?:\s|$)/i.test(rawArgs.trim());
    const detail = (groupOnly
      ? rawArgs.trim().replace(/^(?:here|group|grup)(?:\s+|$)/i, '')
      : rawArgs.trim()).trim();
    if (/^(?:off|stop|nonaktif)$/i.test(detail)) {
      const wasActive = groupOnly
        ? Boolean(rootState.afkUsersByGroup[targetJid]?.[senderPhone])
        : Boolean(rootState.afkUsers[senderPhone] || Object.values(rootState.afkUsersByGroup)
          .some((groupAfk) => groupAfk[senderPhone]));
      if (groupOnly) delete rootState.afkUsersByGroup[targetJid]?.[senderPhone];
      else {
        delete rootState.afkUsers[senderPhone];
        for (const groupAfk of Object.values(rootState.afkUsersByGroup)) delete groupAfk[senderPhone];
      }
      await automation.persistState(ns);
      const msg = wasActive ? 'Status AFK dinonaktifkan.' : 'Status AFK sudah nonaktif.';
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const reason = detail || 'Sedang sibuk';
    if (groupOnly) {
      delete rootState.afkUsers[senderPhone];
      rootState.afkUsersByGroup[targetJid] ??= {};
      rootState.afkUsersByGroup[targetJid]![senderPhone] = { reason, since: Date.now() };
    } else {
      for (const groupAfk of Object.values(rootState.afkUsersByGroup)) delete groupAfk[senderPhone];
      rootState.afkUsers[senderPhone] = { reason, since: Date.now() };
    }
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'MODE AFK AKTIF',
      badge: ctx.senderName,
      sections: [
        {
          lines: [
            `• Pengguna: *${ctx.senderName}*`,
            `• Alasan: "${reason}"`,
            `• Berlaku: *${groupOnly ? 'Grup ini saja' : 'Semua grup'}*`,
            `• Mulai Sejak: ${formatWibTime()}`,
          ],
        },
      ],
      footer: ctx.isOwner
        ? `AFK tetap aktif sampai kamu mengetik ${prefix}afk ${groupOnly ? 'here off' : 'off'}.`
        : `AFK otomatis nonaktif saat kamu chat lagi. Kamu juga bisa mengetik ${prefix}afk ${groupOnly ? 'here off' : 'off'}.`,
    });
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
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: 'Kata kunci atau isi balasan list dengan pemisah "|" belum lengkap.',
        usage: `${prefix}${name} <kata_kunci>|<isi_balasan>`,
        examples: [
          `${prefix}${name} rekening|BCA 1234567890 a/n Toko SPY`,
          `${prefix}${name} pricelist|Paket A 50k • Paket B 100k`,
        ],
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    grp.listRespon[key] = reply;
    await automation.persistState(ns);
    const msg = spyCard({
      title: name === 'updatelist' ? 'LIST GRUP DIPERBARUI' : 'LIST GRUP DITAMBAHKAN',
      badge: key.slice(0, 18),
      sections: [
        {
          lines: [
            `• Kata Kunci: *"${key}"*`,
            `• Isi Balasan: "${reply.slice(0, 120)}"`,
          ],
        },
      ],
      footer: `Lihat seluruh daftar list lewat ${prefix}list.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'dellist' || name === 'resetlist' || name === 'list') {
    if (name === 'resetlist') {
      const count = Object.keys(grp.listRespon).length;
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${targetJid}:${senderPhone}`,
        command: 'resetlist',
        prefix,
        args,
        title: 'KONFIRMASI HAPUS SEMUA LIST',
        impactSummary: `*${formatNumber(count)} entri auto-reply* di grup ini akan dihapus permanen.`,
        riskLevel: 'HIGH',
      });
      if (!gate.confirmed) {
        await adapter.sendText(targetJid, gate.promptCard!);
        return gate.promptCard!;
      }
      grp.listRespon = {};
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'SEMUA LIST DIHAPUS',
        badge: `${formatNumber(count)} ITEM`,
        sections: [{ lines: [`Seluruh *${formatNumber(count)} entri list* di grup ini dikosongkan.`] }],
        footer: `Tambah item baru lewat ${prefix}addlist kunci|balasan.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'dellist') {
      const k = rawArgs.trim().toLowerCase();
      if (!k) {
        const msg = spyUsageError({
          command: 'dellist',
          prefix,
          reason: 'Nama kata kunci list yang akan dihapus belum diisi.',
          usage: `${prefix}dellist <kata_kunci>`,
          examples: [`${prefix}dellist rekening`, `${prefix}list`],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      delete grp.listRespon[k];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'LIST DIHAPUS',
        badge: k.slice(0, 16),
        sections: [{ lines: [`Kata kunci *"${k}"* dihapus dari daftar balasan grup.`] }],
        footer: `Cek sisa daftar list melalui ${prefix}list.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const keys = Object.keys(grp.listRespon);
    if (keys.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR LIST GRUP',
        description: 'Grup ini belum memiliki kata kunci auto-reply store.',
        nextCommand: `${prefix}addlist katalog|Ketik order untuk pemesanan.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR LIST GRUP',
      badge: `${formatNumber(keys.length)} ITEM`,
      sections: [{ lines: keys.map((k, i) => `${i + 1}. \`${k}\``) }],
      footer: `Kata kunci dapat muncul di dalam kalimat. Tambah item lewat ${prefix}addlist.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 6. Tag Groups
  if (name === 'settag' || name === 'deltag' || name === 'listtag' || name === 'tag') {
    if (name === 'listtag') {
      const entries = Object.entries(grp.tagGroups);
      if (entries.length === 0) {
        const msg = spyEmptyList({
          title: 'KELOMPOK TAG GRUP',
          description: 'Belum ada preset kelompok tag anggota di grup ini.',
          nextCommand: `${prefix}settag tim 62812xxxx 62857xxxx`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'KELOMPOK TAG GRUP',
        badge: `${formatNumber(entries.length)} PRESET`,
        sections: [
          {
            lines: entries.map(
              ([k, list]) => `• \`${k}\` (*${formatNumber(list.length)} anggota*)`,
            ),
          },
        ],
        footer: `Panggil kelompok tag dengan ${prefix}tag <nama_preset>.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const tagName = (args[0] || '').toLowerCase();
    if (name === 'deltag') {
      if (!tagName) {
        const msg = spyUsageError({
          command: 'deltag',
          prefix,
          reason: 'Nama kelompok tag yang ingin dihapus belum diisi.',
          usage: `${prefix}deltag <nama_preset>`,
          examples: [`${prefix}deltag tim`, `${prefix}listtag`],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      delete grp.tagGroups[tagName];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'KELOMPOK TAG DIHAPUS',
        badge: tagName,
        sections: [{ lines: [`Preset tag \`${tagName}\` telah dihapus.`] }],
        footer: `Lihat preset aktif tersisa lewat ${prefix}listtag.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'settag') {
      const nums = args.slice(1).map(extractPhoneDigits).filter((d) => d.length >= 7);
      if (!tagName || nums.length === 0) {
        const msg = spyUsageError({
          command: 'settag',
          prefix,
          reason: 'Nama kelompok tag atau daftar nomor anggota tidak lengkap.',
          usage: `${prefix}settag <nama> <628xxx> [628yyy...]`,
          examples: [
            `${prefix}settag admin 6281234567890 6285711223344`,
            `${prefix}listtag`,
          ],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.tagGroups[tagName] = nums.map((n) => `${n}@s.whatsapp.net`);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'KELOMPOK TAG DISIMPAN',
        badge: tagName.toUpperCase(),
        sections: [
          {
            lines: [
              `• Preset: \`${tagName}\``,
              `• Jumlah Anggota: *${formatNumber(nums.length)} orang*`,
            ],
          },
        ],
        footer: `Mention cepat seluruh anggota preset via ${prefix}tag ${tagName}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const targets = grp.tagGroups[tagName] ?? participantJids;
    const msg = spyCard({
      title: `TAG ${tagName ? tagName.toUpperCase() : 'SEMUA ANGGOTA'}`,
      badge: `${formatNumber(targets.length)} ORANG`,
      sections: [{ lines: [targets.map((j) => `@${extractPhoneDigits(j)}`).join(' ')] }],
      footer: `Kelola preset tag dengan ${prefix}settag atau ${prefix}listtag.`,
    });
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
      grp.absenTitle =
        rawArgs.trim() || `Absen ${formatWibTime(new Date(), 'datetime')}`;
      grp.absenUsers = [];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'SESI ABSENSI DIBUKA',
        badge: 'AKTIF',
        sections: [
          {
            lines: [
              `• Judul Sesi: *${grp.absenTitle}*`,
              `• Waktu Buka: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}absen untuk mencatat kehadiranmu sekarang.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'delabsen') {
      grp.absenTitle = null;
      grp.absenUsers = [];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'SESI ABSENSI DITUTUP',
        badge: 'SELESAI',
        sections: [{ lines: ['Data sesi absen grup saat ini telah dihapus.'] }],
        footer: `Buka sesi baru kapan saja lewat ${prefix}mulaiabsen <judul>.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!grp.absenTitle) {
      const msg = spyEmptyList({
        title: 'ABSENSI GRUP',
        description: 'Belum ada sesi absensi aktif di grup ini.',
        nextCommand: `${prefix}mulaiabsen Rapat Harian`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'absen') {
      if (!grp.absenUsers.includes(senderPhone)) {
        grp.absenUsers.push(senderPhone);
        await automation.persistState(ns);
      }
      const msg = spyCard({
        title: 'KEHADIRAN DICATAT',
        badge: `${formatNumber(grp.absenUsers.length)} HADIR`,
        sections: [
          {
            lines: [
              `• Sesi: *${grp.absenTitle}*`,
              `• Peserta: @${senderPhone}`,
              `• Total Hadir: *${formatNumber(grp.absenUsers.length)} orang*`,
            ],
          },
        ],
        footer: `Lihat rekap kehadiran melalui ${prefix}cekabsen.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'tagbelumabsen') {
      const absent = participantJids.filter((j) => !grp.absenUsers.includes(extractPhoneDigits(j)));
      const msg =
        absent.length === 0
          ? spyCard({
              title: 'ABSENSI LENGKAP',
              badge: '100%',
              sections: [{ lines: [`Seluruh anggota telah mengisi absen *${grp.absenTitle}*!`] }],
              footer: `Tutup sesi dengan ${prefix}delabsen jika sudah selesai.`,
            })
          : spyCard({
              title: 'PENGINGAT BELUM ABSEN',
              badge: `${formatNumber(absent.length)} ORANG`,
              sections: [
                {
                  lines: [
                    `• Sesi: *${grp.absenTitle}*`,
                    absent.map((j) => `@${extractPhoneDigits(j)}`).join(' '),
                  ],
                },
              ],
              footer: `Segera ketik ${prefix}absen untuk mencatat kehadiranmu.`,
            });
      await baileysSocket.sendMessage(targetJid, { text: msg, mentions: absent });
      return msg;
    }
    if (grp.absenUsers.length === 0) {
      const msg = spyEmptyList({
        title: `ABSEN • ${grp.absenTitle.toUpperCase()}`,
        description: 'Belum ada anggota yang mencatat kehadiran pada sesi ini.',
        nextCommand: `${prefix}absen`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: `DAFTAR HADIR`,
      badge: `${formatNumber(grp.absenUsers.length)} HADIR`,
      sections: [
        {
          heading: grp.absenTitle,
          lines: grp.absenUsers.map((p, i) => `${i + 1}. @${p}`),
        },
      ],
      footer: `Mention yang belum absen via ${prefix}tagbelumabsen.`,
    });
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
      const msg = spyCard({
        title: 'SESI VOTING DIHAPUS',
        badge: 'DITUTUP',
        sections: [{ lines: ['Kotak voting aktif di grup ini telah dihentikan dan dibersihkan.'] }],
        footer: `Buka voting baru lewat ${prefix}vote <topik>.`,
      });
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
      const msg = spyCard({
        title: 'VOTING GRUP DIBUKA',
        badge: 'AKTIF',
        sections: [
          {
            lines: [
              `• Topik: *"${grp.voteState.topic}"*`,
              `• Setuju: \`${prefix}upvote\``,
              `• Tolak: \`${prefix}devote\``,
              `• Netral: \`${prefix}netral\``,
            ],
          },
        ],
        footer: `Pantau skor kapan saja lewat ${prefix}cekvote.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (!grp.voteState) {
      const msg = spyEmptyList({
        title: 'VOTING GRUP',
        description: 'Belum ada sesi voting berjalan di grup ini.',
        nextCommand: `${prefix}vote Liburan Akhir Pekan`,
      });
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
    const msg = spyCard({
      title: 'HASIL VOTING SEMENTARA',
      badge: `${formatNumber(grp.voteState.yes.length + grp.voteState.no.length + grp.voteState.neutral.length)} SUARA`,
      sections: [
        {
          heading: grp.voteState.topic,
          lines: [
            `• Setuju 👍: *${formatNumber(grp.voteState.yes.length)}*`,
            `• Tolak 👎: *${formatNumber(grp.voteState.no.length)}*`,
            `• Netral ⚪: *${formatNumber(grp.voteState.neutral.length)}*`,
          ],
        },
      ],
      footer: `Tutup sesi voting dengan ${prefix}delvote.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  // 8. Transaksi Store & Rekap
  if (name === 'proses' || name === 'done' || name === 'batal' || name === 'listproses' || name === 'settrx' || name === 'rekap') {
    if (name === 'settrx') {
      const [p = '', d = '', b = ''] = rawArgs.split('|');
      if (!p.trim()) {
        const msg = spyUsageError({
          command: 'settrx',
          prefix,
          reason: 'Templat pesan PROSES/DONE/BATAL belum lengkap dengan pemisah "|".',
          usage: `${prefix}settrx <proses>|<done>|<batal>`,
          examples: [
            `${prefix}settrx Pesanan {id}: {note}|Selesai {id}|Dibatalkan {id}`,
            `${prefix}rekap`,
          ],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      if (p.trim()) grp.trxTemplates.proses = p.trim();
      if (d.trim()) grp.trxTemplates.done = d.trim();
      if (b.trim()) grp.trxTemplates.batal = b.trim();
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'TEMPLAT TRANSAKSI DISIMPAN',
        badge: 'STORE GRUP',
        sections: [{ lines: ['Format catatan PROSES, DONE, dan BATAL grup telah diperbarui.'] }],
        footer: `Uji coba sekarang dengan ${prefix}proses Uji Coba Order.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listproses') {
      const active = grp.transactions.filter((t) => t.status === 'PROSES');
      if (active.length === 0) {
        const msg = spyEmptyList({
          title: 'ANTREAN PESANAN',
          description: 'Tidak ada transaksi yang berstatus PROSES saat ini.',
          nextCommand: `${prefix}proses Nama Pesanan`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'ANTREAN PESANAN PROSES',
        badge: `${formatNumber(active.length)} ORDER`,
        sections: [{ lines: active.map((t) => `• \`#${t.id}\`: ${t.note}`) }],
        footer: `Tandai selesai lewat ${prefix}done <catatan>.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'rekap') {
      const now = Date.now();
      const d1 = grp.transactions.filter((t) => now - t.createdAt <= 86_400_000).length;
      const d7 = grp.transactions.filter((t) => now - t.createdAt <= 7 * 86_400_000).length;
      const d30 = grp.transactions.filter((t) => now - t.createdAt <= 30 * 86_400_000).length;
      const doneCount = grp.transactions.filter((t) => t.status === 'DONE').length;
      const msg = spyCard({
        title: 'REKAP TRANSAKSI GRUP',
        badge: `${formatNumber(grp.transactions.length)} TOTAL`,
        sections: [
          {
            lines: [
              `• 24 Jam Terakhir: *${formatNumber(d1)} transaksi*`,
              `• 7 Hari Terakhir: *${formatNumber(d7)} transaksi*`,
              `• 30 Hari Terakhir: *${formatNumber(d30)} transaksi*`,
              `• Status Selesai (DONE): *${formatNumber(doneCount)}*`,
            ],
          },
        ],
        footer: `Cek antrean aktif lewat ${prefix}listproses.`,
      });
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
      const tracked = Object.keys(grp.memberMsgCounts).length;
      const gate = checkTwoStepConfirmation({
        scopeKey: `${ns}:${targetJid}:${senderPhone}`,
        command: 'resettotalpesan',
        prefix,
        args,
        title: 'KONFIRMASI RESET STATISTIK PESAN',
        impactSummary: `Statistik jumlah pesan (*${formatNumber(tracked)} anggota*) pada grup ini akan dikembalikan ke 0.`,
        riskLevel: 'HIGH',
      });
      if (!gate.confirmed) {
        await adapter.sendText(targetJid, gate.promptCard!);
        return gate.promptCard!;
      }
      grp.memberMsgCounts = {};
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'STATISTIK PESAN DIRESET',
        badge: `${formatNumber(tracked)} DATA`,
        sections: [{ lines: ['Seluruh catatan total pesan anggota di grup ini telah dinolkan.'] }],
        footer: `Pastikan penghitung aktif lewat ${prefix}totalpesan on.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listonline') {
      const now = Date.now();
      const online = Object.entries(grp.memberLastActive)
        .filter(([, ts]) => now - ts <= 20 * 60_000)
        .map(([p]) => p);
      if (online.length === 0) {
        const msg = spyEmptyList({
          title: 'ANGGOTA ONLINE (<20 MENIT)',
          description: 'Belum terdeteksi pesan masuk baru dari anggota grup dalam 20 menit terakhir.',
          nextCommand: `${prefix}listtotalpesan`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'ANGGOTA AKTIF (<20 MENIT)',
        badge: `${formatNumber(online.length)} ONLINE`,
        sections: [{ lines: online.map((p) => `• @${p}`) }],
        footer: `Diperiksa pukul ${formatWibTime()}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'listpasif') {
      const passive = participantJids
        .map((j) => extractPhoneDigits(j))
        .filter((p) => (grp.memberMsgCounts[p] ?? 0) === 0);
      if (passive.length === 0) {
        const msg = spyEmptyList({
          title: 'ANGGOTA PASIF',
          description: 'Seluruh anggota yang terdaftar di grup tercatat aktif berpartisipasi!',
          nextCommand: `${prefix}listtotalpesan`,
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      const msg = spyCard({
        title: 'ANGGOTA PASIF (0 PESAN)',
        badge: `${formatNumber(passive.length)} ANGGOTA`,
        sections: [{ lines: passive.slice(0, 25).map((p) => `• @${p}`) }],
        footer: `Menampilkan maks 25 anggota dari total ${formatNumber(passive.length)}.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const sorted = Object.entries(grp.memberMsgCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);
    if (sorted.length === 0) {
      const msg = spyEmptyList({
        title: 'TOP AKTIVITAS PESAN',
        description: 'Belum ada statistik pesan masuk yang tercatat pada grup ini.',
        nextCommand: `${prefix}totalpesan on`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'TOP AKTIVITAS PESAN GRUP',
      badge: `TOP ${sorted.length}`,
      sections: [
        {
          lines: sorted.map(([p, c], i) => `${i + 1}. @${p}: *${formatNumber(c)} pesan*`),
        },
      ],
      footer: `Reset penghitung kapan saja via ${prefix}resettotalpesan.`,
    });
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
      spyCard({
        title: 'EKSPOR KONTAK GRUP (.VCF)',
        badge: `${formatNumber(meta.participants.length)} KONTAK`,
        sections: [{ lines: [`• Berkas kontak *.vcf* berisi ${formatNumber(meta.participants.length)} anggota grup.`] }],
        footer: 'Ketuk berkas di atas untuk mengimpor ke daftar kontak ponselmu.',
      }),
    );
    return 'Kontak .vcf dikirim';
  }

  if (name === 'setultah' || name === 'delultah' || name === 'ultah') {
    if (name === 'delultah') {
      delete grp.birthdays[senderPhone];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'DATA ULANG TAHUN DIHAPUS',
        badge: maskPhone(senderPhone),
        sections: [{ lines: ['Catatan tanggal ulang tahunmu di grup ini telah dihapus.'] }],
        footer: `Simpan ulang kapan saja lewat ${prefix}setultah 17-08.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'setultah') {
      const val = rawArgs.trim();
      if (!/^\d{2}-\d{2}/.test(val)) {
        const msg = spyUsageError({
          command: 'setultah',
          prefix,
          reason: 'Format tanggal ulang tahun harus berupa DD-MM (contoh: 17-08).',
          usage: `${prefix}setultah <DD-MM>`,
          examples: [`${prefix}setultah 17-08`, `${prefix}setultah 24-09`],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.birthdays[senderPhone] = val.slice(0, 5);
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'ULANG TAHUN DISIMPAN',
        badge: val.slice(0, 5),
        sections: [
          {
            lines: [
              `• Anggota: @${senderPhone}`,
              `• Tanggal Lahir: *${val.slice(0, 5)}*`,
            ],
          },
        ],
        footer: `Lihat daftar ulang tahun grup dengan ${prefix}ultah.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const list = Object.entries(grp.birthdays);
    if (list.length === 0) {
      const msg = spyEmptyList({
        title: 'KALENDER ULANG TAHUN',
        description: 'Belum ada anggota grup yang menyimpan tanggal ulang tahun.',
        nextCommand: `${prefix}setultah 17-08`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'ULANG TAHUN ANGGOTA',
      badge: `${formatNumber(list.length)} ANGGOTA`,
      sections: [{ lines: list.map(([p, d]) => `• @${p}: *${d}*`) }],
      footer: `Daftarkan tanggalmu lewat ${prefix}setultah <DD-MM>.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'groupschedule' || name === 'grouptime' || name === 'setopen' || name === 'setclose') {
    if (name === 'setopen') {
      grp.groupSchedule.openText = rawArgs.trim();
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'PESAN BUKA GRUP DISIMPAN',
        badge: 'TERSIMPAN',
        sections: [{ lines: [`• Pesan Otomatis: "${rawArgs.trim() || '(Default)'}"`] }],
        footer: `Atur jadwal jam buka-tutup lewat ${prefix}groupschedule 06:00-22:00.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'setclose') {
      grp.groupSchedule.closeText = rawArgs.trim();
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'PESAN TUTUP GRUP DISIMPAN',
        badge: 'TERSIMPAN',
        sections: [{ lines: [`• Pesan Otomatis: "${rawArgs.trim() || '(Default)'}"`] }],
        footer: `Atur jadwal jam buka-tutup lewat ${prefix}groupschedule 06:00-22:00.`,
      });
      await adapter.sendText(targetJid, msg);
      return msg;
    }
    if (name === 'groupschedule') {
      const [openTime = '', closeTime = ''] = rawArgs.split(/[-| ]+/).map((s) => s.trim());
      if (!/^\d{2}:\d{2}$/.test(openTime) || !/^\d{2}:\d{2}$/.test(closeTime)) {
        const msg = spyUsageError({
          command: 'groupschedule',
          prefix,
          reason: 'Jam buka dan tutup harus menggunakan format 24 jam HH:mm-HH:mm.',
          usage: `${prefix}groupschedule <HH:mm>-<HH:mm>`,
          examples: [
            `${prefix}groupschedule 06:00-22:00`,
            `${prefix}groupschedule 08:00-23:30`,
          ],
        });
        await adapter.sendText(targetJid, msg);
        return msg;
      }
      grp.groupSchedule.openTime = openTime;
      grp.groupSchedule.closeTime = closeTime;
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'JADWAL GRUP OTOMATIS',
        badge: `${openTime}–${closeTime}`,
        sections: [
          {
            lines: [
              `• Jam Buka: *${openTime} WIB*`,
              `• Jam Tutup: *${closeTime} WIB*`,
            ],
          },
        ],
        footer: 'Bot akan mengatur izin chat grup otomatis sesuai jadwal.',
      });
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
    const msg = spyCard({
      title: willOpenNow ? 'GRUP DIBUKA SEMENTARA' : 'GRUP DITUTUP SEMENTARA',
      badge: `${mins} MENIT`,
      sections: [
        {
          lines: [
            `• Durasi Timer: *${formatNumber(mins)} menit*`,
            `• Status Sekarang: *${willOpenNow ? 'Terbuka' : 'Khusus Admin'}*`,
          ],
        },
      ],
      footer: `Status akan dikembalikan otomatis setelah ${formatNumber(mins)} menit.`,
    });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  if (name === 'ceksewa') {
    const active = grp.sewaExpiresAt && grp.sewaExpiresAt > Date.now();
    const msg =
      active && grp.sewaExpiresAt
        ? spyCard({
            title: 'STATUS SEWA GRUP',
            badge: 'AKTIF',
            sections: [
              {
                lines: [
                  `• Grup: *${meta.subject}*`,
                  `• Aktif Hingga: *${formatWibTime(grp.sewaExpiresAt, 'datetime')}*`,
                ],
              },
            ],
            footer: `Perpanjang masa sewa sebelum kedaluwarsa lewat ${prefix}owner.`,
          })
        : spyEmptyList({
            title: 'STATUS SEWA GRUP',
            description: `Grup *${meta.subject}* saat ini belum memiliki paket sewa aktif.`,
            nextCommand: `${prefix}sewa`,
          });
    await adapter.sendText(targetJid, msg);
    return msg;
  }

  const fallback = spyCard({
    title: 'PENGATURAN GRUP',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Pengaturan grup *${prefix}${name}* diterapkan via Baileys adapter.`] }],
    footer: `Ketik ${prefix}infogc untuk melihat rangkuman status grup.`,
  });
  await adapter.sendText(targetJid, fallback);
  return fallback;
}
