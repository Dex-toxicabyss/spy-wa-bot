import { Queue, QueueEvents, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { MakerJobInput, MakerQueueController } from '../commands/context.js';
import { renderMakerImagePng } from '../services/media-renderer.js';

export function createMakerWorkerController(redis: Redis | null): MakerQueueController {
  let completed = 0;
  let failed = 0;
  let active = 0;

  if (!redis) {
    return {
      async renderPng(input: MakerJobInput): Promise<Buffer> {
        active += 1;
        try {
          const out = await renderMakerImagePng(
            input.kind,
            input.text,
            input.author,
            input.mediaBase64,
          );
          completed += 1;
          return out;
        } catch (err) {
          failed += 1;
          throw err;
        } finally {
          active = Math.max(0, active - 1);
        }
      },
      async getStats() {
        return {
          waiting: 0,
          active,
          completed,
          failed,
          mode: 'in-process',
        };
      },
      async close() {},
    };
  }

  const queue = new Queue<MakerJobInput, string>('maker-queue', {
    connection: redis.duplicate(),
  });
  const queueEvents = new QueueEvents('maker-queue', {
    connection: redis.duplicate(),
  });
  const worker = new Worker<MakerJobInput, string>(
    'maker-queue',
    async (job) => {
      const buf = await renderMakerImagePng(
        job.data.kind,
        job.data.text,
        job.data.author,
        job.data.mediaBase64,
      );
      return buf.toString('base64');
    },
    { connection: redis.duplicate(), concurrency: 4 },
  );
  worker.on('error', () => {});

  return {
    async renderPng(input: MakerJobInput): Promise<Buffer> {
      const job = await queue.add('render', input, {
        removeOnComplete: 50,
        removeOnFail: 25,
      });
      const b64 = (await job.waitUntilFinished(queueEvents, 20_000)) as string;
      return Buffer.from(b64, 'base64');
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
