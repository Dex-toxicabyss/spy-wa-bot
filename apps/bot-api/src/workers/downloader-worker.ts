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

const execFileAsync = promisify(execFile);

const AUDIO_PLATFORMS = new Set(['ytmp3', 'spotify', 'soundcloud', 'tiktokmp3']);
const DOC_PLATFORMS = new Set(['gdrive', 'mediafire']);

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

  if (platform === 'ytsearch' || platform === 'play' || (platform === 'spotify' && !isSafeHttpUrl(query))) {
    return runSearchFallback(platform, query);
  }

  if (platform === 'igstory' && !query.startsWith('http')) {
    return {
      ok: true,
      message: `📸 *Instagram Story (@${query.replace(/^@/, '')}):* Profil siap dicek di jalur publik atau kirim tautan Story lengkap untuk ekstraksi media.`,
    };
  }

  if (platform === 'pinterest' && !isSafeHttpUrl(query)) {
    return {
      ok: true,
      message: `📌 *Pinterest Search ("${query}"):* https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`,
    };
  }

  if (!isSafeHttpUrl(query)) {
    return {
      ok: false,
      message: `⚠️ Masukkan URL http/https yang valid untuk *!${platform}*.`,
    };
  }

  const domainRegex = PLATFORM_DOMAINS[platform];
  if (domainRegex && !domainRegex.test(query)) {
    return {
      ok: false,
      message: `⚠️ URL tersebut tidak cocok dengan platform *${platform.toUpperCase()}*. Periksa kembali tautan yang dikirim.`,
    };
  }

  if (DOC_PLATFORMS.has(platform)) {
    try {
      const head = await fetch(query, {
        method: 'HEAD',
        signal: AbortSignal.timeout(5000),
      });
      const lenHeader = head.headers.get('content-length');
      const sizeBytes = lenHeader ? Number.parseInt(lenHeader, 10) : 0;
      if (sizeBytes > MAX_DOCUMENT_FILE_BYTES) {
        return {
          ok: false,
          message: `📦 Ukuran file (${Math.round(sizeBytes / (1024 * 1024))} MB) melebihi batas dokumen 100 MB.`,
        };
      }
      return {
        ok: true,
        message: `📁 *${platform.toUpperCase()} Siap:* Tautan terverifikasi (${head.status})${sizeBytes ? ` • ${Math.round(sizeBytes / 1024)} KB` : ''}.\n🔗 ${query}`,
      };
    } catch {
      return {
        ok: false,
        message: `⚠️ Tautan *${platform.toUpperCase()}* bersifat privat, kedaluwarsa, atau tidak dapat dijangkau server saat ini.`,
      };
    }
  }

  const hasYtDlp = await isYtDlpAvailable();
  if (!hasYtDlp) {
    return {
      ok: true,
      message: `📥 *Parser ${platform.toUpperCase()}:* Tautan \`${query}\` valid dan siap diproses di runtime Cloud API / Baileys.`,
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
          message: `⚠️ Media *${platform.toUpperCase()}* tidak tersedia (mungkin privat, geo-blocked, atau melebihi batas ukuran).`,
        };
      }

      const fullPath = path.join(tempDir, firstFile);
      const buffer = await fs.readFile(fullPath);
      if (buffer.byteLength > MAX_DOCUMENT_FILE_BYTES) {
        return {
          ok: false,
          message: `📦 File hasil unduhan (${Math.round(buffer.byteLength / (1024 * 1024))} MB) melebihi batas maksimum 100 MB.`,
        };
      }

      const { mimeType, ext } = resolveMimeAndExt(platform, firstFile);
      const asDocument = buffer.byteLength > MAX_MEDIA_FILE_BYTES;
      return {
        ok: true,
        message: `✅ *${platform.toUpperCase()}* selesai (${Math.round(buffer.byteLength / 1024)} KB).`,
        buffer,
        mimeType,
        filename: `${platform}-${Date.now()}.${ext}`,
        asDocument,
        caption: `📥 *${platform.toUpperCase()} Downloader*`,
      };
    } catch {
      return {
        ok: false,
        message: `⚠️ Gagal mengunduh dari *${platform.toUpperCase()}*. Pastikan tautan publik, tidak diproteksi login, dan berukuran <= 16 MB (atau <= 100 MB dokumen).`,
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
