import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { BaileysAdapter } from './adapters/baileys.js';
import type { MessagingAdapter } from './adapters/types.js';
import { WhatsAppCloudAdapter } from './adapters/whatsapp-cloud.js';
import { loadEnv, type AppEnv } from './config/env.js';
import { CommandDispatcher } from './core/dispatcher.js';
import { COMMAND_CATALOG } from './core/registry.js';
import { createRedisConnection } from './queue/redis.js';
import { registerApiRoutes } from './routes/api.js';
import { registerWebhookRoutes } from './routes/webhook.js';
import { AnonymousChatService } from './services/anonymous-chat.js';
import { AutoFarmService } from './services/autofarm-service.js';
import { BaileysAutomationService } from './services/baileys-automation-service.js';
import { DuelService } from './services/duel-service.js';
import { GameEngine } from './services/game-engine.js';
import { HostedBotManager } from './services/hosted-bot-manager.js';
import { createBotStore } from './store/index.js';
import { createDownloaderWorkerController } from './workers/downloader-worker.js';
import { createMakerWorkerController } from './workers/maker-worker.js';
import { createDispatchQueue } from './workers/media-worker.js';

export interface BuiltBotApp {
  app: FastifyInstance;
  env: AppEnv;
  shutdown: () => Promise<void>;
}

export async function buildBotApp(overrides?: Partial<AppEnv>): Promise<BuiltBotApp> {
  const env: AppEnv = {
    ...loadEnv(),
    ...overrides,
  };

  const app = Fastify({
    logger: env.NODE_ENV === 'development',
    bodyLimit: 18 * 1024 * 1024,
  });

  app.setReplySerializer((payload) =>
    JSON.stringify(payload, (_key, value) => (typeof value === 'bigint' ? value.toString() : value)),
  );

  await app.register(cors, {
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Key', 'X-Bot-Token'],
  });

  const redisState =
    env.BOT_STORAGE_MODE === 'memory'
      ? { client: null, connected: false }
      : await createRedisConnection(env.REDIS_URL);

  const store = await createBotStore(env, redisState.client, [...COMMAND_CATALOG]);

  const whatsappAdapter = new WhatsAppCloudAdapter({
    graphVersion: env.WHATSAPP_GRAPH_VERSION,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    appSecret: env.WHATSAPP_APP_SECRET,
    dryRun: env.WHATSAPP_DRY_RUN,
  });

  let dispatcher!: CommandDispatcher;
  const automationService = new BaileysAutomationService(redisState.client);
  const baileysEnabled = env.WHATSAPP_ADAPTER === 'baileys' || env.WHATSAPP_ADAPTER === 'both';

  const baileysAdapter = baileysEnabled
    ? new BaileysAdapter({
        authDir: env.BAILEYS_AUTH_DIR,
        adapterMode: env.WHATSAPP_ADAPTER,
        namespace: 'main',
        automation: automationService,
        ownerNumbers: () => env.BOT_OWNER_NUMBERS,
        onMessage: async (ev) => {
          await dispatcher.dispatchMessage({
            senderPhone: ev.senderPhone,
            senderName: ev.senderName,
            replyJid: ev.replyJid,
            messageText: ev.messageText,
            waMessageId: ev.waMessageId,
            mediaBase64: ev.mediaBase64,
            quotedText: ev.quotedText,
            rawMessage: ev.rawMessage,
            payloadJson: { source: 'baileys', isGroup: ev.isGroup, replyJid: ev.replyJid },
            adapterOverride: baileysAdapter ?? undefined,
            baileysSocket: baileysAdapter?.getSocket() ?? null,
          });
        },
      })
    : null;

  const primaryAdapter: MessagingAdapter =
    env.WHATSAPP_ADAPTER === 'baileys' && baileysAdapter ? baileysAdapter : whatsappAdapter;

  const gameEngine = new GameEngine(store, redisState.client);
  const anonService = new AnonymousChatService(store, redisState.client);
  const duelService = new DuelService(redisState.client);
  const autoFarmService = new AutoFarmService(store, redisState.client);
  const downloaderQueue = createDownloaderWorkerController(redisState.client);
  const makerQueue = createMakerWorkerController(redisState.client);

  const queue = createDispatchQueue(
    redisState.client,
    async (job) => {
      await dispatcher.dispatchWebhookPayload(job.payload);
    },
    primaryAdapter,
  );

  dispatcher = new CommandDispatcher(store, primaryAdapter, gameEngine, anonService, queue, env, {
    automation: automationService,
    duelService,
    setAutoFarm: (phone, enabled) => autoFarmService.setEnabled(phone, enabled),
    downloaderQueue,
    makerQueue,
  });
  const hostedBotManager = new HostedBotManager({
    env,
    store,
    dispatcher,
    automation: automationService,
  });
  await hostedBotManager.initialize();

  await registerWebhookRoutes(app, { env, whatsappAdapter, queue });
  await registerApiRoutes(app, {
    env,
    store,
    redisConnected: redisState.connected,
    queue,
    downloaderQueue,
    makerQueue,
    dispatcher,
    primaryAdapter,
    baileysAdapter,
    hostedBotManager,
  });

  // Serve built dashboard SPA in production / unified container deploys
  const dashboardDistDir = path.resolve(import.meta.dirname, '../../dashboard/dist');
  const dashboardIndex = path.join(dashboardDistDir, 'index.html');
  if (env.NODE_ENV !== 'test' && fs.existsSync(dashboardIndex)) {
    await app.register(fastifyStatic, {
      root: dashboardDistDir,
      prefix: '/',
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/webhook/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  if (baileysAdapter && env.NODE_ENV !== 'test') {
    void baileysAdapter.connect();
  }

  const shutdown = async () => {
    await hostedBotManager.shutdown();
    if (baileysAdapter) {
      await baileysAdapter.disconnect();
    }
    await autoFarmService.close();
    automationService.close();
    await downloaderQueue.close();
    await makerQueue.close();
    await queue.close();
    await store.close();
    if (redisState.client) {
      redisState.client.disconnect();
    }
    await app.close();
  };

  return { app, env, shutdown };
}
