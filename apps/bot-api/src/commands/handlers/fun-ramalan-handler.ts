import {
  formatNumber,
  formatWibTime,
  spyCard,
  spyUsageError,
} from '../../core/formatter.js';
import { COMMAND_COUNT } from '../../core/registry.js';
import { KHODAM_LIST, ZODIAC_DATA } from '../../data/knowledge-base.js';
import { toAlayText, transformVowel, type TargetVowel } from '../../utils/text-transforms.js';
import { calculateWeton } from '../../utils/weton.js';
import type { CommandExecutionContext } from '../context.js';

function deterministicHash(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash;
}

const VOWEL_COMMANDS: Record<string, TargetVowel> = {
  halah: 'a',
  heleh: 'e',
  hilih: 'i',
  holoh: 'o',
  huluh: 'u',
};

const TRUTHS = [
  'Kapan terakhir kali kamu push langsung ke branch main tanpa review?',
  'Apa proyek coding yang paling membuatmu bangga tahun ini?',
  'Hal paling lucu yang pernah terjadi saat demo aplikasi?',
];

function buildDares(prefix: string): string[] {
  return [
    `Kirim stiker ${prefix}brat bertuliskan "deploy hari jumat" sekarang!`,
    `Ubah pesan selanjutnya menggunakan ${prefix}hilih ke temanmu!`,
    `Bagikan 100 points ke pemain acak dengan ${prefix}transfer!`,
  ];
}

const SHIO_NAMES = [
  'Tikus',
  'Kerbau',
  'Harimau',
  'Kelinci',
  'Naga',
  'Ular',
  'Kuda',
  'Kambing',
  'Monyet',
  'Ayam',
  'Anjing',
  'Babi',
];

