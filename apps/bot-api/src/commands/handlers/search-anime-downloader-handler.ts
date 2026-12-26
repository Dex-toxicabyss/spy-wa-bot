import {
  formatNumber,
  formatWibTime,
  spyCard,
  spyUsageError,
} from '../../core/formatter.js';
import { PERIODIC_ELEMENTS, SURAH_DATA } from '../../data/knowledge-base.js';
import { renderMakerImagePng } from '../../services/media-renderer.js';
import { safeFetchJson } from '../../utils/http.js';
import type { CommandExecutionContext } from '../context.js';
import { handleDownloaderSuiteCommand } from '../downloader/downloader-handler.js';

export async function handleSearchCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, args, adapter, senderPhone, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const query = rawArgs.trim();

  if (name === 'alquran') {
    const num = Number.parseInt(args[0] || '1', 10) || 1;
    const res = await safeFetchJson<{
      data?: { namaLatin?: string; nama?: string; jumlahAyat?: number; arti?: string; ayat?: Array<{ teksArab: string; teksIndonesia: string }> };
    }>(`https://equran.id/api/v2/surat/${num}`);
    if (res.ok && res.data.data) {
      const d = res.data.data;
      const first = d.ayat?.[0];
      const msg = spyCard({
        title: `QS. ${d.namaLatin ?? `SURAT #${num}`}`,
        badge: `${d.jumlahAyat ?? '?'} AYAT`,
        sections: [
          {
            lines: [
              `• Arab: *${d.nama ?? '-'}*`,
              `• Arti: *${d.arti ?? '-'}*`,
              first ? `• Ayat 1:\n${first.teksArab}` : null,
              first ? `"${first.teksIndonesia}"` : null,
            ],
          },
        ],
        footer: `Baca surat lain dengan ${prefix}alquran <nomor_surat_1_114>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const local = SURAH_DATA.find((s) => s.number === num) ?? SURAH_DATA[0]!;
    const fallbackMsg = spyCard({
      title: `QS. ${local.name}`,
      badge: `${local.verses} AYAT`,
      sections: [
        {
          lines: [
            `• Arab: *${local.arabic}*`,
            `• Arti: *${local.meaning}*`,
            local.sample,
          ],
        },
      ],
      footer: `Ketik ${prefix}alquran <1-114> untuk membaca ringkasan surat lainnya.`,
    });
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
      const msg = spyCard({
        title: 'JADWAL SHOLAT',
        badge: city.toUpperCase(),
        sections: [
          {
            lines: [
              `• Subuh: *${t.Fajr}*`,
              `• Dzuhur: *${t.Dhuhr}*`,
              `• Ashar: *${t.Asr}*`,
              `• Maghrib: *${t.Maghrib}*`,
              `• Isya: *${t.Isha}*`,
            ],
          },
        ],
        footer: `Cek kota lain dengan ${prefix}jadwalsholat <nama_kota>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'JADWAL SHOLAT BELUM TERSEDIA',
      badge: city.toUpperCase(),
      sections: [{ lines: [`Data jadwal untuk ${city} belum berhasil diambil dari layanan waktu sholat.`] }],
      footer: `Coba lagi nanti atau periksa nama kota lewat ${prefix}jadwalsholat <kota>.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'infogempa') {
    const res = await safeFetchJson<{
      Infogempa?: { gempa?: { Tanggal: string; Jam: string; Magnitude: string; Kedalaman: string; Wilayah: string; Potensi: string } };
    }>('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json');
    if (res.ok && res.data.Infogempa?.gempa) {
      const g = res.data.Infogempa.gempa;
      const msg = spyCard({
        title: 'INFO GEMPA BMKG',
        badge: `M ${g.Magnitude}`,
        sections: [
          {
            lines: [
              `• Waktu: *${g.Tanggal} ${g.Jam}*`,
              `• Magnitudo: *${g.Magnitude}* | Kedalaman: *${g.Kedalaman}*`,
              `• Wilayah: ${g.Wilayah}`,
              `• Potensi: *${g.Potensi}*`,
            ],
          },
        ],
        footer: `Sumber resmi BMKG • Dicek pukul ${formatWibTime()}.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'INFO GEMPA BMKG',
      badge: 'OFFLINE',
      sections: [
        {
          lines: [
            'Layanan data BMKG sedang tidak terjangkau oleh host saat ini.',
            '• Pantauan Langsung: https://bmkg.go.id',
          ],
        },
      ],
      footer: `Ulangi ${prefix}infogempa beberapa menit lagi.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'wiki') {
    const topic = query || 'Indonesia';
    const res = await safeFetchJson<{ title?: string; extract?: string }>(
      `https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`,
    );
    if (res.ok && res.data.extract) {
      const msg = spyCard({
        title: 'WIKIPEDIA',
        badge: (res.data.title ?? topic).slice(0, 18),
        sections: [{ lines: [res.data.extract.slice(0, 620)] }],
        footer: `Cari topik lain lewat ${prefix}wiki <topik>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'ARTIKEL TIDAK DITEMUKAN',
      badge: 'WIKIPEDIA',
      sections: [
        {
          lines: [
            `Ringkasan untuk "${topic}" tidak tersedia atau koneksi sedang terbatas.`,
          ],
        },
      ],
      footer: `Coba ejaan lain melalui ${prefix}wiki Indonesia.`,
    });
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
      const msg = spyCard({
        title: 'IP LOOKUP',
        badge: d.query ?? ip,
        sections: [
          {
            lines: [
              `• Lokasi: *${d.city ?? '-'}, ${d.country ?? '-'}*`,
              `• ISP: ${d.isp ?? '-'}`,
              `• Organisasi: ${d.org ?? '-'}`,
            ],
          },
        ],
        footer: `Periksa IP lain dengan ${prefix}ipchecker 1.1.1.1.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'IP LOOKUP',
      badge: ip,
      sections: [
        {
          lines: [
            `• Alamat Target: \`${ip}\``,
            '• Status: Endpoint geolokasi eksternal sedang tidak merespon.',
          ],
        },
      ],
      footer: `Coba ulangi ${prefix}ipchecker <alamat_ip> beberapa saat lagi.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'infounsur') {
    const key = (args[0] || 'AU').toUpperCase();
    const el =
      PERIODIC_ELEMENTS[key] ??
      Object.values(PERIODIC_ELEMENTS).find((e) => e.name.toLowerCase() === key.toLowerCase());
    const msg = el
      ? spyCard({
          title: `UNSUR ${el.name.toUpperCase()}`,
          badge: el.symbol,
          sections: [
            {
              lines: [
                `• Nomor Atom: *${el.atomicNumber}*`,
                `• Massa Atom: *${el.mass}*`,
                `• Golongan: *${el.group}*`,
              ],
            },
          ],
          footer: `Coba simbol lain seperti ${prefix}infounsur Fe atau ${prefix}infounsur C.`,
        })
      : spyUsageError({
          command: 'infounsur',
          prefix,
          reason: `Unsur "${args[0] || key}" belum ada pada indeks cepat.`,
          usage: `${prefix}infounsur <simbol_atau_nama>`,
          examples: [`${prefix}infounsur Au`, `${prefix}infounsur Fe`],
        });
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
        ? spyCard({
            title: 'GITHUB REPO',
            badge: res.data.language ?? 'REPO',
            sections: [
              {
                lines: [
                  `• Repositori: *${res.data.full_name}*`,
                  `• Bintang: *${formatNumber(res.data.stargazers_count ?? 0)} stars*`,
                  `• Bahasa Utama: ${res.data.language ?? '-'}`,
                  `• Deskripsi: ${res.data.description ?? '-'}`,
                ],
              },
            ],
            footer: `Cek repo lain lewat ${prefix}github owner/repo.`,
          })
        : spyUsageError({
            command: 'github',
            prefix,
            reason: `Informasi repositori "${repo}" tidak ditemukan atau rate-limit GitHub tercapai.`,
            usage: `${prefix}github <owner>/<repo>`,
            examples: [`${prefix}github fastify/fastify`, `${prefix}github vercel/next.js`],
          });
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
        ? spyCard({
            title: 'NPM REGISTRY',
            badge: res.data['dist-tags']?.latest ?? 'LATEST',
            sections: [
              {
                lines: [
                  `• Paket: *${res.data.name}*`,
                  `• Versi Terbaru: \`${res.data['dist-tags']?.latest ?? '-'}\``,
                  `• Deskripsi: ${res.data.description ?? '-'}`,
                ],
              },
            ],
            footer: `Cek paket lain dengan ${prefix}npm <nama_paket>.`,
          })
        : spyCard({
            title: 'PAKET NPM TIDAK DITEMUKAN',
            badge: pkg,
            sections: [{ lines: [`Paket "${pkg}" tidak terdaftar pada npm registry.`] }],
            footer: `Periksa ejaan paket lalu jalankan ${prefix}npm <nama_paket>.`,
          });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekchannel') {
    if (!query || !query.includes('whatsapp.com/channel/')) {
      const msg = spyUsageError({
        command: 'cekchannel',
        prefix,
        reason: 'Tautan WhatsApp Channel tidak valid atau belum dimasukkan.',
        usage: `${prefix}cekchannel https://whatsapp.com/channel/<kode>`,
        examples: [
          `${prefix}cekchannel https://whatsapp.com/channel/0029VaEXAMPLE`,
          `${prefix}cekchannel https://whatsapp.com/channel/0029VbTEST123`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    try {
      const res = await fetch(query, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const html = await res.text();
        const titleMatch = html.match(/property="og:title"\s+content="([^"]+)"/i);
        const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);
        const msg = spyCard({
          title: 'WHATSAPP CHANNEL',
          badge: 'INFO',
          sections: [
            {
              lines: [
                `• Nama: *${titleMatch?.[1] ?? 'Saluran WhatsApp'}*`,
                descMatch?.[1] ? `• Deskripsi: ${descMatch[1].slice(0, 220)}` : null,
                `• Tautan: ${query}`,
              ],
            },
          ],
          footer: `Diperiksa pukul ${formatWibTime()}.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    } catch {
      // fallback below
    }
    const chId = query.split('whatsapp.com/channel/')[1]?.split(/[?/]/)[0] ?? 'unknown';
    const msg = spyCard({
      title: 'WHATSAPP CHANNEL',
      badge: chId.slice(0, 14),
      sections: [
        {
          lines: [
            `• Kode Undangan: \`${chId}\``,
            `• URL: ${query}`,
          ],
        },
      ],
      footer: `Salin tautan di atas untuk membuka saluran langsung di WhatsApp.`,
    });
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
        ? spyCard({
            title: 'LIRIK LAGU',
            badge: `${part1.trim()} • ${part2.trim()}`.slice(0, 20),
            sections: [{ lines: [res.data.lyrics.slice(0, 1000)] }],
            footer: `Cari audio lagunya lewat ${prefix}ytsearch ${part2.trim()}.`,
          })
        : spyUsageError({
            command: 'lirik',
            prefix,
            reason: `Lirik "${query || 'Monokrom'}" belum tersedia di database eksternal.`,
            usage: `${prefix}lirik <Artis> - <Judul Lagu>`,
            examples: [
              `${prefix}lirik Tulus - Monokrom`,
              `${prefix}ytsearch Monokrom Tulus`,
            ],
          });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'gimage') {
    const buf = await renderMakerImagePng('banner', `Visual Search: ${query || 'SPY Bot'}`, ctx.senderName);
    await adapter.sendImageBuffer(
      senderPhone,
      buf,
      'image/png',
      spyCard({
        title: 'PRATINJAU VISUAL',
        badge: `${prefix}gimage`,
        sections: [{ lines: [`• Kueri: *${query || 'SPY Bot'}*`] }],
        footer: `Ketik ${prefix}gimage <kata_kunci> untuk kata kunci baru.`,
      }),
    );
    return 'Visual preview dikirim';
  }

  if (name === 'negara') {
    const country = query || 'Indonesia';
    const response = await safeFetchJson<Array<{
      name?: { common?: string }; capital?: string[]; currencies?: Record<string, { name?: string }>;
      region?: string; subregion?: string;
    }>>(`https://restcountries.com/v3.1/name/${encodeURIComponent(country)}?fields=name,capital,currencies,region,subregion`);
    const item = response.ok && Array.isArray(response.data) ? response.data[0] : undefined;
    if (!item) ctx.limitChargeable = false;
    const msg = item ? spyCard({ title: 'PROFIL NEGARA', badge: item.name?.common ?? country,
      sections: [{ lines: [
        `• Ibu kota: ${item.capital?.join(', ') || 'Tidak tersedia'}`,
        `• Mata uang: ${Object.entries(item.currencies ?? {}).map(([code, value]) => `${code} ${value.name ?? ''}`).join(', ') || 'Tidak tersedia'}`,
        `• Kawasan: ${item.subregion ?? item.region ?? 'Tidak tersedia'}`,
      ] }], footer: 'Sumber: REST Countries.' })
      : spyCard({ title: 'NEGARA TIDAK DITEMUKAN', sections: [{ lines: [`Data negara ${country} belum tersedia.`] }] });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const lookup: Record<string, Record<string, string>> = {
    kbbi: { algoritma: 'Urutan langkah logis untuk menyelesaikan masalah.', cepat: 'Dalam waktu singkat; lekas.', besar: 'Lebih dari ukuran sedang; luas atau tinggi.' },
    kamus: { resilient: 'Tangguh; mampu pulih dari gangguan.', cepat: 'Fast; quick.', besar: 'Big; large.' },
    sinonim: { cepat: 'lekas, gesit, kilat', besar: 'luas, agung, raya' },
    antonim: { besar: 'kecil', cepat: 'lambat' },
  };
  if (lookup[name]) {
    const word = (query || ({ kbbi: 'algoritma', kamus: 'resilient', sinonim: 'cepat', antonim: 'besar' } as Record<string, string>)[name]!).toLowerCase();
    let result = lookup[name]![word];
    if (name === 'kbbi' && /^[\p{L}-]{2,40}$/u.test(word)) {
      const remote = await safeFetchJson<{ entries?: Array<{ definitions?: Array<{ definition?: string }> }> }>(
        `https://kbbi.raf555.dev/api/v1/entry/${encodeURIComponent(word)}`,
      );
      const definition = remote.ok ? remote.data.entries?.flatMap((entry) => entry.definitions ?? [])
        .map((item) => item.definition).find(Boolean) : undefined;
      if (definition) result = definition.slice(0, 350);
    }
    if (!result) ctx.limitChargeable = false;
    const msg = spyCard({ title: result ? name.toUpperCase() : 'KATA TIDAK DITEMUKAN', badge: word,
      sections: [{ lines: [result ? `• ${word}: ${result}` : `Belum ada data lokal untuk “${word}”.`] }],
      footer: name === 'kbbi' ? 'Sumber: API KBBI publik; fallback lokal bila tidak tersedia.' : 'Kamus lokal bot hanya memuat kata yang sudah diverifikasi.' });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const staticCards: Record<string, { title: string; body: string; key: string }> = {
    alkitab: {
      title: 'KUTIPAN ALKITAB',
      body: '*1 Korintus 13:4-5* — "Kasih itu sabar; kasih itu murah hati; ia tidak cemburu."',
      key: '1 korintus 13:4-5',
    },
    hadits: {
      title: 'MUTIARA HADITS',
      body: '*HR. Bukhari & Muslim*: "Barangsiapa beriman kepada Allah dan hari akhir, hendaklah ia berkata baik atau diam."',
      key: '1',
    },
    doa: {
      title: 'DOA MENUNTUT ILMU',
      body: '"Robbi zidnii ‘ilman warzuqnii fahman" — Ya Tuhanku, tambahkanlah aku ilmu dan karuniakanlah kepahaman.',
      key: 'belajar',
    },
    asmaulhusna: {
      title: 'ASMAUL HUSNA',
      body: '*Ar-Rahman (الرَّحْمَنُ)* — Yang Maha Pengasih kepada seluruh makhluk-Nya.',
      key: '1',
    },
  };
  const chosenStatic = staticCards[name];
  if (chosenStatic && query && query.toLowerCase() !== chosenStatic.key) ctx.limitChargeable = false;
  const reply = chosenStatic && (!query || query.toLowerCase() === chosenStatic.key)
    ? spyCard({
        title: chosenStatic.title,
        badge: `${prefix}${name}`,
        sections: [{ lines: [chosenStatic.body] }],
        footer: `Ketik ${prefix}menu search untuk perintah pengetahuan lainnya.`,
      })
    : spyCard({
        title: 'DATA TIDAK DITEMUKAN',
        badge: `${prefix}${name}`,
        sections: [
          {
            lines: [
              `• Kueri: *${query || 'Ringkasan Umum'}*`,
              '• Status: Referensi untuk kueri ini belum tersedia.',
            ],
          },
        ],
        footer: `Ketik ${prefix}menu search untuk menjelajahi fitur informasi lain.`,
      });
  await adapter.sendText(senderPhone, reply);
  return reply;
}

export async function handleAnimeCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, config } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const query = rawArgs.trim() || 'Frieren';

  if (name === 'cosplay' || name === 'seiyuu') {
    const search = rawArgs.trim() || (name === 'seiyuu' ? 'Kana Hanazawa' : 'Frieren');
    const endpoint = name === 'seiyuu' ? 'people' : 'characters';
    const res = await safeFetchJson<{
      data?: Array<{ name?: string; about?: string; url?: string; favorites?: number }>;
    }>(`https://api.jikan.moe/v4/${endpoint}?q=${encodeURIComponent(search)}&limit=3`);
    const items = res.ok ? res.data.data ?? [] : [];
    const msg = items.length
      ? spyCard({
          title: name === 'seiyuu' ? 'INFO SEIYUU' : 'IDE KARAKTER COSPLAY',
          badge: search.slice(0, 18),
          sections: [{ lines: items.map((item, i) =>
            `${i + 1}. *${item.name ?? 'Tanpa nama'}*${item.favorites ? ` (★ ${item.favorites})` : ''}\n   ${(item.about ?? '').slice(0, 110)}${item.url ? `\n   ${item.url}` : ''}`,
          ) }],
          footer: `Cari lagi dengan ${prefix}${name} <nama>.`,
        })
      : spyCard({
          title: 'DATA ANIME BELUM TERSEDIA',
          sections: [{ lines: [`Pencarian ${search} belum menghasilkan data ${endpoint}.`] }],
          footer: `Coba nama lain dengan ${prefix}${name} <nama>.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'randomanime' || name === 'shinobu') {
    const url = name === 'randomanime'
      ? 'https://api.jikan.moe/v4/random/anime'
      : 'https://api.jikan.moe/v4/characters?q=Shinobu%20Kochou&limit=5';
    const res = await safeFetchJson<{ data?: { title?: string; name?: string; images?: { jpg?: { image_url?: string } } } | Array<{ title?: string; name?: string; images?: { jpg?: { image_url?: string } } }> }>(url);
    const item = res.ok ? (Array.isArray(res.data.data)
      ? res.data.data.find((entry) => /shinobu/i.test(entry.name ?? ''))
      : res.data.data) : undefined;
    const imageUrl = item?.images?.jpg?.image_url;
    if (imageUrl) {
      await adapter.sendImageByUrl(senderPhone, imageUrl, spyCard({
        title: name === 'randomanime' ? 'ANIME ACAK' : 'SHINOBU',
        sections: [{ lines: [item?.title ?? item?.name ?? name] }],
        footer: 'Sumber: Jikan / MyAnimeList.',
      }));
      return `Gambar ${name} dikirim`;
    }
    ctx.limitChargeable = false;
    const msg = spyCard({ title: 'DATA ANIME BELUM TERSEDIA',
      sections: [{ lines: [`Gambar ${name} belum berhasil diambil.`] }] });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'waifu' || name === 'neko' || name === 'megumin') {
    const endpoint = name === 'neko' ? 'neko' : name === 'megumin' ? 'megumin' : 'waifu';
    const res = await safeFetchJson<{ url?: string }>(`https://api.waifu.pics/sfw/${endpoint}`);
    if (res.ok && res.data.url) {
      await adapter.sendImageByUrl(
        senderPhone,
        res.data.url,
        spyCard({
          title: `ANIME ILLUSTRATION`,
          badge: `${prefix}${name} • SFW`,
          sections: [{ lines: [`• Kategori: *${endpoint.toUpperCase()}*`] }],
          footer: `Ketik ${prefix}${name} kembali untuk ilustrasi acak berikutnya.`,
        }),
      );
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
      const msg = spyCard({
        title: (item.title ?? item.name ?? query).slice(0, 26),
        badge: name.toUpperCase(),
        sections: [
          {
            lines: [
              item.score ? `• Skor MAL: *${item.score}* | Episode: *${item.episodes ?? '-'}*` : null,
              `• Ringkasan: ${(item.synopsis ?? item.about ?? '-').slice(0, 380)}`,
            ],
          },
        ],
        footer: `Cari judul lain dengan ${prefix}${name} <judul>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
  }

  if (name === 'fanart') {
    const png = await renderMakerImagePng('banner', `Anime Poster: ${query}`, ctx.senderName);
    await adapter.sendImageBuffer(
      senderPhone,
      png,
      'image/png',
      spyCard({
        title: 'ANIME FANART CARD',
        badge: query.slice(0, 18),
        sections: [{ lines: [`• Karakter/Tema: *${query}*`] }],
        footer: `Buat kartu lain lewat ${prefix}fanart <nama_karakter>.`,
      }),
    );
    return 'Fanart card dikirim';
  }

  if (name === 'otakudesu' || name === 'samehadaku') {
    const res = await safeFetchJson<{
      data?: Array<{ title?: string; episodes?: number; score?: number; url?: string; status?: string }>;
    }>(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=3`);
    const list = res.ok ? res.data.data ?? [] : [];
    const msg =
      list.length > 0
        ? spyCard({
            title: `KATALOG ANIME`,
            badge: name.toUpperCase(),
            sections: [
              {
                lines: [
                  `• Pencarian: *"${query}"*`,
                  ...list.map(
                    (a, i) =>
                      `${i + 1}. *${a.title}* (${a.status ?? 'Ongoing'}, Ep ${a.episodes ?? '?'}, Skor ${a.score ?? '-'})\n   ${a.url ?? ''}`,
                  ),
                ],
              },
            ],
            footer: `Sumber: Jikan / MyAnimeList. Ketik ${prefix}jadwalanime monday untuk jadwal.`,
          })
        : spyUsageError({
            command: name,
            prefix,
            reason: `Judul anime "${query}" tidak menghasilkan kecocokan.`,
            usage: `${prefix}${name} <judul_anime>`,
            examples: [`${prefix}${name} Frieren`, `${prefix}${name} Jujutsu Kaisen`],
          });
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
        ? spyCard({
            title: 'JADWAL RILIS ANIME',
            badge: day.toUpperCase(),
            sections: [
              {
                lines: items.map(
                  (a, i) =>
                    `${i + 1}. *${a.title}* (★ ${a.score ?? '-'}) — ${a.broadcast?.string ?? '-'}`,
                ),
              },
            ],
            footer: `Gunakan nama hari Inggris, mis. ${prefix}jadwalanime sunday.`,
          })
        : spyUsageError({
            command: 'jadwalanime',
            prefix,
            reason: `Jadwal untuk hari "${day}" tidak ditemukan atau API sedang offline.`,
            usage: `${prefix}jadwalanime <hari_inggris>`,
            examples: [`${prefix}jadwalanime monday`, `${prefix}jadwalanime sunday`],
          });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const msg =
    name === 'quotesanime'
      ? spyCard({
          title: 'MOTIVASI BERTEMA ANIME',
          badge: 'TEKS ORIGINAL',
          sections: [
            {
              lines: [
                '"Jangan menyerah hanya karena satu kegagalan kecil; setiap episode sulit membangun kekuatanmu."',
              ],
            },
          ],
          footer: `Ketik ${prefix}quotesanime untuk kutipan inspiratif lainnya.`,
        })
      : name === 'husbu'
        ? spyCard({
            title: 'REKOMENDASI HUSBU',
            badge: 'POPULER',
            sections: [
              {
                lines: [
                  '• Levi Ackerman (Attack on Titan)',
                  '• Satoru Gojo (Jujutsu Kaisen)',
                  '• Himmel (Frieren)',
                  '• Loid Forger (Spy x Family)',
                  '• Nanami Kento (Jujutsu Kaisen)',
                ],
              },
            ],
            footer: `Lihat karakter lain lewat ${prefix}character <nama>.`,
          })
        : spyCard({
            title: `KATALOG ${name.toUpperCase()}`,
            badge: 'ANIME',
            sections: [{ lines: [`• Kueri Aktif: *"${query}"* siap ditampilkan.`] }],
            footer: `Ketik ${prefix}menu anime untuk daftar lengkap fitur anime.`,
          });
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleDownloaderCommand(ctx: CommandExecutionContext): Promise<string> {
  return handleDownloaderSuiteCommand(ctx);
}
