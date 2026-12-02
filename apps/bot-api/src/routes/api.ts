import {
  BotConfigUpdateSchema,
  BroadcastRequestSchema,
  CommandUpdateSchema,
  SimulatorDispatchSchema,
  UpdateBotUserSchema,
  formatSpyMenu,
} from '@spy/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BaileysAdapter } from '../adapters/baileys.js';
import { BaileysAdapterPlaceholder } from '../adapters/baileys-stub.js';
import { SimulatorAdapter } from '../adapters/simulator.js';
import type { MessagingAdapter } from '../adapters/types.js';
import type { AppEnv } from '../config/env.js';
import type { CommandDispatcher } from '../core/dispatcher.js';
import type { BotStore } from '../store/types.js';
import type { DispatchQueueController } from '../workers/media-worker.js';

export interface ApiRouteDeps {
  env: AppEnv;
  store: BotStore;
  redisConnected: boolean;
  queue: DispatchQueueController;
  dispatcher: CommandDispatcher;
  primaryAdapter: MessagingAdapter;
  baileysAdapter: BaileysAdapter | null;
}

const PairingCodeBodySchema = z.object({
  phoneNumber: z.string().min(8).max(20),
});

export async function registerApiRoutes(app: FastifyInstance, deps: ApiRouteDeps): Promise<void> {
  const baileysPlaceholder = new BaileysAdapterPlaceholder();

  app.get('/api/health', async () => {
    const queueStats = await deps.queue.getStats();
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
      baileysPlugin: deps.baileysAdapter
        ? deps.baileysAdapter.getStatus()
        : baileysPlaceholder.getStatus(),
    };
  });

  app.get('/api/baileys/status', async () => {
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

  app.post('/api/baileys/connect', async () => {
    if (!deps.baileysAdapter) {
      return { ok: false, message: 'Set WHATSAPP_ADAPTER=baileys di .env untuk mengaktifkan Baileys.' };
    }
    void deps.baileysAdapter.connect();
    return { ok: true, status: deps.baileysAdapter.getStatus() };
  });

  app.post('/api/baileys/pairing-code', async (request, reply) => {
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

  app.post('/api/baileys/logout', async () => {
    if (!deps.baileysAdapter) {
      return { ok: true };
    }
    await deps.baileysAdapter.logout();
    return { ok: true, status: deps.baileysAdapter.getStatus() };
  });

  app.get('/api/overview', async () => {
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

  app.get('/api/commands', async () => {
    const commands = await deps.store.listCommands();
    return {
      total: commands.length,
      cloudApiSupported: commands.filter((c) => c.cloudApiSupported).length,
      baileysOnly: commands.filter((c) => !c.cloudApiSupported).length,
      items: commands,
    };
  });

  app.get('/api/commands/menu-preview', async (request) => {
    const query = request.query as { senderName?: string };
    const [config, commands] = await Promise.all([
      deps.store.getConfig(),
      deps.store.listCommands(),
    ]);
    const text = formatSpyMenu({
      botName: config.botName,
      senderName: query.senderName || 'Admin',
      prefix: config.prefix,
      commands,
      onlyEnabled: true,
      onlyCloudApi: config.cloudApiOnlyMenu,
    });
    return {
      prefix: config.prefix,
      activeCount: commands.filter(
        (c) => c.enabled && (!config.cloudApiOnlyMenu || c.cloudApiSupported),
      ).length,
      text,
    };
  });

  app.patch('/api/commands/:name', async (request, reply) => {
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

  app.get('/api/users', async () => {
    const users = await deps.store.listUsers();
    return { total: users.length, items: users };
  });

  app.patch('/api/users/:phone', async (request, reply) => {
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

  app.get('/api/logs', async (request) => {
    const query = request.query as { limit?: string };
    const limit = Math.min(300, Math.max(1, Number.parseInt(query.limit || '100', 10) || 100));
    const logs = await deps.store.listLogs(limit);
    return { total: logs.length, items: logs };
  });

  app.get('/api/sessions', async () => {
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

  app.get('/api/settings', async () => {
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
    const parsed = BotConfigUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid settings update', issues: parsed.error.issues });
    }
    return deps.store.updateConfig(parsed.data);
  });

  app.post('/api/simulator/dispatch', async (request, reply) => {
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

    for (const phone of recipients) {
      await deps.primaryAdapter.sendText(phone, `📢 *Broadcast SPY:*\n${message}`);
    }

    return {
      sentCount: recipients.length,
      recipients,
    };
  });
}