export async function handleFunCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, args, adapter, senderPhone, senderName, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const text = rawArgs.trim();

  if (name in VOWEL_COMMANDS) {
    const sample = text || 'Selamat datang di SPY WA Bot!';
    const out = transformVowel(sample, VOWEL_COMMANDS[name]!);
    await adapter.sendText(senderPhone, out);
    return out;
  }

  if (name === 'alay') {
    const out = toAlayText(text || 'Halo teman teman SPY Bot');
    await adapter.sendText(senderPhone, out);
    return out;
  }

  if (name === 'cekkhodam') {
    const subject = text || senderName;
    const khodam = KHODAM_LIST[deterministicHash(subject.toLowerCase()) % KHODAM_LIST.length]!;
    const msg = spyCard({
      title: 'CEK KHODAM',
      badge: subject.slice(0, 16),
      sections: [
        {
          lines: [
            `• Subjek: *${subject}*`,
            `• Pendamping: *${khodam}*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}cekkhodam <nama> untuk mengecek temanmu.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'apakah') {
    const answers = [
      'Ya, tentu saja!',
      'Belum saatnya, coba lagi nanti.',
      'Kemungkinan besar iya!',
      'Sepertinya mengarah ke sana.',
      'Masih bimbang, periksa ulang datamu.',
    ];
    const pick = answers[Math.floor(Math.random() * answers.length)]!;
    const msg = spyCard({
      title: 'KERANG AJAIB',
      badge: 'APAKAH',
      sections: [
        {
          lines: [
            `• Pertanyaan: "${text || 'Apakah itu benar?'}"`,
            `• Jawaban: *${pick}*`,
          ],
        },
      ],
      footer: `Tanyakan hal lain melalui ${prefix}apakah <pertanyaan>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kapankah') {
    const times = [
      'Besok pagi',
      'Minggu depan',
      'Setelah rilis berikutnya',
      '3 hari lagi',
      'Akhir bulan ini',
    ];
    const msg = spyCard({
      title: 'PREDIKSI WAKTU',
      badge: 'KAPANKAH',
      sections: [
        {
          lines: [
            `• Pertanyaan: "${text || 'Kapan itu terjadi?'}"`,
            `• Perkiraan: *${times[Math.floor(Math.random() * times.length)]!}*`,
          ],
        },
      ],
      footer: `Coba juga ${prefix}siapakah atau ${prefix}apakah untuk hiburan cepat.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'siapakah') {
    const msg = spyCard({
      title: 'PILIHAN ACAK',
      badge: 'SIAPAKAH',
      sections: [
        {
          lines: [
            `• Pertanyaan: *${text || 'Siapa yang paling keren'}*`,
            `• Terpilih: *${senderName}*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}siapakah <kriteria> untuk melempar tebakan baru.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'rate') {
    const target = text || senderName;
    const score = (deterministicHash(target.toLowerCase()) % 41) + 60;
    const msg = spyCard({
      title: 'PENILAIAN SKOR',
      badge: `${score}%`,
      sections: [
        {
          lines: [
            `• Objek: *${target}*`,
            `• Nilai: *${score}%*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}rate <kata_atau_nama> untuk menilai hal lain.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'jadian') {
    const [a = senderName, b = 'Partner'] = text.split('|');
    const score = (deterministicHash(`${a.trim()}:${b.trim()}`.toLowerCase()) % 51) + 50;
    const msg = spyCard({
      title: 'SKOR KECOCOKAN',
      badge: `${score}%`,
      sections: [
        {
          lines: [
            `• Pasangan: *${a.trim()}* & *${b.trim()}*`,
            `• Kecocokan: *${score}%*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}jadian Nama1|Nama2 untuk membandingkan pasangan lain.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'randomnumber') {
    const min = Number.parseInt(args[0] || '1', 10) || 1;
    const max = Number.parseInt(args[1] || '100', 10) || 100;
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const val = lo + Math.floor(Math.random() * (hi - lo + 1));
    const msg = spyCard({
      title: 'ANGKA ACAK',
      badge: `${formatNumber(lo)}–${formatNumber(hi)}`,
      sections: [
        {
          lines: [
            `• Hasil Undian: *${formatNumber(val)}*`,
            `• Rentang: ${formatNumber(lo)} s.d. ${formatNumber(hi)}`,
          ],
        },
      ],
      footer: `Contoh kustom: ${prefix}randomnumber 1 1000`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'truth') {
    const msg = spyCard({
      title: 'TRUTH OR DARE',
      badge: 'TRUTH',
      sections: [{ lines: [TRUTHS[Math.floor(Math.random() * TRUTHS.length)]!] }],
      footer: `Berani tantangan? Ketik ${prefix}dare.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'dare') {
    const dares = buildDares(prefix);
    const msg = spyCard({
      title: 'TRUTH OR DARE',
      badge: 'DARE',
      sections: [{ lines: [dares[Math.floor(Math.random() * dares.length)]!] }],
      footer: `Pilih jujur saja? Ketik ${prefix}truth.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'pantun') {
    const msg = spyCard({
      title: 'PANTUN HARIAN',
      badge: config.botName,
      sections: [
        {
          lines: [
            'Jalan-jalan ke kota Tua,',
            'Jangan lupa membeli jamu.',
            'Bot WhatsApp siap menyapa,',
            `Melayani ${formatNumber(COMMAND_COUNT)} perintah untukmu!`,
          ],
        },
      ],
      footer: `Ketik ${prefix}puisi <tema> untuk karya sastra singkat lainnya.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'puisi') {
    const tema = text || 'Senja & Kode';
    const msg = spyCard({
      title: 'PUISI SINGKAT',
      badge: tema.slice(0, 16),
      sections: [
        {
          lines: [
            'Di balik baris kode yang sunyi,',
            'Webhook menanti sinyal dari pagi,',
            'Setiap log tercatat rapi,',
            'Menemani langkah penuh arti.',
          ],
        },
      ],
      footer: `Buat tema berbeda dengan ${prefix}puisi <judul>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'katabijak' || name === 'faktaunik' || name === 'meme' || name === 'ppcp') {
    const titleMap: Record<string, string> = {
      katabijak: 'KATA BIJAK',
      faktaunik: 'FAKTA UNIK',
      meme: 'MEME DEVELOPER',
      ppcp: 'TEMA PP COUPLE',
    };
    const bodyMap: Record<string, string> = {
      katabijak: '"Kode yang bersih selalu lebih mudah dirawat daripada kode yang terburu-buru."',
      faktaunik: 'Gurita memiliki tiga jantung dan darah berwarna biru berbasis tembaga.',
      meme: 'Developer: "Di laptopku jalan kok." -> Docker Compose: "Sama-sama!"',
      ppcp: `Emerald Minimalist — buat avatar pasangan langsung lewat ${prefix}avatar <nama>.`,
    };
    const msg = spyCard({
      title: titleMap[name]!,
      badge: 'HIBURAN',
      sections: [{ lines: [bodyMap[name]!] }],
      footer: `Ketik ${prefix}menu fun untuk hiburan acak lainnya.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'randomtag') {
    const groupId = ctx.replyJid;
    const groupState = groupId?.endsWith('@g.us')
      ? await ctx.automation?.getGroupState(ctx.botId ?? 'main', groupId)
      : null;
    const activePhones = Object.entries(groupState?.memberLastActive ?? {})
      .filter(([, lastSeen]) => Date.now() - lastSeen < 7 * 24 * 60 * 60 * 1000)
      .map(([phone]) => phone);
    if (activePhones.length === 0) {
      const msg = spyCard({
        title: 'BELUM ADA ANGGOTA AKTIF',
        sections: [{ lines: ['Belum ada aktivitas anggota yang tercatat di grup ini.'] }],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const selectedPhone = activePhones[Math.floor(Math.random() * activePhones.length)]!;
    const msg = spyCard({
      title: 'TAG ACAK',
      badge: 'TERPILIH',
      sections: [{ lines: [`• Pilihan jatuh kepada: *@${selectedPhone}*`] }],
      footer: `Jalankan ${prefix}randomtag di grup untuk mengacak anggota grup.`,
    });
    if (ctx.baileysSocket && groupId) {
      await ctx.baileysSocket.sendMessage(groupId, {
        text: msg,
        mentions: [`${selectedPhone}@s.whatsapp.net`],
      });
    } else {
      await adapter.sendText(senderPhone, msg);
    }
    return msg;
  }

  const fallback = spyCard({
    title: 'HIBURAN CEPAT',
    badge: `${prefix}${name}`,
    sections: [{ lines: [`Fitur hiburan *${prefix}${name}* siap dimainkan.`] }],
    footer: `Ketik ${prefix}menu fun untuk melihat daftar lengkap perintah hiburan.`,
  });
  await adapter.sendText(senderPhone, fallback);
  return fallback;
}

export async function handleRamalanCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const text = rawArgs.trim();

  if (name === 'weton' || name === 'primbon') {
    if (!text) {
      const errMsg = spyUsageError({
        command: name,
        prefix,
        reason: 'Tanggal lahir belum dimasukkan atau formatnya tidak dikenali sistem.',
        usage: `${prefix}${name} <YYYY-MM-DD>`,
        examples: [
          `${prefix}${name} 2006-09-24`,
          `${prefix}${name} 1999-08-17`,
        ],
      });
      await adapter.sendText(senderPhone, errMsg);
      return errMsg;
    }
    try {
      const res = calculateWeton(text);
      const msg = spyCard({
        title: 'KALKULATOR WETON JAWA',
        badge: res.weton,
        sections: [
          {
            lines: [
              `• Tanggal: *${res.dateIso}*`,
              `• Hari & Pasaran: *${res.weton}*`,
              `• Total Neptu: *${res.neptu}* (${res.dina} ${res.dinaNeptu} + ${res.pasaran} ${res.pasaranNeptu})`,
            ],
          },
          {
            heading: 'Pembacaan Watak',
            lines: [res.watak],
          },
        ],
        footer: `Cek tanggal lahir lain lewat ${prefix}${name} 1945-08-17.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Format tanggal lahir tidak valid.';
      const msg = spyUsageError({
        command: name,
        prefix,
        reason,
        usage: `${prefix}${name} <YYYY-MM-DD>`,
        examples: [
          `${prefix}${name} 2006-09-24`,
          `${prefix}${name} 1945-08-17`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'zodiak') {
    const key = text.toLowerCase();
    const desc = ZODIAC_DATA[key];
    if (!desc) {
      const msg = spyUsageError({
        command: 'zodiak',
        prefix,
        reason: `Zodiak tidak dikenali. Pilihan valid: ${Object.keys(ZODIAC_DATA).join(', ')}.`,
        usage: `${prefix}zodiak <nama_zodiak>`,
        examples: [`${prefix}zodiak leo`, `${prefix}zodiak scorpio`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: `RAMALAN ZODIAK`,
      badge: key.toUpperCase(),
      sections: [
        {
          lines: [desc.replaceAll('{prefix}', prefix).replaceAll('!atm', `${prefix}atm`)],
        },
      ],
      footer: `Ketik ${prefix}shio <tahun> untuk membaca peruntungan shio.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'shio') {
    const year = Number.parseInt(text, 10);
    if (Number.isFinite(year) && year > 1900) {
      const idx = (((year - 1900) % 12) + 12) % 12;
      const msg = spyCard({
        title: 'PERHITUNGAN SHIO',
        badge: SHIO_NAMES[idx],
        sections: [
          {
            lines: [
              `• Tahun Lahir: *${year}*`,
              `• Shio: *${SHIO_NAMES[idx]}*`,
            ],
          },
        ],
        footer: `Ketik ${prefix}weton YYYY-MM-DD untuk melihat neptu kalender Jawa.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyUsageError({
      command: 'shio',
      prefix,
      reason: 'Tahun lahir (4 digit setelah 1900) belum valid.',
      usage: `${prefix}shio <tahun_lahir>`,
      examples: [`${prefix}shio 2000`, `${prefix}shio 1998`],
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'artinama') {
    const subject = text || senderName;
    const meanings = [
      'pembawa ketenangan dan kecerdasan',
      'pemimpin visioner penuh empati',
      'pribadi tekun pembuka rezeki',
      'sosok kreatif yang menginspirasi sekitar',
    ];
    const picked = meanings[deterministicHash(subject.toLowerCase()) % meanings.length]!;
    const msg = spyCard({
      title: 'ARTI NAMA',
      badge: subject.slice(0, 16),
      sections: [
        {
          lines: [
            `• Nama: *${subject}*`,
            `• Makna: Melambangkan *${picked}*.`,
          ],
        },
      ],
      footer: `Coba nama lain lewat ${prefix}artinama <nama>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kecocokannama' || name === 'ramalanjodoh' || name === 'cekjodoh') {
    const [p1 = senderName, p2 = 'Pasangan'] = text.split('|');
    const pct = (deterministicHash(`${p1.trim()}+${p2.trim()}`.toLowerCase()) % 45) + 55;
    const msg = spyCard({
      title: 'ANALISIS KECOCOKAN',
      badge: `${pct}%`,
      sections: [
        {
          lines: [
            `• Pasangan: *${p1.trim()}* & *${p2.trim()}*`,
            `• Skor Harmoni: *${pct}%*`,
          ],
        },
      ],
      footer: `Format cepat: ${prefix}${name} Nama1|Nama2`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'nohoki') {
    const subject = text || senderName;
    const hoki = (deterministicHash(subject.toLowerCase()) % 89) + 10;
    const msg = spyCard({
      title: 'ANGKA HOKI',
      badge: `${hoki}`,
      sections: [
        {
          lines: [
            `• Nama: *${subject}*`,
            `• Angka Utama: *${hoki}*`,
            `• Angka Pelengkap: *${(hoki % 9) + 1}*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}nohoki <nama> untuk melihat variasi lainnya.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'tafsirmimpi') {
    const key = text || 'air jernih';
    const msg = spyCard({
      title: 'TAFSIR MIMPI',
      badge: key.slice(0, 16),
      sections: [
        {
          lines: [
            `• Kata Kunci: *${key}*`,
            '• Isyarat: Pertanda hadirnya peluang baru atau penyelesaian urusan tertunda.',
          ],
        },
      ],
      footer: `Cari arti mimpi lain lewat ${prefix}tafsirmimpi <kata_kunci>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'harijadian') {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      const msg = spyUsageError({
        command: 'harijadian',
        prefix,
        reason: 'Tanggal hari jadian belum diisi dengan format YYYY-MM-DD.',
        usage: `${prefix}harijadian <YYYY-MM-DD>`,
        examples: [`${prefix}harijadian 2024-05-10`, `${prefix}harijadian 2022-02-14`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const diffDays = Math.max(0, Math.floor((Date.now() - Date.parse(text)) / 86_400_000));
    const msg = spyCard({
      title: 'HITUNG HARI JADIAN',
      badge: `${formatNumber(diffDays)} HARI`,
      sections: [
        {
          lines: [
            `• Mulai Tanggal: *${text}*`,
            `• Lama Berjalan: *${formatNumber(diffDays)} hari* (${formatNumber(Math.floor(diffDays / 30))} bulan)`,
            `• Dihitung Pada: ${formatWibTime(new Date(), 'datetime')}`,
          ],
        },
      ],
      footer: `Simpan momen spesialmu atau cek kecocokan lewat ${prefix}cekjodoh.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const msg = spyCard({
    title: 'RAMALAN HARIAN',
    badge: (text || senderName).slice(0, 16),
    sections: [
      {
        lines: [
          `• Untuk: *${text || senderName}*`,
          '• Pesan Hari Ini: Fokus pada langkah kecil yang konsisten akan membawa hasil besar.',
        ],
      },
    ],
    footer: `Ketik ${prefix}weton <YYYY-MM-DD> untuk perhitungan neptu kalender Jawa.`,
  });
  await adapter.sendText(senderPhone, msg);
  return msg;
}
