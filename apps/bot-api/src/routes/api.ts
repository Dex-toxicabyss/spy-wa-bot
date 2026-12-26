import {
  BotConfigUpdateSchema,
  BroadcastRequestSchema,
  CommandUpdateSchema,
  CreateHostedBotSchema,
  SimulatorDispatchSchema,
  UpdateBotUserSchema,
  UpdateHostedBotSchema,
  formatSpyMenu,
} from '@spy/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BaileysAdapter } from '../adapters/baileys.js';
import { BaileysAdapterPlaceholder } from '../adapters/baileys-stub.js';
import { SimulatorAdapter } from '../adapters/simulator.js';
import type { MessagingAdapter } from '../adapters/types.js';
import type { AppEnv } from '../config/env.js';
import type {
  DownloaderQueueController,
  MakerQueueController,
} from '../commands/context.js';
import type { CommandDispatcher } from '../core/dispatcher.js';
import { formatWibTime, spyCard } from '../core/formatter.js';
import {
  extractBotToken,
  requireAdmin,
  resolveAuthSession,
  timingSafeEqualText,
} from '../security/auth.js';
import { HostedBotError, type HostedBotManager } from '../services/hosted-bot-manager.js';
import type { BotStore } from '../store/types.js';
import type { DispatchQueueController } from '../workers/media-worker.js';

export interface ApiRouteDeps {
  env: AppEnv;
  store: BotStore;
  redisConnected: boolean;
  queue: DispatchQueueController;
  downloaderQueue?: DownloaderQueueController;
  makerQueue?: MakerQueueController;
  dispatcher: CommandDispatcher;
  primaryAdapter: MessagingAdapter;
  baileysAdapter: BaileysAdapter | null;
  hostedBotManager: HostedBotManager;
}

const PairingCodeBodySchema = z.object({
  phoneNumber: z.string().min(8).max(20),
});

const AdminVerifyBodySchema = z.object({
  key: z.string().min(1),
});

