import {
  checkTwoStepConfirmation,
  formatNumber,
  formatWibTime,
  maskPhone,
  spyCard,
  spyEmptyList,
  spyUsageError,
} from '../../core/formatter.js';
import { handleMaxInteractiveGame } from '../../services/interactive-games.js';
import { handleConfessCommand } from '../anonymous/confess-handler.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleGameCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, senderPhone, gameEngine, store, user, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;

  if (name === 'gamemode') {
    const msg = spyCard({
      title: 'PANDUAN GAME',
      badge: 'REDIS ENGINE',
      sections: [
        {
          lines: [
            `• Jawab langsung tanpa prefix \`${prefix}\` saat sesi game aktif.`,
            '• Pencocokan jawaban mendukung toleransi typo ringan.',
            `• Bantuan: \`${prefix}hint\` (petunjuk) atau \`${prefix}nyerah\` (akhiri sesi).`,
          ],
        },
      ],
      footer: `Ketik ${prefix}tebakkata atau ${prefix}family100 untuk mulai bermain.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'hint') {
    const session = await gameEngine.getSession(senderPhone);
    if (!session) {
      const msg = spyEmptyList({
        title: 'SESI GAME',
        description: 'Tidak ada sesi kuis aktif pada akun kamu saat ini.',
        nextCommand: `${prefix}tebakkata`,
        footer: `Mulai ronde baru dengan ${prefix}tebakkata atau ${prefix}family100.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'PETUNJUK GAME',
      badge: session.gameType.toUpperCase(),
      sections: [
        {
          lines: [
            `• Pola Jawaban: \`${session.clue}\``,
            `• Sisa Percobaan: *${session.attemptsLeft} kali*`,
          ],
        },
      ],
      footer: `Kirim tebakan langsung tanpa tanda ${prefix}.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'nyerah') {
    const session = await gameEngine.getSession(senderPhone);
    if (!session) {
      const msg = spyEmptyList({
        title: 'SESI GAME',
        description: 'Kamu tidak sedang mengikuti sesi kuis apa pun saat ini.',
        nextCommand: `${prefix}tebakkata`,
        footer: `Ketik ${prefix}tebakkata untuk memulai permainan baru.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await gameEngine.clearSession(senderPhone);
    const ans =
      session.gameType === 'family100'
        ? session.answersPool.join(', ')
        : session.answer;
    const msg = spyCard({
      title: 'SESI DIAKHIRI',
      badge: session.gameType.toUpperCase(),
      sections: [
        {
          lines: [
            'Sesi dihentikan atas permintaan pemain.',
            `• Kunci Jawaban: *${ans}*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}${session.gameType} untuk membuka soal baru.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'coinflip') {
    const pick = (args[0] || 'head').toLowerCase();
    const flip = Math.random() < 0.5 ? 'head' : 'tail';
    const won = pick === flip;
    if (won) {
      await store.updateUser(user.phone, { pointsDelta: 80, expDelta: 20 });
    }
    const msg = spyCard({
      title: 'LEMMPAR KOIN',
      badge: won ? 'MENANG' : 'COBA LAGI',
      sections: [
        {
          lines: [
            `• Pilihanmu: *${pick.toUpperCase()}*`,
            `• Hasil Koin: *${flip.toUpperCase()}*`,
            `• Hadiah: ${won ? '*+80 Points* & *+20 EXP*' : '0 Points'}`,
          ],
        },
      ],
      footer: `Contoh cepat: ${prefix}coinflip head atau ${prefix}coinflip tail.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const interactiveOut = await handleMaxInteractiveGame(ctx);
  if (interactiveOut !== null) {
    return interactiveOut;
  }

  const session = await gameEngine.startGame(senderPhone, name, rawArgs.trim());
  const msg = spyCard({
    title: `GAME ${session.gameType.toUpperCase()}`,
    badge: `+${formatNumber(session.rewardPoints)} PTS`,
    sections: [
      {
        lines: [
          session.question,
          session.gameType === 'family100'
            ? `• Jumlah Jawaban: *${session.answersPool.length} jawaban*`
            : null,
          `• Hadiah: *+${formatNumber(session.rewardPoints)} Points* | *+${formatNumber(session.rewardExp)} EXP*`,
          `• Kesempatan: *${session.attemptsLeft} kali* • Batas 75 detik`,
        ],
      },
    ],
    footer: `Balas langsung tanpa tanda ${prefix} • Ketik ${prefix}hint untuk bantuan.`,
  });
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleAnonymousCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, senderPhone, anonService, store, user, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const ns = ctx.botId ?? 'main';

  if (name === 'anonymous') {
    const active = await anonService.getActiveSession(senderPhone);
    const msg = spyCard({
      title: 'ANONYMOUS CHAT',
      badge: active ? active.status : 'IDLE',
      sections: [
        {
          lines: [
            `• Status Sesi: *${active ? active.status : 'Belum Terhubung'}*`,
            `• Cari Partner: \`${prefix}start\``,
            `• Lewati Partner: \`${prefix}next\``,
            `• Hentikan / Blokir: \`${prefix}stop\``,
            `• Tukar Profil: \`${prefix}sendprofile\``,
            `• Atur Gender: \`${prefix}setgender <male|female|any>\``,
          ],
        },
      ],
      footer: `Ketik ${prefix}start untuk langsung mencari teman ngobrol acak.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'start') {
    const match = await anonService.startMatch(senderPhone);
    if (match.status === 'CHATTING' && match.partnerPhone) {
      await adapter.sendText(
        senderPhone,
        spyCard({
          title: 'PARTNER DITEMUKAN',
          badge: 'ANONIM',
          sections: [
            {
              lines: [
                'Koneksi obrolan acak sudah aktif!',
                'Kirim pesan biasa tanpa prefix untuk mulai berbincang.',
              ],
            },
          ],
          footer: `Ketik ${prefix}next untuk ganti partner atau ${prefix}stop untuk selesai.`,
        }),
      );
      await adapter.sendText(
        match.partnerPhone,
        spyCard({
          title: 'PARTNER DITEMUKAN',
          badge: 'ANONIM',
          sections: [
            {
              lines: [
                'Kamu terhubung secara anonim dengan pengguna lain.',
                'Ketik sapaan pertamamu langsung di chat ini!',
              ],
            },
          ],
          footer: `Ketik ${prefix}stop kapan saja jika ingin mengakhiri obrolan.`,
        }),
      );
      return `Dipasangkan dengan ${match.partnerPhone}`;
    }
    const msg = spyCard({
      title: 'ANTREAN ANONYMOUS',
      badge: 'MENUNGGU',
      sections: [
        {
          lines: [
            'Kamu masuk antrean pencocokan partner anonim.',
            `• Waktu Masuk: ${formatWibTime()}`,
          ],
        },
      ],
      footer: `Partner berikutnya yang mengetik ${prefix}start akan otomatis tersambung.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'stop') {
    const stopped = await anonService.stopMatch(senderPhone);
    if (!stopped.ended) {
      await store.updateUser(user.phone, { confessBlocked: true });
      const msg = spyCard({
        title: 'ANONIM & MENFESS DIBLOKIR',
        badge: 'NONAKTIF',
        sections: [
          {
            lines: [
              'Penerimaan Anonymous Chat & Menfess / Confess dihentikan untuk nomor kamu.',
              `• Diubah Pada: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}confess unblock kapan saja untuk membuka kembali.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (stopped.partnerPhone) {
      await adapter.sendText(
        stopped.partnerPhone,
        spyCard({
          title: 'SESI ANONIM BERAKHIR',
          sections: [{ lines: ['Partner memilih mengakhiri obrolan ini.'] }],
          footer: `Ketik ${prefix}start untuk mencari partner baru.`,
        }),
      );
    }
    const msg = spyCard({
      title: 'SESI ANONIM DIHENTIKAN',
      badge: 'SELESAI',
      sections: [{ lines: ['Obrolan anonim telah ditutup dengan aman.'] }],
      footer: `Ketik ${prefix}start jika ingin mencari partner baru lagi.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'next') {
    const stopped = await anonService.stopMatch(senderPhone);
    if (stopped.partnerPhone) {
      await adapter.sendText(
        stopped.partnerPhone,
        spyCard({
          title: 'PARTNER BERPINDAH',
          sections: [{ lines: ['Partner sebelumnya berpindah ke ruang obrolan lain.'] }],
          footer: `Ketik ${prefix}start untuk mencari partner baru.`,
        }),
      );
    }
    const nextMatch = await anonService.startMatch(senderPhone);
    const msg =
      nextMatch.status === 'CHATTING'
        ? spyCard({
            title: 'PARTNER BARU TERHUBUNG',
            badge: 'ANONIM',
            sections: [{ lines: ['Sapa partner barumu langsung di chat ini!'] }],
            footer: `Ketik ${prefix}next untuk lewati atau ${prefix}stop untuk berhenti.`,
          })
        : spyCard({
            title: 'MENCARI PARTNER BARU',
            badge: 'ANTREAN',
            sections: [{ lines: ['Kamu ditempatkan di antrean pencarian partner baru.'] }],
            footer: `Menunggu pemain lain menjalankan ${prefix}start.`,
          });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setgender') {
    const g = (args[0] || '').toLowerCase();
    if (g !== 'male' && g !== 'female' && g !== 'any') {
      const msg = spyUsageError({
        command: 'setgender',
        prefix,
        reason: 'Preferensi gender harus berupa salah satu dari male, female, atau any.',
        usage: `${prefix}setgender <male|female|any>`,
        examples: [`${prefix}setgender female`, `${prefix}setgender any`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateUser(user.phone, { gender: g });
    const msg = spyCard({
      title: 'PREFERENSI GENDER DISIMPAN',
      badge: g.toUpperCase(),
      sections: [{ lines: [`• Filter Partner: *${g}*`] }],
      footer: `Ketik ${prefix}start untuk mulai mencari partner.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'sendprofile' || name === 'setuju') {
    const res = await anonService.agreeProfileShare(senderPhone);
    if (!res.partnerPhone) {
      const msg = spyEmptyList({
        title: 'TUKAR PROFIL ANONIM',
        description: 'Kamu harus sedang tersambung dalam sesi CHATTING aktif terlebih dahulu.',
        nextCommand: `${prefix}start`,
        footer: `Ketik ${prefix}start untuk memulai sesi obrolan.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (res.agreedBoth) {
      const partner = await store.getUserByPhone(res.partnerPhone);
      await adapter.sendText(
        senderPhone,
        spyCard({
          title: 'PROFIL SALING DIBUKA',
          badge: 'TERKONFIRMASI',
          sections: [
            {
              lines: [
                `• Nama Partner: *${partner?.pushName ?? res.partnerPhone}*`,
                `• Nomor WA: \`${res.partnerPhone}\``,
              ],
            },
          ],
          footer: 'Lanjutkan komunikasi secara langsung atau tutup sesi kapan saja.',
        }),
      );
      await adapter.sendText(
        res.partnerPhone,
        spyCard({
          title: 'PROFIL SALING DIBUKA',
          badge: 'TERKONFIRMASI',
          sections: [
            {
              lines: [
                `• Nama Partner: *${user.pushName}*`,
                `• Nomor WA: \`${user.phone}\``,
              ],
            },
          ],
          footer: 'Kedua pihak telah menyetujui pertukaran identitas.',
        }),
      );
      return 'Profil saling dibagikan';
    }
    await adapter.sendText(
      res.partnerPhone,
      spyCard({
        title: 'PERMINTAAN TUKAR PROFIL',
        sections: [{ lines: ['Partner anonim mengajak saling membuka profil WhatsApp.'] }],
        footer: `Ketik ${prefix}setuju jika kamu menyetujui permintaan ini.`,
      }),
    );
    const msg = spyCard({
      title: 'PERMINTAAN DIKIRIM',
      sections: [
        {
          lines: [
            'Permintaan tukar profil telah diteruskan ke partnermu.',
            `• Status: Menunggu konfirmasi \`${prefix}setuju\``,
          ],
        },
      ],
      footer: 'Profil tidak akan terbuka sebelum partner ikut menyetujui.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'reportpartner') {
    const stopped = await anonService.stopMatch(senderPhone);
    const reason = rawArgs.trim() || 'Perilaku tidak pantas';
    const msg = spyCard({
      title: 'LAPORAN ANONIM DICATAT',
      badge: 'MODERASI',
      sections: [
        {
          lines: [
            `• Target Sesi: ${stopped.partnerPhone ? maskPhone(stopped.partnerPhone) : 'Sesi Terakhir'}`,
            `• Alasan: "${reason}"`,
            '• Tindakan: Sesi langsung dihentikan & laporan masuk Audit Log.',
          ],
        },
      ],
      footer: `Ketik ${prefix}start kapan saja jika ingin mencari partner baru.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetanonymous') {
    const gate = checkTwoStepConfirmation({
      scopeKey: `${ns}:${senderPhone}`,
      command: 'resetanonymous',
      prefix,
      args,
      title: 'KONFIRMASI RESET SESI ANONIM',
      impactSummary: [
        'Seluruh antrean tunggu dan sesi Anonymous Chat aktif akan diputus paksa secara global.',
      ],
      riskLevel: 'HIGH',
    });
    if (!gate.confirmed) {
      await adapter.sendText(senderPhone, gate.promptCard!);
      return gate.promptCard!;
    }
    const cleared = await anonService.resetAll();
    const msg = spyCard({
      title: 'OWNER • RESET ANONYMOUS',
      badge: `${formatNumber(cleared)} SESI`,
      sections: [
        {
          lines: [
            `• Sesi & Antrean Direset: *${formatNumber(cleared)}*`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Antrean matchmaker anonim kini kembali bersih.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'menfess' || name === 'confess' || name === 'balas' || name === 'confessmedia') {
    return handleConfessCommand(ctx);
  }

  const fallback = spyCard({
    title: 'ANONYMOUS SUITE',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Perintah anonim \`${prefix}${name}\` siap digunakan.`] }],
    footer: `Ketik ${prefix}anonymous untuk melihat daftar lengkap perintah anonim.`,
  });
  await adapter.sendText(senderPhone, fallback);
  return fallback;
}
