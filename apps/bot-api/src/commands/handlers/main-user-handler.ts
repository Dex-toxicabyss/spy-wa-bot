import {
  COMMAND_CATEGORIES,
  type CommandCategory,
  formatCommandDetail,
  formatSpyMenu,
} from '@spy/shared';
import type { CommandExecutionContext } from '../context.js';
import {
  checkTwoStepConfirmation,
  formatNumber,
  formatWibTime,
  maskPhone,
  progressBar,
  spyCard,
  spyEmptyList,
  spyUsageError,
} from '../../core/formatter.js';
import { BaileysAutomationService } from '../../services/baileys-automation-service.js';
import { handleRpgAndEconomyCommand } from '../user/rpg-vip-handler.js';

export async function handleMainCommand(ctx: CommandExecutionContext): Promise<string | void> {
  const { command, config, store, user, senderName, args, rawArgs, adapter, senderPhone, isOwner } = ctx;
  const prefix = config.prefix;
  const name = command.name;
  const ns = ctx.botId ?? 'main';
  const automation = ctx.automation ?? new BaileysAutomationService(null);
  const rootState = await automation.getState(ns);

  if (name === 'menu' || name === 'help') {
    const query = rawArgs.trim().toLowerCase();
    const allCommands = await store.listCommands();

    if (query) {
      const upper = query.toUpperCase() as CommandCategory;
      if (COMMAND_CATEGORIES.includes(upper)) {
        const text = formatSpyMenu({
          botName: config.botName,
          senderName,
          prefix,
          commands: allCommands,
          filterCategory: upper,
          onlyEnabled: true,
          onlyCloudApi: config.cloudApiOnlyMenu,
        });
        await adapter.sendText(senderPhone, text, ctx.messageId);
        return `Menu kategori ${upper} dikirim`;
      }

      const target = await store.getCommand(query);
      if (target) {
        const detail = formatCommandDetail(target, prefix, config.botName);
        await adapter.sendText(senderPhone, detail, ctx.messageId);
        return `Panduan ${prefix}${target.name} dikirim`;
      }

      await adapter.sendText(
        senderPhone,
        spyCard({
          title: 'KATEGORI ATAU PERINTAH TIDAK DITEMUKAN',
          badge: rawArgs.trim().slice(0, 18),
          sections: [
            {
              lines: [
                `Pencarian "${rawArgs.trim()}" belum cocok dengan daftar perintah atau kategori ${config.botName}.`,
                `• Total Kategori: *${COMMAND_CATEGORIES.length}*`,
              ],
            },
          ],
          footer: `Ketik ${prefix}menu untuk melihat seluruh direktori perintah.`,
        }),
      );
      return 'Perintah tidak ditemukan';
    }

    const baseMenuText = formatSpyMenu({
      botName: config.botName,
      senderName,
      prefix,
      commands: allCommands,
      onlyEnabled: true,
      onlyCloudApi: config.cloudApiOnlyMenu,
    });
    const enabledCount = allCommands.filter((c) => c.enabled).length;
    const menuText =
      rootState.menuMode === 'compact'
        ? spyCard({
            title: `${config.botName} • MENU RINGKAS`,
            badge: `${prefix}menu`,
            sections: [
              {
                lines: [
                  `• Pengguna: *${senderName}*`,
                  `• Prefix Aktif: \`${prefix}\``,
                  `• Total Aktif: *${formatNumber(enabledCount)} Perintah*`,
                ],
              },
              {
                heading: 'Daftar Kategori',
                lines: COMMAND_CATEGORIES.map((cat) => {
                  const cnt = allCommands.filter((c) => c.category === cat && c.enabled).length;
                  return `• \`${prefix}menu ${cat.toLowerCase()}\` (${cnt})`;
                }),
              },
            ],
            footer: `Ketik ${prefix}menu <kategori> untuk membuka perintah lengkap.`,
          })
        : baseMenuText;

    if (rootState.menuImageBase64) {
      const clean = rootState.menuImageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      await adapter.sendImageBuffer(senderPhone, Buffer.from(clean, 'base64'), 'image/png', menuText);
    } else {
      await adapter.sendText(senderPhone, menuText, ctx.messageId);
    }
    return `${config.botName} ${prefix}menu (${enabledCount} commands)`;
  }

  if (name === 'ping' || name === 'speed') {
    const elapsed = Math.max(1, Date.now() - ctx.startedAtMs);
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const reply = spyCard({
      title: 'DIAGNOSTIK LATENSI',
      badge: 'PONG',
      sections: [
        {
          lines: [
            `• Respon Bot: *${formatNumber(elapsed)} ms*`,
            `• Runtime Node: \`${process.version}\``,
            `• Memori RSS: *${formatNumber(memMb)} MB*`,
            `• Waktu Server: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}status untuk melihat metrik antrean & adapter.`,
    });
    await adapter.sendText(senderPhone, reply, ctx.messageId);
    return reply;
  }

  if (name === 'runtime') {
    const sec = Math.floor(process.uptime());
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const reply = spyCard({
      title: 'WAKTU AKTIF BOT',
      badge: 'ONLINE',
      sections: [
        {
          lines: [
            `• Durasi Nyala: *${h} jam ${m} menit ${s} detik*`,
            `• Diperiksa Pada: ${formatWibTime(new Date(), 'datetime')}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}ping untuk mengukur latensi respon saat ini.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'status' || name === 'info' || name === 'botstat') {
    const cmds = await store.listCommands();
    const cloudCount = cmds.filter((c) => c.cloudApiSupported).length;
    const baileysCount = cmds.filter((c) => !c.cloudApiSupported).length;
    const qStats = await ctx.queue.getStats();
    const reply = spyCard({
      title: `${config.botName} STATUS SISTEM`,
      badge: config.mode.toUpperCase(),
      sections: [
        {
          lines: [
            `• Adapter: *Meta Cloud API ${config.graphVersion}*`,
            `• Prefix Aktif: \`${prefix}\``,
            `• Penyimpanan: *${store.mode.toUpperCase()}*`,
            `• Antrean: *${qStats.mode.toUpperCase()}* (${formatNumber(qStats.completed)} selesai)`,
          ],
        },
        {
          heading: 'Katalog Perintah',
          lines: [
            `• Total Terdaftar: *${formatNumber(cmds.length)} Perintah*`,
            `• Cloud API Ready: *${formatNumber(cloudCount)}*`,
            `• Baileys-Only: *${formatNumber(baileysCount)}*`,
          ],
        },
      ],
      footer: `Diperiksa pukul ${formatWibTime()} • Ketik ${prefix}menu untuk mulai.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'owner') {
    const owners =
      ctx.env.BOT_OWNER_NUMBERS.map((o) =>
        `• ${o === ctx.env.BOT_KING_OWNER_NUMBER ? `${ctx.env.BOT_KING_OWNER_NAME} — ` : ''}${maskPhone(o)} (\`${o}\`)`,
      ) || [];
    const reply = spyCard({
      title: `OWNER ${config.botName}`,
      badge: 'RESMI',
      sections: [
        {
          heading: 'Kontak Pengelola',
          lines: owners.length > 0 ? owners : ['• `6281234567890`'],
        },
        {
          heading: 'Platform',
          lines: ['• WhatsApp Cloud API v21.0 + Baileys Studio'],
        },
      ],
      footer: `Kirim laporan cepat melalui ${prefix}report <pesan>.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'rules') {
    const reply = spyCard({
      title: `ATURAN PENGGUNAAN`,
      badge: config.botName,
      sections: [
        {
          lines: [
            '1. Dilarang melakukan spam perintah atau eksploitasi webhook.',
            '2. Gunakan fitur Anonymous Chat & Menfess dengan sopan.',
            '3. Fitur moderasi grup membutuhkan Baileys Multi-Device adapter.',
          ],
        },
      ],
      footer: `Pelanggaran dapat berujung pemblokiran akun permanen.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'donasi' || name === 'sewa') {
    const reply = spyCard({
      title: 'UPGRADE & SEWA BOT',
      badge: 'PREMIUM',
      sections: [
        {
          lines: [
            `• Paket PRO: *5.000 Points* / 30 hari (Multiplier 1.5x & Limit Unlimited)`,
            `• Paket ULTIMATE: *10.000 Points* / 30 hari (Multiplier 2.0x & AutoFarm)`,
          ],
        },
      ],
      footer: `Ketik ${prefix}upgrade untuk rincian paket atau ${prefix}owner untuk sewa grup.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'profile' || name === 'level' || name === 'rank') {
    const users = await store.listUsers();
    const rank = users.findIndex((u) => u.phone === user.phone) + 1;
    const nextLevelXp = Math.max(100, user.level * user.level * 100);
    const tierBadge = user.premium
      ? `${user.vipTier} 👑`
      : user.registered
        ? 'FREE'
        : 'TAMU';
    const expPctBar = progressBar(user.exp, nextLevelXp, 10);
    const energyBar = progressBar(user.energy, user.maxEnergy, 10);
    const limitLabel = user.premium ? '*Unlimited*' : `*${formatNumber(user.limitRemaining)} Limit*`;
    const aiCredits = Math.max(0, Math.floor(user.points / 100));

    const reply = spyCard({
      title: 'PROFIL',
      badge: tierBadge,
      sections: [
        {
          lines: [
            `• Nama: *${user.pushName}*`,
            `• Rank Global: *#${formatNumber(rank || 1)}* dari ${formatNumber(users.length)}`,
            `• Level: *${user.level}* (${formatNumber(user.exp)} / ${formatNumber(nextLevelXp)} EXP)`,
            `• EXP: \`${expPctBar}\``,
            `• Energy: \`${energyBar}\` (${formatNumber(user.energy)}/${formatNumber(user.maxEnergy)})`,
          ],
        },
        {
          heading: 'Dompet & Kuota',
          lines: [
            `• Wallet: Rp ${formatNumber(user.points)}`,
            `• Bank ATM: Rp ${formatNumber(user.bankBalance)}`,
            `• Limit Harian: ${limitLabel}`,
            `• Kredit AI: *${formatNumber(aiCredits)} Kredit*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}daily untuk bonus harian atau ${prefix}inventory untuk cek tas.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'register') {
    const newName = rawArgs.trim() || senderName;
    const updated = await store.updateUser(user.phone, {
      registered: true,
      pushName: newName,
      pointsDelta: user.registered ? 0 : 250,
    });
    const reply = spyCard({
      title: user.registered ? 'PROFIL DIPERBARUI' : 'REGISTRASI SELESAI',
      badge: updated?.pushName ?? newName,
      sections: [
        {
          lines: [
            `• Nama Terdaftar: *${updated?.pushName ?? newName}*`,
            `• Nomor Akun: \`${maskPhone(user.phone)}\``,
            user.registered ? '• Status: Perubahan nama disimpan.' : '• Bonus Pendaftaran: *+250 Points*',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}profile untuk melihat statistik akun lengkapmu.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'unreg') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'unreg',
      prefix,
      args,
      title: 'KONFIRMASI NONAKTIFKAN AKUN',
      impactSummary: [
        `Status terdaftar atas nama *${user.pushName}* akan dinonaktifkan.`,
        `Perintah yang mewajibkan registrasi tidak dapat dijalankan sebelum mendaftar ulang.`,
      ],
      riskLevel: 'MEDIUM',
    });
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    await store.updateUser(user.phone, { registered: false });
    const reply = spyCard({
      title: 'REGISTRASI DINONAKTIFKAN',
      badge: maskPhone(user.phone),
      sections: [
        {
          lines: [
            `• Akun: *${user.pushName}*`,
            '• Status Saat Ini: *Belum Terdaftar*',
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}register NamaBaru kapan saja untuk mengaktifkan ulang.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'changelog') {
    const cmds = await store.listCommands();
    const reply = spyCard({
      title: `CHANGELOG ${config.botName}`,
      badge: 'v2.2',
      sections: [
        {
          lines: [
            '• Dual-Adapter: Meta Cloud API v21.0 + Baileys Multi-Device',
            `• Katalog Aktif: *${formatNumber(cmds.length)} perintah* di 15 kategori`,
            '• Worker BullMQ: Downloader, Maker Studio, AutoFarm & Media',
            `• Kuota Bot: FREE maks ${ctx.env.FREE_MAX_BOTS_PER_USER}, VIP maks ${ctx.env.PREMIUM_MAX_BOTS_PER_USER}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}status untuk mengecek kesehatan worker saat ini.`,
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  if (name === 'setprefix') {
    if (!isOwner) {
      const msg = spyCard({
        title: 'AKSES TERBATAS',
        badge: `${prefix}setprefix`,
        sections: [{ lines: ['Hanya pemilik bot yang berhak mengganti simbol prefix global.'] }],
        footer: `Ketik ${prefix}owner untuk informasi pemilik bot.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const next = (args[0] || '').trim().slice(0, 2);
    if (!next) {
      const msg = spyUsageError({
        command: 'setprefix',
        prefix,
        reason: 'Simbol prefix baru (1–2 karakter) belum dimasukkan.',
        usage: `${prefix}setprefix <simbol>`,
        examples: [`${prefix}setprefix .`, `${prefix}setprefix /`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateConfig({ prefix: next });
    const msg = spyCard({
      title: 'OWNER • UPDATE PREFIX',
      badge: next,
      sections: [
        {
          lines: [
            `• Perubahan: \`${prefix}\` → \`${next}\``,
            `• Berlaku: *Langsung Aktif*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Mulai sekarang panggil perintah dengan awalan baru seperti ${next}menu.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setmenumode') {
    const modeArg = (args[0] || '').toLowerCase();
    const nextMode =
      modeArg === 'compact' || modeArg === 'category' ? modeArg : 'full';
    rootState.menuMode = nextMode;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'TAMPILAN MENU DIPERBARUI',
      badge: nextMode.toUpperCase(),
      sections: [
        {
          lines: [
            `• Mode Aktif: *${nextMode.toUpperCase()}*`,
            `• Pilihan Tersedia: \`full\`, \`compact\`, \`category\``,
          ],
        },
      ],
      footer: `Ketik ${prefix}menu untuk melihat tampilan terbaru.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setmenuimg') {
    if (!ctx.mediaBase64) {
      const msg = spyUsageError({
        command: 'setmenuimg',
        prefix,
        reason: 'Belum ada lampiran gambar untuk dijadikan header menu.',
        usage: `Kirim gambar dengan caption ${prefix}setmenuimg`,
        examples: [
          `${prefix}setmenuimg (kirim bersama foto)`,
          `${prefix}delmenuimg`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    rootState.menuImageBase64 = ctx.mediaBase64;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'HEADER MENU DIPASANG',
      badge: config.botName,
      sections: [
        {
          lines: [
            `Gambar banner *${prefix}menu* untuk ${config.botName} telah disimpan.`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}menu untuk menguji gambar banner atau ${prefix}delmenuimg untuk menghapus.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'delmenuimg') {
    rootState.menuImageBase64 = null;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'HEADER MENU DIHAPUS',
      badge: 'TEKS MURNI',
      sections: [
        {
          lines: [
            `Banner gambar pada *${prefix}menu* dihapus.`,
            'Menu kini kembali tampil sebagai teks box ringan.',
          ],
        },
      ],
      footer: `Ketik ${prefix}setmenuimg bersama foto jika ingin memasang kembali.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'autochatai') {
    const toggle = (args[0] || '').toLowerCase();
    const nextVal =
      toggle === 'on' || toggle === '1'
        ? true
        : toggle === 'off' || toggle === '0'
          ? false
          : !rootState.autochatai;
    rootState.autochatai = nextVal;
    await automation.persistState(ns);
    const msg = spyCard({
      title: 'AUTO CHAT AI',
      badge: nextVal ? 'AKTIF' : 'NONAKTIF',
      sections: [
        {
          lines: [
            `• Status Fitur: *${nextVal ? 'Aktif (Merespon Panggilan)' : 'Nonaktif'}*`,
            `• Kata Pemicu: *${config.botName}*`,
          ],
        },
      ],
      footer: `Atau tanya langsung kapan saja lewat ${prefix}ai <pertanyaan>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'memori') {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'clear' || sub === 'hapus') {
      delete rootState.aiMemories[senderPhone];
      await automation.persistState(ns);
      const msg = spyCard({
        title: 'MEMORI AI DIBERSIHKAN',
        badge: user.pushName,
        sections: [{ lines: ['Seluruh catatan percakapan AI pribadimu telah dikosongkan.'] }],
        footer: `Mulai topik baru melalui ${prefix}ai <pertanyaan>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const notes = rootState.aiMemories[senderPhone] ?? [];
    if (notes.length === 0) {
      const msg = spyEmptyList({
        title: 'MEMORI AI',
        description: `Belum ada catatan pertanyaan AI tersimpan untuk akun ${user.pushName}.`,
        nextCommand: `${prefix}ai cara menggunakan bot`,
        footer: `Ajukan pertanyaan dengan ${prefix}ai agar konteks percakapan terekam.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'MEMORI AI',
      badge: `${user.vipTier}`,
      sections: [
        {
          lines: [
            `• Pengguna: *${user.pushName}* (Level ${user.level})`,
            `• Guild: ${user.guildId ?? 'Belum bergabung'}`,
          ],
        },
        {
          heading: `Riwayat Terbaru (${notes.length})`,
          lines: notes.map((n, i) => `${i + 1}. ${n}`),
        },
      ],
      footer: `Ketik ${prefix}memori clear untuk menghapus seluruh riwayat.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ai') {
    const q = rawArgs.trim() || ctx.quotedText?.trim() || '';
    if (!q) {
      const msg = spyUsageError({
        command: 'ai',
        prefix,
        reason: 'Pertanyaan atau instruksi untuk asisten AI belum dituliskan.',
        usage: `${prefix}ai <pertanyaan_kamu>`,
        examples: [
          `${prefix}ai bagaimana cara confess anonim?`,
          `${prefix}ai buatkan ide nama guild keren`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    await automation.addMemoryNote(ns, senderPhone, q.slice(0, 140));
    let aiText = '';
    if (ctx.env.GEMINI_API_KEY) {
      try {
        const memoryContext = (rootState.aiMemories[senderPhone] ?? []).slice(-5).join(' | ');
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
                    {
                      text: `Kamu adalah asisten WhatsApp ${config.botName} Bot (prefix "${prefix}"). Jawab ringkas dalam Bahasa Indonesia yang ramah. Konteks user sebelumnya: ${memoryContext || 'baru'}. Pertanyaan: ${q}`,
                    },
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
          aiText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
        }
      } catch {
        // graceful offline command matcher below
      }
    }

    if (!aiText) {
      const cmds = await store.listCommands();
      const kw = q.toLowerCase();
      const matched = cmds
        .filter(
          (c) =>
            c.name.includes(kw) ||
            c.description.toLowerCase().includes(kw) ||
            kw.split(/\s+/).some((w) => w.length >= 3 && (c.name.includes(w) || c.description.toLowerCase().includes(w))),
        )
        .slice(0, 4);
      aiText =
        matched.length > 0
          ? `Untuk kebutuhan tersebut, coba perintah berikut:\n${matched.map((c) => `• *${prefix}${c.name}* — ${c.description}`).join('\n')}`
          : `Pertanyaan "${q}" dicatat ke memori AI! Jelajahi fitur lewat *${prefix}menu* atau aktifkan \`GEMINI_API_KEY\` untuk jawaban generatif penuh.`;
    }

    const msg = spyCard({
      title: `${config.botName} AI`,
      badge: user.vipTier,
      sections: [
        {
          lines: [aiText],
        },
      ],
      footer: `Ketik ${prefix}memori untuk melihat riwayat atau lanjutkan dengan ${prefix}ai.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'feedback' || name === 'report') {
    if (!rawArgs.trim()) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: `Isi ${name === 'feedback' ? 'masukan' : 'laporan bug/kendala'} belum ditulis.`,
        usage: `${prefix}${name} <pesan_kamu>`,
        examples: [
          `${prefix}${name} Fitur unduhan berjalan sangat cepat!`,
          `${prefix}${name} Tolong tambahkan kategori game baru.`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const reply = spyCard({
      title: name === 'feedback' ? 'MASUKAN DITERIMA' : 'LAPORAN DICATAT',
      badge: 'DASHBOARD LOG',
      sections: [
        {
          lines: [
            `• Pengirim: *${user.pushName}* (${maskPhone(user.phone)})`,
            `• Isi: "${rawArgs.trim()}"`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Tim pengelola akan meninjau catatan kamu di Dashboard Admin.',
    });
    await adapter.sendText(senderPhone, reply);
    return reply;
  }

  const fallback = spyCard({
    title: 'PERINTAH DITERIMA',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Perintah \`${prefix}${name}\` selesai diproses.`] }],
    footer: `Ketik ${prefix}menu untuk melihat daftar lengkap perintah.`,
  });
  await adapter.sendText(senderPhone, fallback);
  return fallback;
}

export async function handleUserEconomyCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleRpgAndEconomyCommand(ctx);
}
