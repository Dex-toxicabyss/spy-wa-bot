import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { getVipMultiplier } from '../commands/user/rpg-vip-handler.js';
import type { BotStore } from '../store/types.js';

const AUTOFARM_INTERVAL_MS = 2 * 60 * 60 * 1000;

export class AutoFarmService {
  private readonly store: BotStore;
  private readonly redis: Redis | null;
  private readonly queue: Queue<{ phone: string }> | null = null;
  private readonly worker: Worker<{ phone: string }> | null = null;
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(store: BotStore, redis: Redis | null) {
    this.store = store;
    this.redis = redis;

    if (redis) {
      const connection = redis.duplicate();
      this.queue = new Queue('autofarm-queue', { connection });
      this.worker = new Worker<{ phone: string }>(
        'autofarm-queue',
        async (job) => {
          await this.runTick(job.data.phone);
        },
        { connection: redis.duplicate(), concurrency: 3 },
      );
      this.worker.on('error', () => {
        // Ignore transient Redis noise during shutdown
      });
    }
  }

  async runTick(phone: string): Promise<void> {
    const user = await this.store.getUserByPhone(phone);
    if (!user || !user.premium || user.vipTier !== 'ULTIMATE') {
      await this.setEnabled(phone, false);
      return;
    }
    const mult = getVipMultiplier(user.vipTier);
    const rewardPts = Math.round(180 * mult);
    const rewardExp = Math.round(40 * mult);
    await this.store.atomicSpendAndReward({
      phone,
      cost: 0,
      rewardPoints: rewardPts,
      expDelta: rewardExp,
      item: {
        itemCode: 'iron_ore',
        quantity: 1,
        rarity: 'RARE',
      },
    });
  }

  async setEnabled(phone: string, enabled: boolean): Promise<string> {
    const jobKey = `autofarm:${phone}`;
    if (this.queue) {
      if (enabled) {
        await this.queue.add(
          jobKey,
          { phone },
          {
            jobId: jobKey,
            repeat: { every: AUTOFARM_INTERVAL_MS },
            removeOnComplete: 5,
            removeOnFail: 5,
          },
        );
      } else {
        await this.queue.removeRepeatable(jobKey, { every: AUTOFARM_INTERVAL_MS }).catch(() => {});
      }
      return enabled
        ? '🤖 *AutoFarm 2 Jam DIAKTIFKAN* via BullMQ repeatable scheduler! Kamu otomatis mendapat panen Points + EXP + Iron Ore setiap 2 jam.'
        : '🛑 *AutoFarm* dinonaktifkan dari antrean BullMQ.';
    }

    const existing = this.timers.get(phone);
    if (existing) {
      clearInterval(existing);
      this.timers.delete(phone);
    }

    if (enabled) {
      const timer = setInterval(() => {
        void this.runTick(phone);
      }, AUTOFARM_INTERVAL_MS);
      timer.unref();
      this.timers.set(phone, timer);
      return '🤖 *AutoFarm 2 Jam DIAKTIFKAN* (timer scheduler)! Kamu otomatis memanen Points + EXP setiap 2 jam.';
    }
    return '🛑 *AutoFarm* dinonaktifkan.';
  }

  async close(): Promise<void> {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
    if (this.worker) await this.worker.close().catch(() => {});
    if (this.queue) await this.queue.close().catch(() => {});
  }
}
