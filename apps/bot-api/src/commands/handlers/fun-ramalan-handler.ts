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

const DARES = [
  'Kirim stiker !brat bertuliskan "deploy hari jumat" sekarang!',
  'Ubah pesan selanjutnya menggunakan !hilih ke temanmu!',
  'Bagikan 100 points ke pemain acak dengan !transfer!',
];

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
    const msg = `🔮 Khodam untuk *${subject}*: *${khodam}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'apakah') {
    const answers = ['Ya, tentu saja!', 'Tidak, coba lagi nanti.', 'Sangat mungkin!', 'Sepertinya iya.', 'Ragu-ragu, cek log dulu.'];
    const pick = answers[Math.floor(Math.random() * answers.length)]!;
    const msg = `🐚 *Apakah ${text || 'itu benar'}?*\nJawaban: *${pick}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kapankah') {
    const times = ['Besok pagi', 'Minggu depan', 'Setelah deploy sukses', '3 hari lagi', 'Bulan depan'];
    const msg = `⏳ *Kapankah ${text || 'itu terjadi'}?*\nPrediksi: *${times[Math.floor(Math.random() * times.length)]!}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'siapakah') {
    const msg = `🎯 *Siapakah ${text || 'yang paling keren'}?*\nJawabannya sudah pasti *${senderName}*!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'rate') {
    const target = text || senderName;
    const score = (deterministicHash(target.toLowerCase()) % 41) + 60;
    const msg = `📊 Rating untuk *${target}*: *${score}%* ✨`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'jadian') {
    const [a = senderName, b = 'Partner'] = text.split('|');
    const score = (deterministicHash(`${a.trim()}:${b.trim()}`.toLowerCase()) % 51) + 50;
    const msg = `💘 Kecocokan *${a.trim()}* ❤️ *${b.trim()}*: *${score}%*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'randomnumber') {
    const min = Number.parseInt(args[0] || '1', 10) || 1;
    const max = Number.parseInt(args[1] || '100', 10) || 100;
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const val = lo + Math.floor(Math.random() * (hi - lo + 1));
    const msg = `🎲 Angka acak (${lo}–${hi}): *${val}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'truth') {
    const msg = `🗣️ *TRUTH:* ${TRUTHS[Math.floor(Math.random() * TRUTHS.length)]!}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'dare') {
    const msg = `🔥 *DARE:* ${DARES[Math.floor(Math.random() * DARES.length)]!}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'pantun') {
    const msg = [
      'Jalan-jalan ke kota Tua,',
      'Jangan lupa membeli jamu.',
      'Bot WhatsApp resmi Meta v21 tiba,',
      `Siap melayani ${COMMAND_COUNT} perintah untukmu!`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'puisi') {
    const tema = text || 'Senja & Kode';
    const msg = `📝 *Puisi: ${tema}*\nDi balik baris kode yang sunyi,\nWebhook menanti sinyal dari pagi,\nSetiap log tercatat rapi,\nMenemani langkah penuh arti.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'katabijak' || name === 'faktaunik' || name === 'meme' || name === 'ppcp') {
    const map: Record<string, string> = {
      katabijak: '💡 "Kode yang bersih selalu lebih mudah dirawat daripada kode yang terburu-buru."',
      faktaunik: '🧠 Fakta Unik: Gurita memiliki tiga jantung dan darah berwarna biru berbasis tembaga!',
      meme: '😂 Developer: "Di laptopku jalan kok." -> Docker Compose: "Sama-sama!"',
      ppcp: `🖼️ Tema PP Couple: Emerald Minimalist • Gunakan *${config.prefix}avatar* untuk membuat monogram pasangan!`,
    };
    const msg = map[name]!;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'randomtag') {
    const msg = `🎯 Pilihan acak jatuh kepada *@${senderPhone}*!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  return 'FUN selesai';
}

export async function handleRamalanCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, config } = ctx;
  const name = command.name;
  const text = rawArgs.trim();

  if (name === 'weton' || name === 'primbon') {
    const dateInput = text || new Date().toISOString().slice(0, 10);
    try {
      const res = calculateWeton(dateInput);
      const msg = [
        `╭───「 KALKULATOR WETON JAWA 」`,
        `│ • Tanggal: ${res.dateIso}`,
        `│ • Weton: ${res.weton}`,
        `│ • Neptu: ${res.neptu} (${res.dina} ${res.dinaNeptu} + ${res.pasaran} ${res.pasaranNeptu})`,
        `╰────────────────────`,
        `Watak: ${res.watak}`,
      ].join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    } catch (err) {
      const msg = `⚠️ ${err instanceof Error ? err.message : 'Format tanggal tidak valid.'}\nContoh: *${config.prefix}weton 1945-08-17*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'zodiak') {
    const key = text.toLowerCase();
    const desc = ZODIAC_DATA[key];
    if (!desc) {
      const msg = `♈ Zodiak tersedia: ${Object.keys(ZODIAC_DATA).join(', ')}.\nContoh: *${config.prefix}zodiak leo*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `✨ *Zodiak ${key.toUpperCase()}*\n${desc}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'shio') {
    const year = Number.parseInt(text, 10);
    if (Number.isFinite(year) && year > 1900) {
      const idx = (((year - 1900) % 12) + 12) % 12;
      const msg = `🐉 Tahun lahir *${year}* termasuk Shio *${SHIO_NAMES[idx]}*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `🐉 Masukkan tahun lahir (contoh: *${config.prefix}shio 2000*).`;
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
    const msg = `✨ Arti nama *${subject}*: Melambangkan ${picked}.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'kecocokannama' || name === 'ramalanjodoh' || name === 'cekjodoh') {
    const [p1 = senderName, p2 = 'Pasangan'] = text.split('|');
    const pct = (deterministicHash(`${p1.trim()}+${p2.trim()}`.toLowerCase()) % 45) + 55;
    const msg = `💞 *Analisis Kecocokan*\n• Pasangan: ${p1.trim()} & ${p2.trim()}\n• Skor Harmoni: *${pct}%*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'nohoki') {
    const subject = text || senderName;
    const hoki = (deterministicHash(subject.toLowerCase()) % 89) + 10;
    const msg = `🍀 Angka hoki untuk *${subject}*: *${hoki}* & *${(hoki % 9) + 1}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'tafsirmimpi') {
    const key = text || 'air jernih';
    const msg = `🌙 *Tafsir Mimpi "${key}"*: Pertanda adanya peluang baru atau penyelesaian urusan yang tertunda.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'harijadian') {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      const msg = `Gunakan format tanggal YYYY-MM-DD (contoh: *${config.prefix}harijadian 2024-05-10*).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const diffDays = Math.floor((Date.now() - Date.parse(text)) / 86_400_000);
    const msg = `📅 Sejak *${text}*: Telah berlalu *${Math.max(0, diffDays)} hari* (${Math.floor(Math.max(0, diffDays) / 30)} bulan).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const msg = `🔮 *Ramalan Harian ${text || senderName}*: Fokus pada langkah kecil yang konsisten membawa hasil besar hari ini.`;
  await adapter.sendText(senderPhone, msg);
  return msg;
}
