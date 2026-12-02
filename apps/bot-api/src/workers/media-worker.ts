import fs from 'node:fs/promises';
import path from 'node:path';
import type { MetaWebhookPayload, QueueStatsDto } from '@spy/shared';
import { Queue, Worker } from 'bullmq';
import ffmpeg from 'fluent-ffmpeg';
import type { Redis } from 'ioredis';
import type { MessagingAdapter } from '../adapters/types.js';
import {
  MAX_MEDIA_FILE_BYTES,
  isFfmpegAvailable,
  renderBarcodePng,
  renderMakerImagePng,
  renderPdfBuffer,
  renderQrCodePng,
  renderTextStickerWebp,
  runWithTempDir,
  type StickerVariant,
} from '../services/media-renderer.js';

export interface WebhookJobData {
  payload: MetaWebhookPayload;
  receivedAt: string;
}

export interface MediaJobData {
  recipientPhone: string;
  senderName: string;
  jobKind: 'sticker' | 'maker' | 'qr' | 'barcode' | 'pdf' | 'audio';
  commandName: string;
  text: string;
  mediaId?: string;
  mediaBase64?: string;
  watermark?: { pack: string; author: string };
}

export interface DispatchQueueController {
  mode: 'bullmq' | 'in-process';
  enqueueWebhook(data: WebhookJobData): Promise<void>;
  enqueueMediaJob(data: MediaJobData): Promise<string>;
  getStats(): Promise<QueueStatsDto>;
  close(): Promise<void>;
}

const AUDIO_FILTER_MAP: Record<string, string> = {
  bass: 'equalizer=f=94:width_type=o:width=2:g=16',
  blown: 'acrusher=.1:1:64:0:log',
  deep: 'asetrate=44100*0.75,aresample=44100',
  earrape: 'volume=12',
  fast: 'atempo=1.4',
  fat: 'asetrate=44100*0.9,aresample=44100',
  nightcore: 'asetrate=44100*1.25,aresample=44100',
  reverse: 'areverse',
  robot: 'afftfilt=real="hypot(re,im)*sin(0)":imag="hypot(re,im)*cos(0)"',
  slow: 'atempo=0.8',
  tupai: 'asetrate=44100*1.4,aresample=44100',
};

export async function processMediaPipelineJob(
  data: MediaJobData,
  adapter: MessagingAdapter,
): Promise<void> {
  if (data.jobKind === 'sticker') {
    let mediaBase64 = data.mediaBase64;
    if (!mediaBase64 && data.mediaId && adapter.downloadMedia) {
      const downloaded = await adapter.downloadMedia(data.mediaId);
      if (downloaded) {
        if (downloaded.buffer.byteLength > MAX_MEDIA_FILE_BYTES) {
          await adapter.sendText(data.recipientPhone, '⚠️ Ukuran media melebihi batas 16MB.');
          return;
        }
        mediaBase64 = downloaded.buffer.toString('base64');
      }
    }

    const variant = data.commandName as StickerVariant;
    const webp = await renderTextStickerWebp(
      data.text,
      variant,
      data.senderName,
      mediaBase64,
      data.watermark,
    );
    await adapter.sendStickerBuffer(data.recipientPhone, webp, `${data.commandName}.webp`);
    return;
  }

  if (data.jobKind === 'qr') {
    const png = await renderQrCodePng(data.text);
    await adapter.sendImageBuffer(data.recipientPhone, png, 'image/png', `QR Code: ${data.text}`, 'qr.png');
    return;
  }

  if (data.jobKind === 'barcode') {
    const png = await renderBarcodePng(data.text);
    await adapter.sendImageBuffer(data.recipientPhone, png, 'image/png', `Barcode Code128: ${data.text}`, 'barcode.png');
    return;
  }

  if (data.jobKind === 'pdf') {
    const [title = 'Dokumen SPY WA Bot', body = data.text] = data.text.includes('|')
      ? data.text.split('|', 2)
      : [`Dokumen ${data.senderName}`, data.text];
    const pdf = await renderPdfBuffer(title, body, data.senderName);
    await adapter.sendDocumentBuffer(
      data.recipientPhone,
      pdf,
      'application/pdf',
      'spy-document.pdf',
      `📄 PDF siap (${pdf.byteLength} bytes)`,
    );
    return;
  }

  if (data.jobKind === 'audio') {
    const hasFfmpeg = await isFfmpegAvailable();
    if (!hasFfmpeg) {
      await adapter.sendText(
        data.recipientPhone,
        [
          `🎛️ Preset Audio *!${data.commandName}* diterima oleh BullMQ Media Worker.`,
          `⚠️ Binary *ffmpeg* tidak ditemukan pada host saat ini, sehingga konversi audio otomatis dilewati dengan aman (lihat README.md untuk instalasi FFmpeg).`,
        ].join('\n'),
      );
      return;
    }

    if (data.mediaId && adapter.downloadMedia) {
      const downloaded = await adapter.downloadMedia(data.mediaId);
      if (downloaded) {
        if (downloaded.buffer.byteLength > MAX_MEDIA_FILE_BYTES) {
          await adapter.sendText(data.recipientPhone, '⚠️ Berkas audio melebihi batas 16MB.');
          return;
        }
        await runWithTempDir(async (tmpDir) => {
          const inputPath = path.join(tmpDir, 'input.ogg');
          const outputPath = path.join(tmpDir, 'output.mp3');
          await fs.writeFile(inputPath, downloaded.buffer);
          const filter = AUDIO_FILTER_MAP[data.commandName];
          await new Promise<void>((resolve, reject) => {
            const proc = ffmpeg(inputPath);
            if (filter) proc.audioFilters(filter);
            proc.toFormat('mp3').on('end', () => resolve()).on('error', reject).save(outputPath);
          });
          const outBuf = await fs.readFile(outputPath);
          await adapter.sendDocumentBuffer(
            data.recipientPhone,
            outBuf,
            'audio/mpeg',
            `spy-${data.commandName}.mp3`,
            `🎧 Efek *!${data.commandName}* selesai diproses FFmpeg.`,
          );
        });
        return;
      }
    }

    await adapter.sendText(
      data.recipientPhone,
      `🎛️ Pipeline FFmpeg *!${data.commandName}* siap digunakan! Kirim/reply pesan audio bersama perintah *!${data.commandName}* (batas 16MB).`,
    );
    return;
  }

  const png = await renderMakerImagePng(data.commandName, data.text, data.senderName);
  await adapter.sendImageBuffer(
    data.recipientPhone,
    png,
    'image/png',
    `Hasil *!${data.commandName}*`,
    `${data.commandName}.png`,
  );
}