export async function registerApiRoutes(app: FastifyInstance, deps: ApiRouteDeps): Promise<void> {
  const baileysPlaceholder = new BaileysAdapterPlaceholder();

  async function withHostedBotAuth<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    botId: string,
    fn: () => Promise<T>,
  ): Promise<T | void> {
    try {
      const auth = resolveAuthSession(deps.env, request, 0);
      await deps.hostedBotManager.authorizeBot(botId, extractBotToken(request), auth.isAdmin);
      return await fn();
    } catch (err) {
      if (err instanceof HostedBotError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  }

  // Public health check (sanitized: never leaks QR code or admin secrets)
  app.get('/api/health', async (request) => {
    const [queueStats, activeUserBots] = await Promise.all([
      deps.queue.getStats(),
      deps.hostedBotManager.countBots(),
    ]);
    const auth = resolveAuthSession(deps.env, request, activeUserBots);
    const baileysStatus = deps.baileysAdapter
      ? deps.baileysAdapter.getStatus()
      : {
          adapterMode: deps.env.WHATSAPP_ADAPTER,
          connectionStatus: 'disabled' as const,
          qrDataUrl: null,
          connectedUser: null,
          lastError: null,
        };

    return {
      status: 'ok',
      service: '@spy/bot-api',
      storageMode: deps.store.mode,
      redisConnected: deps.redisConnected,
      queueMode: queueStats.mode,
      activeAdapter: deps.primaryAdapter.channel,
      graphVersion: deps.env.WHATSAPP_GRAPH_VERSION,
      dryRunMode: deps.env.WHATSAPP_DRY_RUN,
      uptimeSeconds: Math.floor(process.uptime()),
      auth,
      baileysPlugin: auth.isAdmin
        ? baileysStatus
        : {
            adapterMode: baileysStatus.adapterMode,
            connectionStatus: baileysStatus.connectionStatus,
            qrDataUrl: null,
            connectedUser: null,
            lastError: null,
          },
    };
  });

  // Public auth status & verification endpoints
  app.get('/api/auth/session', async (request) => {
    const count = await deps.hostedBotManager.countBots();
    return resolveAuthSession(deps.env, request, count);
  });

  app.post('/api/auth/verify', async (request, reply) => {
    const count = await deps.hostedBotManager.countBots();
    const current = resolveAuthSession(deps.env, undefined, count);
    if (!current.authRequired) {
      return { ok: true, ...current, isAdmin: true };
    }
    if (!current.adminKeyConfigured) {
      return reply.code(403).send({
        error: 'ADMIN_API_KEY belum diset di environment server (Railway Variables).',
      });
    }
    const parsed = AdminVerifyBodySchema.safeParse(request.body);
    if (!parsed.success || !timingSafeEqualText(parsed.data.key.trim(), deps.env.ADMIN_API_KEY.trim())) {
      return reply.code(401).send({ error: 'Password / Admin Key salah.' });
    }
    return {
      ok: true,
      ...current,
      isAdmin: true,
    };
  });

  // Public 470-Command showcase & live menu box preview (Opsi 3)
  app.get('/api/commands', async () => {
    const [commands, config] = await Promise.all([
      deps.store.listCommands(),
      deps.store.getConfig(),
    ]);
    return {
      total: commands.length,
      activePrefix: config.prefix,
      cloudApiSupported: commands.filter((c) => c.cloudApiSupported).length,
      baileysOnly: commands.filter((c) => !c.cloudApiSupported).length,
      items: commands,
    };
  });

  app.get('/api/commands/menu-preview', async (request) => {
    const query = request.query as { senderName?: string; prefix?: string; botName?: string };
    const [config, commands] = await Promise.all([
      deps.store.getConfig(),
      deps.store.listCommands(),
    ]);
    const customPrefix = query.prefix?.trim().slice(0, 2) || config.prefix;
    const customBotName = query.botName?.trim().slice(0, 32) || config.botName;
    const text = formatSpyMenu({
      botName: customBotName,
      senderName: query.senderName || 'Visitor',
      prefix: customPrefix,
      commands,
      onlyEnabled: true,
      onlyCloudApi: config.cloudApiOnlyMenu,
    });
    return {
      prefix: customPrefix,
      activeCount: commands.filter(
        (c) => c.enabled && (!config.cloudApiOnlyMenu || c.cloudApiSupported),
      ).length,
      text,
    };
  });

  // Public Multi-Bot Studio & per-bot token-isolated controls
  app.get('/api/bots', async () => {
    const items = await deps.hostedBotManager.listPublicBots();
    return {
      enabled: deps.env.MULTI_BOT_ENABLED,
      maxUserBots: deps.env.MAX_USER_BOTS,
      freeMaxBotsPerUser: deps.env.FREE_MAX_BOTS_PER_USER,
      premiumMaxBotsPerUser: deps.env.PREMIUM_MAX_BOTS_PER_USER,
      total: items.length,
      items,
    };
  });

  // Public read-only RPG Economy, Active Guilds & Queue telemetry (phones masked)
  app.get('/api/rpg/overview', async () => {
    const emptyCounter = {
      waiting: 0,
      active: 0,
      completed: 0,
      failed: 0,
      mode: 'in-process' as const,
    };
    const [mediaQueue, downloadQueue, makerQueue] = await Promise.all([
      deps.queue.getStats(),
      deps.downloaderQueue ? deps.downloaderQueue.getStats() : Promise.resolve(emptyCounter),
      deps.makerQueue ? deps.makerQueue.getStats() : Promise.resolve(emptyCounter),
    ]);
    return deps.store.getRpgOverview({
      mediaQueue,
      downloadQueue,
      makerQueue,
    });
  });

  app.post('/api/bots', async (request, reply) => {
    const parsed = CreateHostedBotSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Data bot tidak valid', issues: parsed.error.issues });
    }
    try {
      const created = await deps.hostedBotManager.createBot(parsed.data);
      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof HostedBotError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get('/api/bots/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    return withHostedBotAuth(request, reply, id, () => deps.hostedBotManager.getBotDetail(id));
  });

  app.patch('/api/bots/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateHostedBotSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Update bot tidak valid', issues: parsed.error.issues });
    }
    return withHostedBotAuth(request, reply, id, () =>
      deps.hostedBotManager.updateBot(id, parsed.data),
    );
  });

  app.post('/api/bots/:id/connect', async (request, reply) => {
    const { id } = request.params as { id: string };
    return withHostedBotAuth(request, reply, id, async () => ({
      ok: true,
      status: await deps.hostedBotManager.connectBot(id),
    }));
  });

  app.post('/api/bots/:id/pairing-code', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = PairingCodeBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Nomor HP tidak valid', issues: parsed.error.issues });
    }
    return withHostedBotAuth(request, reply, id, async () => ({
      code: await deps.hostedBotManager.requestPairingCode(id, parsed.data.phoneNumber),
    }));
  });

  app.post('/api/bots/:id/logout', async (request, reply) => {
    const { id } = request.params as { id: string };
    return withHostedBotAuth(request, reply, id, async () => ({
      ok: true,
      status: await deps.hostedBotManager.logoutBot(id),
    }));
  });

  app.delete('/api/bots/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    return withHostedBotAuth(request, reply, id, async () => ({
      ok: await deps.hostedBotManager.deleteBot(id),
    }));
  });

  app.post('/api/bots/:id/simulate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = SimulatorDispatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid simulator payload', issues: parsed.error.issues });
    }
    return withHostedBotAuth(request, reply, id, () =>
      deps.hostedBotManager.simulateBot(id, parsed.data),
    );
  });

  // Strict Admin-Only routes (protected by ADMIN_API_KEY)
  app.get('/api/baileys/status', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    if (!deps.baileysAdapter) {
      return {
        adapterMode: deps.env.WHATSAPP_ADAPTER,
        connectionStatus: 'disabled',
        qrDataUrl: null,
        connectedUser: null,
        lastError: null,
      };
    }
    return deps.baileysAdapter.getStatus();
  });

  app.post('/api/baileys/connect', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    if (!deps.baileysAdapter) {
      return { ok: false, message: 'Set WHATSAPP_ADAPTER=baileys di .env untuk mengaktifkan Baileys.' };
    }
    void deps.baileysAdapter.connect();
    return { ok: true, status: deps.baileysAdapter.getStatus() };
  });

  app.post('/api/baileys/pairing-code', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    if (!deps.baileysAdapter) {
      return reply.code(400).send({ error: 'Baileys adapter is disabled.' });
    }
    const parsed = PairingCodeBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Nomor HP tidak valid', issues: parsed.error.issues });
    }
    const code = await deps.baileysAdapter.requestPairingCode(parsed.data.phoneNumber);
    return { code };
  });

  app.post('/api/baileys/logout', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    if (!deps.baileysAdapter) {
      return { ok: true };
    }
    await deps.baileysAdapter.logout();
    return { ok: true, status: deps.baileysAdapter.getStatus() };
  });

  app.get('/api/overview', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const [config, queueStats] = await Promise.all([
      deps.store.getConfig(),
      deps.queue.getStats(),
    ]);
    return deps.store.getOverview(
      {
        status: 'healthy',
        storageMode: deps.store.mode,
        redisConnected: deps.redisConnected,
        queueMode: queueStats.mode,
        graphVersion: config.graphVersion,
        dryRunMode: config.dryRunMode,
        uptimeSeconds: Math.floor(process.uptime()),
      },
      queueStats,
    );
  });

  app.patch('/api/commands/:name', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const { name } = request.params as { name: string };
    const parsed = CommandUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid command update payload', issues: parsed.error.issues });
    }
    const updated = await deps.store.updateCommand(name, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: `Command "${name}" not found` });
    }
    return updated;
  });

  app.get('/api/users', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const users = await deps.store.listUsers();
    return { total: users.length, items: users };
  });

  app.patch('/api/users/:phone', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const { phone } = request.params as { phone: string };
    const parsed = UpdateBotUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid user update payload', issues: parsed.error.issues });
    }
    const updated = await deps.store.updateUser(phone, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: `User "${phone}" not found` });
    }
    return updated;
  });

  app.get('/api/logs', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const query = request.query as { limit?: string };
    const limit = Math.min(300, Math.max(1, Number.parseInt(query.limit || '100', 10) || 100));
    const logs = await deps.store.listLogs(limit);
    return { total: logs.length, items: logs };
  });

  app.get('/api/sessions', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const [anonSessions, redeemCodes, autoRespon, activeGames, queueStats] = await Promise.all([
      deps.store.listAnonSessions(),
      deps.store.listRedeemCodes(),
      deps.store.listAutoRespon(),
      deps.store.countActiveGames(),
      deps.queue.getStats(),
    ]);
    return {
      activeGames,
      anonSessions,
      redeemCodes,
      autoRespon,
      queueStats,
    };
  });

  app.get('/api/settings', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const [config, queueStats] = await Promise.all([
      deps.store.getConfig(),
      deps.queue.getStats(),
    ]);
    return {
      config,
      queueStats,
      adapter: {
        active: deps.primaryAdapter.channel,
        graphVersion: deps.env.WHATSAPP_GRAPH_VERSION,
        phoneNumberIdConfigured: Boolean(
          deps.env.WHATSAPP_PHONE_NUMBER_ID &&
            deps.env.WHATSAPP_PHONE_NUMBER_ID !== 'your_phone_number_id',
        ),
        accessTokenConfigured: Boolean(
          deps.env.WHATSAPP_ACCESS_TOKEN &&
            deps.env.WHATSAPP_ACCESS_TOKEN !== 'your_meta_permanent_or_system_token',
        ),
        appSecretConfigured: Boolean(
          deps.env.WHATSAPP_APP_SECRET && deps.env.WHATSAPP_APP_SECRET !== 'your_meta_app_secret',
        ),
        baileysPlugin: deps.baileysAdapter
          ? {
              connected: deps.baileysAdapter.getStatus().connectionStatus === 'connected',
              adapter: 'baileys',
              note: 'Baileys WebSocket Multi-Device adapter aktif dan siap scan QR.',
              unlockedCategories: ['GROUP', 'STATUS_SELF_BOT'],
            }
          : baileysPlaceholder.getStatus(),
      },
    };
  });

  app.patch('/api/settings', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const parsed = BotConfigUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid settings update', issues: parsed.error.issues });
    }
    return deps.store.updateConfig(parsed.data);
  });

  app.post('/api/simulator/dispatch', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const parsed = SimulatorDispatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid simulator payload', issues: parsed.error.issues });
    }

    const simAdapter = new SimulatorAdapter();
    const data = parsed.data;
    const sampleWebhookPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'simulator-entry',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '6281100000000',
                  phone_number_id: deps.env.WHATSAPP_PHONE_NUMBER_ID,
                },
                contacts: [
                  {
                    profile: { name: data.senderName },
                    wa_id: data.senderPhone,
                  },
                ],
                messages: [
                  {
                    from: data.senderPhone,
                    id: `wamid.sim.${Date.now()}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: data.messageType,
                    ...(data.messageType === 'text'
                      ? { text: { body: data.messageText } }
                      : { image: { id: 'sim_img', caption: data.messageText } }),
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const outcome = await deps.dispatcher.dispatchMessage({
      senderPhone: data.senderPhone,
      senderName: data.senderName,
      messageText: data.messageText,
      mediaBase64: data.mediaBase64,
      payloadJson: sampleWebhookPayload,
      adapterOverride: simAdapter,
    });

    return {
      accepted: true,
      executionStatus: outcome.status,
      latencyMs: outcome.latencyMs,
      commandMatched: outcome.commandMatched,
      cloudApiSupported: outcome.cloudApiSupported,
      outboundMessages: simAdapter.outbound,
      webhookPayloadSample: sampleWebhookPayload,
      logEntry: outcome.logEntry,
    };
  });

  app.post('/api/broadcast', async (request, reply) => {
    if (!requireAdmin(deps.env, request, reply)) return;
    const parsed = BroadcastRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid broadcast payload', issues: parsed.error.issues });
    }
    const { message, targetFilter, specificPhones } = parsed.data;
    const users = await deps.store.listUsers();
    const recipients = specificPhones?.length
      ? specificPhones
      : users
          .filter((u) => {
            if (u.banned) return false;
            if (targetFilter === 'registered') return u.registered;
            if (targetFilter === 'premium') return u.premium;
            return true;
          })
          .map((u) => u.phone);

    const config = await deps.store.getConfig();
    const formattedBroadcast = spyCard({
      title: `PENGUMUMAN ${config.botName}`,
      badge: 'RESMI',
      sections: [
        {
          lines: [
            message,
            `• Dikirim: ${formatWibTime(new Date(), 'datetime')}`,
          ],
        },
      ],
      footer: `Pesan resmi dari Dashboard Admin ${config.botName}.`,
    });
    for (const phone of recipients) {
      await deps.primaryAdapter.sendText(phone, formattedBroadcast);
    }

    return {
      sentCount: recipients.length,
      recipients,
    };
  });
}
