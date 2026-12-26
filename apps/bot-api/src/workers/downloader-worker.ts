import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Queue, QueueEvents, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import ytSearch from 'yt-search';
import type {
  DownloadJobInput,
  DownloadJobResult,
  DownloaderQueueController,
} from '../commands/context.js';
import {
  MAX_DOCUMENT_FILE_BYTES,
  MAX_MEDIA_FILE_BYTES,
  runWithTempDir,
} from '../services/media-renderer.js';
import { formatNumber, spyCard, spyUsageError } from '../core/formatter.js';

const execFileAsync = promisify(execFile);

const AUDIO_PLATFORMS = new Set(['ytmp3', 'spotify', 'soundcloud', 'tiktokmp3']);
const DOC_PLATFORMS = new Set(['gdrive', 'mediafire']);

function isTrustedDocumentHost(raw: string, platform: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return platform === 'gdrive'
      ? host === 'drive.google.com' || host === 'drive.usercontent.google.com' || host.endsWith('.googleusercontent.com')
      : host === 'mediafire.com' || host.endsWith('.mediafire.com');
  } catch { return false; }
}

async function downloadPublicDocument(platform: string, rawUrl: string): Promise<DownloadJobResult> {
  try {
    if (!isTrustedDocumentHost(rawUrl, platform)) throw new Error('Domain dokumen tidak valid.');
    let downloadUrl = rawUrl;
    if (platform === 'gdrive') {
      const parsed = new URL(rawUrl);
      const fileId = parsed.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ?? parsed.searchParams.get('id');
      if (!fileId || !/^[\w-]{10,}$/.test(fileId)) throw new Error('ID file Google Drive tidak ditemukan.');
      downloadUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
    } else {
      const page = await fetch(rawUrl, { signal: AbortSignal.timeout(10_000) });
      if (!page.ok) throw new Error(`Halaman MediaFire HTTP ${page.status}.`);
      const html = (await page.text()).slice(0, 1_000_000);
      const button = html.match(/<a\b[^>]*\bid=["']downloadButton["'][^>]*>/i)?.[0];
      const href = button?.match(/\bhref=["']([^"']+)["']/i)?.[1]?.replaceAll('&amp;', '&');
      if (!href) throw new Error('Tautan unduhan publik MediaFire tidak ditemukan.');
      downloadUrl = new URL(href, rawUrl).toString();
    }
    if (!isTrustedDocumentHost(downloadUrl, platform)) throw new Error('Tujuan unduhan berada di luar domain layanan.');
    const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(45_000) });
    if (!res.ok || !res.body) throw new Error(`Unduhan HTTP ${res.status}.`);
    const finalHostOk = isTrustedDocumentHost(res.url, platform);
    if (!finalHostOk) throw new Error('Redirect unduhan menuju domain tak dikenal.');
    const mimeType = res.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream';
    if (mimeType === 'text/html') throw new Error('File privat atau perlu konfirmasi Google Drive; halaman HTML diterima.');
    const declaredSize = Number(res.headers.get('content-length') ?? 0);
    if (declaredSize > MAX_DOCUMENT_FILE_BYTES) throw new Error('Ukuran file melebihi 100 MB.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_DOCUMENT_FILE_BYTES) throw new Error('Ukuran file melebihi 100 MB.');
      chunks.push(bytes);
    }
    if (!size) throw new Error('File kosong.');
    const disposition = res.headers.get('content-disposition') ?? '';
    const filename = (disposition.match(/filename\*?=(?:UTF-8''|["']?)([^"';]+)/i)?.[1]
      ? decodeURIComponent(disposition.match(/filename\*?=(?:UTF-8''|["']?)([^"';]+)/i)![1]!)
      : new URL(res.url).pathname.split('/').pop())?.replace(/[^\w.() -]/g, '_') || `${platform}-file.bin`;
    return { ok: true, message: `Berkas ${platform.toUpperCase()} berhasil diunduh (${formatNumber(Math.round(size / 1024))} KB).`,
      buffer: Buffer.concat(chunks), mimeType, filename, asDocument: true };
  } catch (err) {
    return { ok: false, message: spyCard({ title: 'UNDUHAN DOKUMEN GAGAL', badge: platform.toUpperCase(),
      sections: [{ lines: [err instanceof Error ? err.message : 'Berkas tidak dapat diunduh.'] }],
      footer: 'Pastikan file dapat diakses publik lalu coba lagi.' }) };
  }
}

const PLATFORM_DOMAINS: Record<string, RegExp> = {
  ytmp3: /(youtube\.com|youtu\.be)/i,
  ytmp4: /(youtube\.com|youtu\.be)/i,
  ytmp4hd: /(youtube\.com|youtu\.be)/i,
  tiktok: /tiktok\.com/i,
  tt: /tiktok\.com/i,
  tiktokmp3: /tiktok\.com/i,
  tiktokwm: /tiktok\.com/i,
  ig: /instagram\.com/i,
  igstory: /instagram\.com/i,
  igcarousel: /instagram\.com/i,
  fb: /(facebook\.com|fb\.watch|fb\.com)/i,
  twitter: /(twitter\.com|x\.com)/i,
  threads: /threads\.net/i,
  pinterest: /(pinterest\.|pin\.it)/i,
  spotify: /spotify\.com/i,
  soundcloud: /soundcloud\.com/i,
  capcut: /capcut\.com/i,
  gdrive: /(drive\.google\.com|docs\.google\.com)/i,
  mediafire: /mediafire\.com/i,
};

export async function isYtDlpAvailable(): Promise<boolean> {
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveMimeAndExt(platform: string, filepath: string): {
  mimeType: string;
  ext: string;
  isAudio: boolean;
} {
  if (AUDIO_PLATFORMS.has(platform)) {
    return { mimeType: 'audio/mpeg', ext: 'mp3', isAudio: true };
  }
  const lower = filepath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return { mimeType: 'image/jpeg', ext: 'jpg', isAudio: false };
  }
  if (lower.endsWith('.png')) {
    return { mimeType: 'image/png', ext: 'png', isAudio: false };
  }
  if (lower.endsWith('.webp')) {
    return { mimeType: 'image/webp', ext: 'webp', isAudio: false };
  }
  if (lower.endsWith('.mp3') || lower.endsWith('.m4a')) {
    return { mimeType: 'audio/mpeg', ext: 'mp3', isAudio: true };
  }
  return { mimeType: 'video/mp4', ext: 'mp4', isAudio: false };
}

async function runSearchFallback(platform: string, query: string): Promise<DownloadJobResult> {
  try {
    const results = await Promise.race([
      ytSearch(query),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    const videos = results?.videos.slice(0, 5) ?? [];
    if (videos.length > 0) {
      const lines = videos.map((v, idx) => `${idx + 1}. *${v.title}* (${v.timestamp}) — ${v.url}`);
      return {
        ok: true,
        message: [`🎬 *Hasil ${platform.toUpperCase()}: "${query}"*`, ...lines].join('\n'),
      };
    }
  } catch {
    // Offline fallback below
  }
  return {
    ok: true,
    message: `🎬 Pencarian ${platform.toUpperCase()} untuk "${query}" sedang offline; buka https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
  };
}

export async function executeDownloadJob(input: DownloadJobInput): Promise<DownloadJobResult> {
  const platform = input.platform.toLowerCase();
  const query = input.query.trim();
  const prefix = input.prefix || '!';

  if (platform === 'ytsearch' || platform === 'play') {
    return runSearchFallback(platform, query);
  }

  if (platform === 'spotify' && !isSafeHttpUrl(query)) {
    return { ok: false, message: spyUsageError({ command: platform, prefix,
      reason: 'Pencarian judul Spotify belum tersedia. Kirim tautan trek Spotify.',
      usage: `${prefix}spotify <url_trek>`, examples: [`${prefix}spotify https://open.spotify.com/track/...`],
    }) };
  }

  if (platform === 'igstory' && !query.startsWith('http')) {
    return {
      ok: false,
      message: spyUsageError({ command: platform, prefix,
        reason: 'Username saja tidak menunjuk Story tertentu. Kirim tautan Story publik lengkap.',
        usage: `${prefix}igstory <url_story>`, examples: [`${prefix}igstory https://instagram.com/stories/user/123`],
      }),
    };
  }

  if (platform === 'pinterest' && !isSafeHttpUrl(query)) {
    return {
      ok: true,
      message: spyCard({
        title: 'PINTEREST SEARCH',
        badge: 'PINS',
        sections: [
          {
            lines: [
              `• Kata Kunci: *${query}*`,
              `• Tautan: https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`,
            ],
          },
        ],
        footer: `Kirim tautan pin langsung ke ${prefix}pinterest <url> untuk mengunduh.`,
      }),
    };
  }

  if (!isSafeHttpUrl(query)) {
    return {
      ok: false,
      message: spyUsageError({
        command: platform,
        prefix,
        reason: `Tautan http/https untuk ${platform.toUpperCase()} belum valid atau masih kosong.`,
        usage: `${prefix}${platform} <url>`,
        examples: [
          `${prefix}${platform} https://example.com/media`,
          `${prefix}${platform} https://youtu.be/dQw4w9WgXcQ`,
        ],
      }),
    };
  }

  const domainRegex = PLATFORM_DOMAINS[platform];
  if (domainRegex && !domainRegex.test(query)) {
    return {
      ok: false,
      message: spyUsageError({
        command: platform,
        prefix,
        reason: `Domain URL tidak sesuai dengan layanan ${platform.toUpperCase()}.`,
        usage: `${prefix}${platform} <url_${platform}>`,
        examples: [
          `${prefix}${platform} https://${platform.startsWith('yt') ? 'youtu.be/dQw4w9WgXcQ' : `${platform}.com/...`}`,
          `${prefix}menu ${platform}`,
        ],
      }),
    };
  }

  if (platform === 'spotify') {
    try {
      const parsed = new URL(query);
      if (parsed.hostname !== 'open.spotify.com' || !/^\/(track|album|episode)\/[^/]+/.test(parsed.pathname)) {
        throw new Error('Tautan trek, album, atau episode Spotify tidak valid.');
      }
      const response = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(query)}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) throw new Error(`Metadata Spotify HTTP ${response.status}.`);
      const data = await response.json() as { title?: string; author_name?: string; thumbnail_url?: string };
      if (!data.title) throw new Error('Judul Spotify tidak ditemukan.');
      return { ok: true, message: spyCard({ title: 'INFO SPOTIFY', badge: 'METADATA',
        sections: [{ lines: [`• Judul: ${data.title}`, `• Kreator: ${data.author_name ?? '-'}`, `• Tautan: ${query}`] }],
        footer: 'Spotify tidak menyediakan unduhan audio melalui command ini.' }) };
    } catch (err) {
      return { ok: false, message: spyCard({ title: 'INFO SPOTIFY BELUM TERSEDIA',
        sections: [{ lines: [err instanceof Error ? err.message : 'Metadata tidak tersedia.'] }] }) };
    }
  }

  if (DOC_PLATFORMS.has(platform)) {
    return downloadPublicDocument(platform, query);
  }

  const hasYtDlp = await isYtDlpAvailable();
  if (!hasYtDlp) {
    return {
      ok: false,
      message: spyCard({
        title: `PENGUNDUH ${platform.toUpperCase()} BELUM TERSEDIA`,
        badge: 'YT-DLP TIDAK TERPASANG',
        sections: [
          {
            lines: [
              `• Platform: *${platform.toUpperCase()}*`,
              `• URL Valid: \`${query}\``,
              '• Status Runtime: yt-dlp belum tersedia; media tidak diunduh.',
            ],
          },
        ],
        footer: 'Pasang binary yt-dlp pada host agar ekstraksi media biner berjalan langsung.',
      }),
    };
  }

  return runWithTempDir(async (tempDir) => {
    const outTemplate = path.join(tempDir, 'media.%(ext)s');
    const isAudio = AUDIO_PLATFORMS.has(platform);
    const args = isAudio
      ? ['-x', '--audio-format', 'mp3', '--max-filesize', '16M', '-o', outTemplate, query]
      : [
          '-f',
          input.isHd
            ? 'best[filesize<95M]/best'
            : 'best[filesize<16M]/best[ext=mp4]/best',
          '--max-filesize',
          input.isHd ? '95M' : '16M',
          '-o',
          outTemplate,
          query,
        ];

    try {
      await execFileAsync('yt-dlp', args, { timeout: 45_000 });
      const files = await fs.readdir(tempDir);
      const firstFile = files[0];
      if (!firstFile) {
        return {
          ok: false,
          message: spyCard({
            title: 'MEDIA TIDAK TERSEDIA',
            badge: platform.toUpperCase(),
            sections: [
              {
                lines: [
                  `Berkas *${platform.toUpperCase()}* tidak menghasilkan media siap unduh.`,
                  '• Kemungkinan: Konten privat, terbatasi wilayah, atau >100 MB.',
                ],
              },
            ],
            footer: 'Periksa ketersediaan publik tautan lalu ulangi.',
          }),
        };
      }

      const fullPath = path.join(tempDir, firstFile);
      const buffer = await fs.readFile(fullPath);
      if (buffer.byteLength > MAX_DOCUMENT_FILE_BYTES) {
        return {
          ok: false,
          message: spyCard({
            title: 'UKURAN MELEBIHI BATAS',
            badge: platform.toUpperCase(),
            sections: [
              {
                lines: [
                  `• Ukuran Unduhan: *${formatNumber(Math.round(buffer.byteLength / (1024 * 1024)))} MB*`,
                  `• Batas WhatsApp: *100 MB*`,
                ],
              },
            ],
            footer: 'Pilih resolusi standar tanpa mode HD untuk file lebih ringan.',
          }),
        };
      }

      const { mimeType, ext } = resolveMimeAndExt(platform, firstFile);
      const asDocument = buffer.byteLength > MAX_MEDIA_FILE_BYTES;
      return {
        ok: true,
        message: `Unduhan *${platform.toUpperCase()}* selesai (${formatNumber(Math.round(buffer.byteLength / 1024))} KB).`,
        buffer,
        mimeType,
        filename: `${platform}-${Date.now()}.${ext}`,
        asDocument,
        caption: spyCard({
          title: `${platform.toUpperCase()} DOWNLOADER`,
          badge: `${formatNumber(Math.round(buffer.byteLength / 1024))} KB`,
          sections: [
            {
              lines: [
                `• Format: *${ext.toUpperCase()}*`,
                `• Pengiriman: *${asDocument ? 'Dokumen (>16 MB)' : 'Media Langsung'}*`,
              ],
            },
          ],
          footer: `Diunduh via ${prefix}${platform}.`,
        }),
      };
    } catch {
      return {
        ok: false,
        message: spyCard({
          title: 'UNDUHAN BELUM BERHASIL',
          badge: platform.toUpperCase(),
          sections: [
            {
              lines: [
                `Media dari *${platform.toUpperCase()}* tidak dapat ditarik saat ini.`,
                '• Syarat: Tautan publik tanpa login, maks 16 MB media / 100 MB dokumen.',
              ],
            },
          ],
          footer: `Periksa ulang tautan lalu jalankan ${prefix}${platform} <url> kembali.`,
        }),
      };
    }
  });
}

interface SerializedDownloadResult {
  ok: boolean;
  message: string;
  bufferB64?: string;
  mimeType?: string;
  filename?: string;
  asDocument?: boolean;
  caption?: string;
}

export function createDownloaderWorkerController(redis: Redis | null): DownloaderQueueController {
  let completed = 0;
  let failed = 0;
  let active = 0;

  if (!redis) {
    return {
      async processDownload(input: DownloadJobInput): Promise<DownloadJobResult> {
        active += 1;
        try {
          const result = await executeDownloadJob(input);
          if (result.ok) {
            completed += 1;
          } else {
            failed += 1;
          }
          return result;
        } catch (err) {
          failed += 1;
          throw err;
        } finally {
          active = Math.max(0, active - 1);
        }
      },
      async getStats() {
        return { waiting: 0, active, completed, failed, mode: 'in-process' };
      },
      async close() {},
    };
  }

  const queue = new Queue<DownloadJobInput, SerializedDownloadResult>('download-queue', {
    connection: redis.duplicate(),
  });
  const queueEvents = new QueueEvents('download-queue', {
    connection: redis.duplicate(),
  });
  const worker = new Worker<DownloadJobInput, SerializedDownloadResult>(
    'download-queue',
    async (job) => {
      const res = await executeDownloadJob(job.data);
      return {
        ok: res.ok,
        message: res.message,
        bufferB64: res.buffer ? res.buffer.toString('base64') : undefined,
        mimeType: res.mimeType,
        filename: res.filename,
        asDocument: res.asDocument,
        caption: res.caption,
      };
    },
    { connection: redis.duplicate(), concurrency: 3 },
  );
  worker.on('error', () => {});

  return {
    async processDownload(input: DownloadJobInput): Promise<DownloadJobResult> {
      const job = await queue.add('download', input, {
        removeOnComplete: 50,
        removeOnFail: 25,
      });
      const out = (await job.waitUntilFinished(queueEvents, 60_000)) as SerializedDownloadResult;
      return {
        ok: out.ok,
        message: out.message,
        buffer: out.bufferB64 ? Buffer.from(out.bufferB64, 'base64') : undefined,
        mimeType: out.mimeType,
        filename: out.filename,
        asDocument: out.asDocument,
        caption: out.caption,
      };
    },
    async getStats() {
      const counts = await queue.getJobCounts('waiting', 'active', 'completed', 'failed');
      return {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        mode: 'bullmq',
      };
    },
    async close() {
      await worker.close().catch(() => {});
      await queueEvents.close().catch(() => {});
      await queue.close().catch(() => {});
    },
  };
}