export function createDispatchQueue(
  redisClient: Redis | null,
  onWebhookJob: (data: WebhookJobData) => Promise<void>,
  mediaAdapter: MessagingAdapter,
): DispatchQueueController {
  let localCompleted = 0;
  let localFailed = 0;
  let localActive = 0;

  if (!redisClient) {
    return {
      mode: 'in-process',
      async enqueueWebhook(data) {
        localActive++;
        queueMicrotask(() => {
          void onWebhookJob(data)
            .then(() => {
              localCompleted++;
            })
            .catch(() => {
              localFailed++;
            })
            .finally(() => {
              localActive = Math.max(0, localActive - 1);
            });
        });
      },
      async enqueueMediaJob(data) {
        const id = `local-media-${Date.now()}`;
        localActive++;
        queueMicrotask(() => {
          void processMediaPipelineJob(data, mediaAdapter)
            .then(() => {
              localCompleted++;
            })
            .catch(() => {
              localFailed++;
            })
            .finally(() => {
              localActive = Math.max(0, localActive - 1);
            });
        });
        return id;
      },
      async getStats(): Promise<QueueStatsDto> {
        return {
          mode: 'in-process',
          waiting: 0,
          active: localActive,
          completed: localCompleted,
          failed: localFailed,
          ffmpegAvailable: await isFfmpegAvailable(),
        };
      },
      async close() {},
    };
  }

  const webhookQueue = new Queue<WebhookJobData>('spy-webhook-dispatch', {
    connection: redisClient,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 500 },
      removeOnComplete: 500,
      removeOnFail: 200,
    },
  });

  const mediaQueue = new Queue<MediaJobData>('spy-media-jobs', {
    connection: redisClient,
    defaultJobOptions: {
      attempts: 2,
      removeOnComplete: 200,
      removeOnFail: 100,
    },
  });

  const webhookWorker = new Worker<WebhookJobData>(
    'spy-webhook-dispatch',
    async (job) => {
      await onWebhookJob(job.data);
    },
    { connection: redisClient.duplicate({ maxRetriesPerRequest: null }), concurrency: 8 },
  );

  const mediaWorker = new Worker<MediaJobData>(
    'spy-media-jobs',
    async (job) => {
      await processMediaPipelineJob(job.data, mediaAdapter);
    },
    { connection: redisClient.duplicate({ maxRetriesPerRequest: null }), concurrency: 4 },
  );

  return {
    mode: 'bullmq',
    async enqueueWebhook(data) {
      await webhookQueue.add('inbound-whatsapp-event', data);
    },
    async enqueueMediaJob(data) {
      const job = await mediaQueue.add('media-render', data);
      return job.id ?? `bullmq-${Date.now()}`;
    },
    async getStats(): Promise<QueueStatsDto> {
      const [wCounts, mCounts, ffmpegAvailable] = await Promise.all([
        webhookQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
        mediaQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
        isFfmpegAvailable(),
      ]);
      return {
        mode: 'bullmq',
        waiting: (wCounts.waiting ?? 0) + (mCounts.waiting ?? 0),
        active: (wCounts.active ?? 0) + (mCounts.active ?? 0),
        completed: (wCounts.completed ?? 0) + (mCounts.completed ?? 0),
        failed: (wCounts.failed ?? 0) + (mCounts.failed ?? 0),
        ffmpegAvailable,
      };
    },
    async close() {
      await Promise.all([
        webhookWorker.close(),
        mediaWorker.close(),
        webhookQueue.close(),
        mediaQueue.close(),
      ]);
    },
  };
}
