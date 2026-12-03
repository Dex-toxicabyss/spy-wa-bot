import type { Redis } from 'ioredis';

export interface DuelChallenge {
  challengerPhone: string;
  targetPhone: string;
  wager: number;
  expiresAt: number;
}

export class DuelService {
  private readonly redis: Redis | null;
  private readonly local = new Map<string, DuelChallenge>();

  constructor(redis: Redis | null) {
    this.redis = redis;
  }

  private key(targetPhone: string): string {
    return `duel:challenge:${targetPhone}`;
  }

  async createChallenge(challengerPhone: string, targetPhone: string, wager: number): Promise<DuelChallenge> {
    const challenge: DuelChallenge = {
      challengerPhone,
      targetPhone,
      wager,
      expiresAt: Date.now() + 60_000,
    };
    if (this.redis) {
      await this.redis.set(this.key(targetPhone), JSON.stringify(challenge), 'PX', 60_000);
    } else {
      this.local.set(targetPhone, challenge);
    }
    return challenge;
  }

  async getChallengeForTarget(targetPhone: string): Promise<DuelChallenge | null> {
    if (this.redis) {
      const raw = await this.redis.get(this.key(targetPhone));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DuelChallenge;
      if (parsed.expiresAt < Date.now()) {
        await this.redis.del(this.key(targetPhone));
        return null;
      }
      return parsed;
    }
    const found = this.local.get(targetPhone);
    if (!found) return null;
    if (found.expiresAt < Date.now()) {
      this.local.delete(targetPhone);
      return null;
    }
    return found;
  }

  async consumeChallengeForTarget(targetPhone: string): Promise<DuelChallenge | null> {
    const current = await this.getChallengeForTarget(targetPhone);
    if (!current) return null;
    if (this.redis) {
      await this.redis.del(this.key(targetPhone));
    } else {
      this.local.delete(targetPhone);
    }
    return current;
  }
}
