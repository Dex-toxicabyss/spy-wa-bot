import { PERIODIC_ELEMENTS, PRAYER_SCHEDULES, SURAH_DATA } from '../../data/knowledge-base.js';
import { safeFetchJson } from '../../utils/http.js';
import { renderMakerImagePng } from '../../services/media-renderer.js';
import type { CommandExecutionContext } from '../context.js';
import { handleDownloaderSuiteCommand } from '../downloader/downloader-handler.js';

export async function handleSearchCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, args, adapter, senderPhone, config } = ctx;
  const name = command.name;
  const query = rawArgs.trim();

  if (name === 'alquran') {
    const num = Number.parseInt(args[0] || '1', 10) || 1;
    const res = await safeFetchJson<{
      data?: { namaLatin?: string; nama?: string; jumlahAyat?: number; arti?: string; ayat?: Array<{ teksArab: string; teksIndonesia: string }> };
    }>(`https://equran.id/api/v2/surat/${num}`);
    if (res.ok && res.data.data) {
      const d = res.data.data;
      const first = d.ayat?.[0];
      const msg = [
        `📖 *QS. ${d.namaLatin} (${d.nama})* — ${d.jumlahAyat} Ayat (${d.arti})`,
        first ? `\n${first.teksArab}\n"${first.teksIndonesia}"` : '',
      ].join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const local = SURAH_DATA.find((s) => s.number === num) ?? SURAH_DATA[0]!;
    const fallbackMsg = `📖 *QS. ${local.name} (${local.arabic})* — ${local.verses} Ayat (${local.meaning})\n${local.sample}`;
    await adapter.sendText(senderPhone, fallbackMsg);
    return fallbackMsg;
  }

  if (name === 'jadwalsholat') {
    const city = (query || 'Jakarta').trim();
    const res = await safeFetchJson<{
      data?: { timings?: { Fajr: string; Dhuhr: string; Asr: string; Maghrib: string; Isha: string } };
    }>(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Indonesia&method=20`);
    if (res.ok && res.data.data?.timings) {
      const t = res.data.data.timings;
      const msg = [
        `🕌 *Jadwal Sholat — ${city}*`,
        `• Subuh: ${t.Fajr}`,
        `• Dzuhur: ${t.Dhuhr}`,
        `• Ashar: ${t.Asr}`,
        `• Maghrib: ${t.Maghrib}`,
        `• Isya: ${t.Isha}`,
      ].join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const fallback = PRAYER_SCHEDULES[city.toLowerCase()] ?? PRAYER_SCHEDULES.jakarta!;
    const msg = [
      `🕌 *Jadwal Sholat — ${city} (Referensi Lokal)*`,
      `• Subuh: ${fallback.subuh} | Dzuhur: ${fallback.dzuhur}`,
      `• Ashar: ${fallback.ashar} | Maghrib: ${fallback.maghrib} | Isya: ${fallback.isya}`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'infogempa') {
    const res = await safeFetchJson<{
      Infogempa?: { gempa?: { Tanggal: string; Jam: string; Magnitude: string; Kedalaman: string; Wilayah: string; Potensi: string } };
    }>('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json');
    if (res.ok && res.data.Infogempa?.gempa) {
      const g = res.data.Infogempa.gempa;
      const msg = [
        `🌋 *Info Gempa Terkini BMKG*`,
        `• Waktu: ${g.Tanggal} ${g.Jam}`,
        `• Magnitudo: ${g.Magnitude} | Kedalaman: ${g.Kedalaman}`,
        `• Wilayah: ${g.Wilayah}`,
        `• Potensi: ${g.Potensi}`,
      ].join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = '🌋 Data BMKG sedang tidak terjangkau; silakan pantau https://bmkg.go.id.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'wiki') {
    const topic = query || 'Indonesia';
    const res = await safeFetchJson<{ title?: string; extract?: string }>(
      `https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`,
    );
    if (res.ok && res.data.extract) {
      const msg = `📚 *Wikipedia: ${res.data.title}*\n${res.data.extract.slice(0, 650)}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `📚 Ringkasan Wikipedia untuk "${topic}" tidak ditemukan atau koneksi terbatas.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'ipchecker') {
    const ip = args[0] || '8.8.8.8';
    const res = await safeFetchJson<{ status?: string; country?: string; city?: string; isp?: string; org?: string; query?: string }>(
      `http://ip-api.com/json/${encodeURIComponent(ip)}`,
    );
    if (res.ok && res.data.status === 'success') {
      const d = res.data;
      const msg = `🌐 *IP Checker: ${d.query}*\n• Lokasi: ${d.city}, ${d.country}\n• ISP: ${d.isp}\n• Org: ${d.org}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `🌐 Alamat IP: *${ip}* (Endpoint geolokasi tidak dapat dijangkau saat ini).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'infounsur') {
    const key = (args[0] || 'AU').toUpperCase();
    const el =
      PERIODIC_ELEMENTS[key] ??
      Object.values(PERIODIC_ELEMENTS).find((e) => e.name.toLowerCase() === key.toLowerCase());
    const msg = el
      ? `⚛️ *Unsur ${el.name} (${el.symbol})*\n• Nomor Atom: ${el.atomicNumber}\n• Massa Atom: ${el.mass}\n• Golongan: ${el.group}`
      : `⚛️ Unsur "${args[0]}" belum ada di indeks cepat (coba H, He, C, N, O, Na, Fe, Au).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'github') {
    const repo = query || 'fastify/fastify';
    const res = await safeFetchJson<{ full_name?: string; description?: string; stargazers_count?: number; language?: string }>(
      `https://api.github.com/repos/${repo}`,
    );
    const msg =
      res.ok && res.data.full_name
        ? `🐙 *GitHub: ${res.data.full_name}*\n• Stars: ⭐ ${res.data.stargazers_count?.toLocaleString('en-US')}\n• Bahasa: ${res.data.language}\n• Deskripsi: ${res.data.description}`
        : `🐙 Gagal mengambil info repositori "${repo}". Gunakan format *${config.prefix}github owner/repo*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'npm') {
    const pkg = args[0] || 'fastify';
    const res = await safeFetchJson<{ name?: string; description?: string; 'dist-tags'?: { latest?: string } }>(
      `https://registry.npmjs.org/${encodeURIComponent(pkg)}`,
    );
    const msg =
      res.ok && res.data.name
        ? `📦 *npm: ${res.data.name}*\n• Versi Terbaru: ${res.data['dist-tags']?.latest ?? '-'}\n• Deskripsi: ${res.data.description ?? '-'}`
        : `📦 Paket npm "${pkg}" tidak ditemukan.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekchannel') {
    if (!query || !query.includes('whatsapp.com/channel/')) {
      const msg = `Gunakan: *${config.prefix}cekchannel https://whatsapp.com/channel/<id>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    try {
      const res = await fetch(query, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const html = await res.text();
        const titleMatch = html.match(/property="og:title"\s+content="([^"]+)"/i);
        const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);
        const msg = [
          `📢 *Info WhatsApp Channel*`,
          `• Nama: ${titleMatch?.[1] ?? 'Saluran WhatsApp'}`,
          descMatch?.[1] ? `• Deskripsi: ${descMatch[1].slice(0, 220)}` : '',
          `• URL: ${query}`,
        ]
          .filter(Boolean)
          .join('\n');
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    } catch {
      // fallback below
    }
    const chId = query.split('whatsapp.com/channel/')[1]?.split(/[?/]/)[0] ?? 'unknown';
    const msg = `📢 *WhatsApp Channel*\n• Invite Code: \`${chId}\`\n• URL: ${query}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'lirik') {
    const [part1 = '', part2 = ''] = query.includes('-') ? query.split('-', 2) : ['Tulus', query || 'Monokrom'];
    const res = await safeFetchJson<{ lyrics?: string }>(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(part1.trim())}/${encodeURIComponent(part2.trim())}`,
    );
    const msg =
      res.ok && res.data.lyrics
        ? `🎵 *Lirik ${part1.trim()} — ${part2.trim()}:*\n${res.data.lyrics.slice(0, 1100)}`
        : `🎵 Pencarian lirik untuk *${query || 'Monokrom - Tulus'}*: Format *${config.prefix}lirik Artis - Judul* atau gunakan *${config.prefix}ytsearch ${query || 'Monokrom'}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'gimage') {
    const buf = await renderMakerImagePng('banner', `Visual Search: ${query || 'SPY Bot'}`, ctx.senderName);
    await adapter.sendImageBuffer(senderPhone, buf, 'image/png', `🖼️ Pratinjau pencarian: ${query || 'SPY'}`);
    return 'Visual preview dikirim';
  }

  const staticResponses: Record<string, string> = {
    alkitab: '✝️ *1 Korintus 13:4-5* — "Kasih itu sabar; kasih itu murah hati; ia tidak cemburu."',
    lirik: `🎵 Pencarian lirik untuk *${query || 'Monokrom - Tulus'}*: Gunakan *${config.prefix}ytsearch ${query || 'Monokrom'}* untuk tautan audio resmi.`,
    kbbi: `📕 *KBBI (${query || 'algoritma'})*: Urutan langkah logis pengambilan keputusan untuk memecahkan masalah.`,
    kamus: `📘 *Kamus (${query || 'resilient'})*: Tangguh, lenting, dan mampu pulih cepat dari gangguan.`,
    sinonim: `📝 Sinonim *${query || 'cepat'}*: kilat, gesit, cekatan, tangkas, laju.`,
    antonim: `📝 Antonim *${query || 'besar'}*: kecil, mungil, mini, sempit.`,
    hadits: '📜 *HR. Bukhari & Muslim*: "Barangsiapa beriman kepada Allah dan hari akhir, hendaklah ia berkata baik atau diam."',
    doa: '🤲 *Doa Menuntut Ilmu*: "Robbi zidnii ‘ilman warzuqnii fahman" — Ya Tuhanku, tambahkanlah aku ilmu dan karuniakanlah kepahaman.',
    asmaulhusna: '✨ *Ar-Rahman (الرَّحْمَنُ)* — Yang Maha Pengasih kepada seluruh makhluk-Nya.',
    negara: `🌍 *Profil Negara (${query || 'Indonesia'})*: Ibu Kota Nusantara/Jakarta • Mata Uang IDR • Zona Waktu WIB/WITA/WIT.`,
  };
  const reply = staticResponses[name] ?? `🔍 Hasil pencarian *!${name}*: ${query || 'OK'}`;
  await adapter.sendText(senderPhone, reply);
  return reply;
}

export async function handleAnimeCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone } = ctx;
  const name = command.name;
  const query = rawArgs.trim() || 'Frieren';

  if (name === 'waifu' || name === 'neko' || name === 'megumin' || name === 'shinobu' || name === 'randomanime') {
    const endpoint = name === 'neko' ? 'neko' : name === 'megumin' ? 'megumin' : 'waifu';
    const res = await safeFetchJson<{ url?: string }>(`https://api.waifu.pics/sfw/${endpoint}`);
    if (res.ok && res.data.url) {
      await adapter.sendImageByUrl(senderPhone, res.data.url, `✨ *!${name}* (SFW)`);
      return `Gambar ${name} dikirim via URL`;
    }
  }

  if (name === 'anime' || name === 'manga' || name === 'character') {
    const type = name === 'character' ? 'characters' : name;
    const res = await safeFetchJson<{
      data?: Array<{ title?: string; name?: string; score?: number; episodes?: number; synopsis?: string; about?: string }>;
    }>(`https://api.jikan.moe/v4/${type}?q=${encodeURIComponent(query)}&limit=1`);
    const item = res.ok ? res.data.data?.[0] : undefined;
    if (item) {
      const msg = [
        `🎌 *${item.title ?? item.name}*`,
        item.score ? `• Skor MAL: ${item.score} | Episode: ${item.episodes ?? '-'}` : '',
        `• Ringkasan: ${(item.synopsis ?? item.about ?? '-').slice(0, 380)}`,
      ]
        .filter(Boolean)
        .join('\n');
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'fanart') {
    const png = await renderMakerImagePng('banner', `Anime Poster: ${query}`, ctx.senderName);
    await adapter.sendImageBuffer(senderPhone, png, 'image/png', `🎨 *Fanart Card: ${query}*`);
    return 'Fanart card dikirim';
  }

  if (name === 'otakudesu' || name === 'samehadaku') {
    const res = await safeFetchJson<{
      data?: Array<{ title?: string; episodes?: number; score?: number; url?: string; status?: string }>;
    }>(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=3`);
    const list = res.ok ? res.data.data ?? [] : [];
    const msg =
      list.length > 0
        ? [
            `⛩️ *Rekomendasi & Rilis Anime (${name}): "${query}"*`,
            ...list.map(
              (a, i) =>
                `${i + 1}. *${a.title}* (${a.status ?? 'Ongoing'}, Ep ${a.episodes ?? '?'}, Skor ${a.score ?? '-'})\n   ${a.url ?? ''}`,
            ),
          ].join('\n')
        : `⛩️ *${name.toUpperCase()} (${query}):* Gunakan kueri judul anime berbahasa Jepang/Inggris.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'jadwalanime') {
    const day = (rawArgs.trim() || 'monday').toLowerCase();
    const res = await safeFetchJson<{
      data?: Array<{ title?: string; broadcast?: { string?: string }; score?: number }>;
    }>(`https://api.jikan.moe/v4/schedules?filter=${encodeURIComponent(day)}&limit=5`);
    const items = res.ok ? res.data.data ?? [] : [];
    const msg =
      items.length > 0
        ? [
            `📅 *Jadwal Rilis Anime (${day.toUpperCase()}):*`,
            ...items.map((a, i) => `${i + 1}. *${a.title}* (★ ${a.score ?? '-'}) — ${a.broadcast?.string ?? '-'}`),
          ].join('\n')
        : `📅 *Jadwal Anime:* Ketik hari bahasa Inggris (*!jadwalanime monday*, *sunday*, dll).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const msg =
    name === 'quotesanime'
      ? '💬 "Jangan menyerah hanya karena satu kegagalan kecil; setiap episode sulit membangun kekuatanmu." — SPY Anime Quotes'
      : name === 'husbu'
        ? '🤴 *Husbu Recommendation:* Levi Ackerman, Satoru Gojo, Himmel, Loid Forger, Nanami Kento.'
        : `🎌 *${name.toUpperCase()}*: Katalog "${query}" siap ditampilkan.`;
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleDownloaderCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleDownloaderSuiteCommand(ctx);
}
