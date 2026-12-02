import { Redis } from 'ioredis';

export interface RedisConnectionState {
  client: Redis | null;
  connected: boolean;
}

export async function createRedisConnection(redisUrl: string): Promise<RedisConnectionState> {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: () => null,
    connectTimeout: 1500,
  });

  // Prevent unhandled error event crashes if Redis is not started locally
  client.on('error', () => {
    // handled by connection check fallback
  });

  try {
    await client.connect();
    await client.ping();
    return { client, connected: true };
  } catch {
    client.disconnect();
    return { client: null, connected: false };
  }
}
