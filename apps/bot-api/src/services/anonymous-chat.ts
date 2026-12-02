import type { AnonSessionDto } from '@spy/shared';
import type { Redis } from 'ioredis';
import type { MessagingAdapter } from '../adapters/types.js';
import type { BotStore } from '../store/types.js';

export class AnonymousChatService {
  private readonly store: BotStore;
  private readonly redis: Redis | null;

  constructor(store: BotStore, redis: Redis | null) {
    this.store = store;
    this.redis = redis;
  }

  private pairKey(phone: string): string {
    return `anon:pair:${phone}`;
  }

  async startMatch(
    phone: string,
  ): Promise<{ status: 'WAITING' | 'CHATTING'; partnerPhone?: string; session: AnonSessionDto }> {
    const result = await this.store.findOrStartAnonSession(phone);
    if (this.redis) {
      if (result.status === 'WAITING') {
        await this.redis.lrem('anon:queue', 0, phone);
        await this.redis.rpush('anon:queue', phone);
      } else if (result.partnerPhone) {
        await this.redis.lrem('anon:queue', 0, phone);
        await this.redis.lrem('anon:queue', 0, result.partnerPhone);
        await this.redis.hset(this.pairKey(phone), 'partner', result.partnerPhone);
        await this.redis.hset(this.pairKey(result.partnerPhone), 'partner', phone);
      }
    }
    return result;
  }

  async getActiveSession(phone: string): Promise<AnonSessionDto | null> {
    return this.store.getActiveAnonSession(phone);
  }

  async stopMatch(phone: string): Promise<{ ended: boolean; partnerPhone?: string }> {
    const res = await this.store.stopAnonSession(phone);
    if (this.redis) {
      await this.redis.lrem('anon:queue', 0, phone);
      await this.redis.del(this.pairKey(phone));
      if (res.partnerPhone) {
        await this.redis.del(this.pairKey(res.partnerPhone));
      }
    }
    return res;
  }

  async agreeProfileShare(phone: string) {
    return this.store.agreeAnonProfileShare(phone);
  }

  async relayMessage(
    senderPhone: string,
    text: string,
    adapter: MessagingAdapter,
  ): Promise<{ relayed: boolean; partnerPhone?: string }> {
    const active = await this.store.getActiveAnonSession(senderPhone);
    if (!active || active.status !== 'CHATTING') {
      return { relayed: false };
    }
    const partnerPhone =
      active.userAPhone === senderPhone ? active.userBPhone : active.userAPhone;
    if (!partnerPhone) return { relayed: false };

    await this.store.incrementAnonMessageCount(active.id);
    await adapter.sendText(partnerPhone, `💬 *[Anon]*: ${text}`);
    return { relayed: true, partnerPhone };
  }

  async resetAll(): Promise<number> {
    const count = await this.store.resetAllAnonSessions();
    if (this.redis) {
      await this.redis.del('anon:queue');
    }
    return count;
  }
}
