import { PrismaClient } from '@prisma/client';
import type { CommandMetadata } from '@spy/shared';
import type { Redis } from 'ioredis';
import type { AppEnv } from '../config/env.js';
import { MemoryBotStore } from './memory-store.js';
import { PrismaBotStore } from './prisma-store.js';
import type { BotStore } from './types.js';

export * from './types.js';
export { MemoryBotStore } from './memory-store.js';
export { PrismaBotStore } from './prisma-store.js';

export async function createBotStore(
  env: AppEnv,
  redis: Redis | null,
  seedCommands: CommandMetadata[],
): Promise<BotStore> {
  if (env.BOT_STORAGE_MODE !== 'memory' && env.DATABASE_URL) {
    const prisma = new PrismaClient({
      datasourceUrl: env.DATABASE_URL,
      log: ['error'],
    });
    try {
      await prisma.$connect();
      await prisma.$queryRaw`SELECT 1`;
      const store = new PrismaBotStore(prisma, redis);
      await store.initialize(seedCommands);
      return store;
    } catch {
      await prisma.$disconnect().catch(() => {});
      if (env.BOT_STORAGE_MODE === 'postgres') {
        throw new Error('BOT_STORAGE_MODE=postgres requested, but PostgreSQL is unreachable.');
      }
    }
  }

  const memoryStore = new MemoryBotStore({
    botName: env.BOT_NAME,
    prefix: env.BOT_PREFIX,
    graphVersion: env.WHATSAPP_GRAPH_VERSION,
    dryRunMode: env.WHATSAPP_DRY_RUN,
    defaultDailyPoints: 500,
  });
  await memoryStore.initialize(seedCommands);
  return memoryStore;
}
