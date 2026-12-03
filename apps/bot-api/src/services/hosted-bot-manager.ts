import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BaileysStatusDto,
  BotConfigDto,
  BotConfigUpdateDto,
  CreateHostedBotDto,
  HostedBotDetailDto,
  HostedBotPublicDto,
  SimulatorDispatchDto,
  SimulatorDispatchResultDto,
  UpdateHostedBotDto,
} from '@spy/shared';
import { BaileysAdapter } from '../adapters/baileys.js';
import { SimulatorAdapter } from '../adapters/simulator.js';
import type { AppEnv } from '../config/env.js';
import type { CommandDispatcher } from '../core/dispatcher.js';
import { sha256Hex, timingSafeEqualHash } from '../security/auth.js';
import type { BaileysAutomationService } from './baileys-automation-service.js';
import type { BotStore, HostedBotRecord } from '../store/types.js';

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 6) return '***';
  return `${digits.slice(0, 5)}${'*'.repeat(Math.max(3, digits.length - 8))}${digits.slice(-3)}`;
}

async function hasExistingCreds(authDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(authDir, 'creds.json'));
    return true;
  } catch {
    return false;
  }
}

export class HostedBotError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HostedBotError';
    this.statusCode = statusCode;
  }
}

function createBotScopedStore(
  baseStore: BotStore,
  bot: HostedBotRecord,
  getGlobalConfig: () => Promise<BotConfigDto>,
  onUpdateBotMode: (patch: BotConfigUpdateDto) => Promise<HostedBotRecord>,
): BotStore {
  const buildScopedConfig = async (): Promise<BotConfigDto> => {
    const base = await getGlobalConfig();
    return {
      ...base,
      id: `hosted:${bot.id}`,
      botName: bot.botName,
      prefix: bot.prefix,
      mode: bot.mode,
      updatedAt: bot.updatedAt,
    };
  };

  return new Proxy(baseStore, {
    get(target, prop, receiver) {
      if (prop === 'getConfig') {
        return buildScopedConfig;
      }
      if (prop === 'updateConfig') {
        return async (patch: BotConfigUpdateDto): Promise<BotConfigDto> => {
          const updated = await onUpdateBotMode(patch);
          const base = await getGlobalConfig();
          return {
            ...base,
            id: `hosted:${updated.id}`,
            botName: updated.botName,
            prefix: updated.prefix,
            mode: updated.mode,
            updatedAt: updated.updatedAt,
          };
        };
      }
      if (prop === 'appendLog') {
        return (entry: Parameters<BotStore['appendLog']>[0]) =>
          target.appendLog({ ...entry, botId: bot.id });
      }
      if (prop === 'listLogs') {
        return (limit = 100) => target.listLogs(limit, bot.id);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export class HostedBotManager {
  private readonly adapters = new Map<string, BaileysAdapter>();
  private readonly ownerCache = new Map<string, string>();
  private readonly env: AppEnv;
  private readonly store: BotStore;
  private readonly dispatcher: CommandDispatcher;
  private readonly automation?: BaileysAutomationService;

  constructor(opts: {
    env: AppEnv;
    store: BotStore;
    dispatcher: CommandDispatcher;
    automation?: BaileysAutomationService;
  }) {
    this.env = opts.env;
    this.store = opts.store;
    this.dispatcher = opts.dispatcher;
    this.automation = opts.automation;
  }

  private getAuthDir(botId: string): string {
    return path.resolve(this.env.BAILEYS_AUTH_DIR, 'hosted', botId);
  }

  private createAdapterForBot(botId: string): BaileysAdapter {
    const existing = this.adapters.get(botId);
    if (existing) return existing;

    const adapter = new BaileysAdapter({
      authDir: this.getAuthDir(botId),
      adapterMode: 'baileys',
      namespace: botId,
      automation: this.automation,
      ownerNumbers: () => {
        const owner = this.ownerCache.get(botId);
        return owner ? [owner] : [];
      },
      maxUnlinkedQrCycles: 5,
      onMessage: async (ev) => {
        const latestBot = await this.store.getHostedBot(botId);
        if (!latestBot) return;
        this.ownerCache.set(botId, latestBot.ownerPhone);

        const scopedStore = this.buildScopedStore(latestBot);
        await this.dispatcher.dispatchMessage({
          botId: latestBot.id,
          senderPhone: ev.senderPhone,
          senderName: ev.senderName,
          replyJid: ev.replyJid,
          messageText: ev.messageText,
          waMessageId: ev.waMessageId,
          mediaBase64: ev.mediaBase64,
          quotedText: ev.quotedText,
          rawMessage: ev.rawMessage,
          payloadJson: {
            source: 'baileys-hosted',
            botId: latestBot.id,
            isGroup: ev.isGroup,
            replyJid: ev.replyJid,
          },
          adapterOverride: adapter,
          baileysSocket: adapter.getSocket(),
          storeOverride: scopedStore,
          ownerNumbersOverride: [latestBot.ownerPhone],
        });

        await this.store.updateHostedBot(latestBot.id, { messageCountDelta: 1 });
      },
    });

    this.adapters.set(botId, adapter);
    return adapter;
  }

  private buildScopedStore(bot: HostedBotRecord): BotStore {
    return createBotScopedStore(
      this.store,
      bot,
      () => this.store.getConfig(),
      async (patch) => {
        const updated = await this.store.updateHostedBot(bot.id, {
          ...(patch.botName ? { botName: patch.botName } : {}),
          ...(patch.prefix ? { prefix: patch.prefix } : {}),
          ...(patch.mode ? { mode: patch.mode } : {}),
        });
        return updated ?? bot;
      },
    );
  }

  private getAdapterStatus(botId: string): BaileysStatusDto {
    const adapter = this.adapters.get(botId);
    if (!adapter) {
      return {
        adapterMode: 'baileys',
        connectionStatus: 'disconnected',
        qrDataUrl: null,
        connectedUser: null,
        lastError: null,
      };
    }
    return adapter.getStatus();
  }

  private toPublicDto(bot: HostedBotRecord): HostedBotPublicDto {
    const status = this.getAdapterStatus(bot.id);
    return {
      id: bot.id,
      botName: bot.botName,
      prefix: bot.prefix,
      mode: bot.mode,
      ownerPhoneMasked: maskPhone(bot.ownerPhone),
      connectionStatus: status.connectionStatus,
      connectedUser: status.connectedUser,
      messageCount: bot.messageCount,
      createdAt: bot.createdAt,
      updatedAt: bot.updatedAt,
    };
  }

  private async toDetailDto(bot: HostedBotRecord): Promise<HostedBotDetailDto> {
    const status = this.getAdapterStatus(bot.id);
    const recentLogs = await this.store.listLogs(40, bot.id);
    return {
      ...this.toPublicDto(bot),
      ownerPhone: bot.ownerPhone,
      baileysStatus: status,
      recentLogs,
    };
  }

  async initialize(): Promise<void> {
    if (!this.env.MULTI_BOT_ENABLED) return;
    const bots = await this.store.listHostedBots();
    for (const bot of bots) {
      this.ownerCache.set(bot.id, bot.ownerPhone);
      const adapter = this.createAdapterForBot(bot.id);
      if (this.env.NODE_ENV !== 'test' && (await hasExistingCreds(this.getAuthDir(bot.id)))) {
        void adapter.connect();
      }
    }
  }

  async listPublicBots(): Promise<HostedBotPublicDto[]> {
    const bots = await this.store.listHostedBots();
    return bots.map((b) => this.toPublicDto(b));
  }

  async countBots(): Promise<number> {
    const bots = await this.store.listHostedBots();
    return bots.length;
  }

  async authorizeBot(botId: string, token: string, isAdmin: boolean): Promise<HostedBotRecord> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) {
      throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    }
    if (isAdmin) return bot;
    if (!token || !timingSafeEqualHash(token, bot.manageTokenHash)) {
      throw new HostedBotError(401, 'Token kelola bot tidak valid. Masukkan Manage Token milikmu.');
    }
    return bot;
  }

  async createBot(
    input: CreateHostedBotDto,
  ): Promise<{ bot: HostedBotDetailDto; manageToken: string }> {
    if (!this.env.MULTI_BOT_ENABLED) {
      throw new HostedBotError(403, 'Fitur Multi-Bot sedang dinonaktifkan oleh admin.');
    }

    const existing = await this.store.listHostedBots();
    if (existing.length >= this.env.MAX_USER_BOTS) {
      throw new HostedBotError(
        429,
        `Batas maksimal ${this.env.MAX_USER_BOTS} bot aktif di server telah tercapai.`,
      );
    }

    let ownerUser = await this.store.getOrCreateUser(input.ownerPhone, input.botName);
    if (
      ownerUser.premium &&
      ownerUser.premiumExpiredAt &&
      new Date(ownerUser.premiumExpiredAt).getTime() <= Date.now()
    ) {
      ownerUser = (await this.store.updateUser(ownerUser.phone, {
        premium: false,
        vipTier: 'FREE',
        premiumExpiredAt: null,
      })) ?? { ...ownerUser, premium: false, vipTier: 'FREE', premiumExpiredAt: null };
    }

    const ownerBotsCount = existing.filter((b) => b.ownerPhone === input.ownerPhone).length;
    const allowedPerUser = ownerUser.premium
      ? this.env.PREMIUM_MAX_BOTS_PER_USER
      : this.env.FREE_MAX_BOTS_PER_USER;

    if (ownerBotsCount >= allowedPerUser) {
      if (!ownerUser.premium) {
        throw new HostedBotError(
          403,
          `Akun Reguler maksimal ${this.env.FREE_MAX_BOTS_PER_USER} bot per nomor WA. Upgrade ke Premium untuk membuat lebih dari ${this.env.FREE_MAX_BOTS_PER_USER} bot (hingga ${this.env.PREMIUM_MAX_BOTS_PER_USER} bot)!`,
        );
      }
      throw new HostedBotError(
        429,
        `Batas maksimal ${this.env.PREMIUM_MAX_BOTS_PER_USER} bot untuk member Premium telah tercapai.`,
      );
    }

    const manageToken = crypto.randomBytes(24).toString('base64url');
    const created = await this.store.createHostedBot({
      botName: input.botName,
      prefix: input.prefix,
      mode: input.mode,
      ownerPhone: input.ownerPhone,
      manageTokenHash: sha256Hex(manageToken),
    });

    this.ownerCache.set(created.id, created.ownerPhone);
    const adapter = this.createAdapterForBot(created.id);
    if (this.env.NODE_ENV !== 'test') {
      void adapter.connect();
    }

    return {
      bot: await this.toDetailDto(created),
      manageToken,
    };
  }

  async getBotDetail(botId: string): Promise<HostedBotDetailDto> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    this.createAdapterForBot(bot.id);
    return this.toDetailDto(bot);
  }

  async updateBot(botId: string, patch: UpdateHostedBotDto): Promise<HostedBotDetailDto> {
    const updated = await this.store.updateHostedBot(botId, patch);
    if (!updated) throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    return this.toDetailDto(updated);
  }

  async connectBot(botId: string): Promise<BaileysStatusDto> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    const adapter = this.createAdapterForBot(bot.id);
    if (this.env.NODE_ENV !== 'test') {
      void adapter.connect();
    }
    return adapter.getStatus();
  }

  async requestPairingCode(botId: string, phoneNumber: string): Promise<string> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    const adapter = this.createAdapterForBot(bot.id);
    return adapter.requestPairingCode(phoneNumber);
  }

  async logoutBot(botId: string): Promise<BaileysStatusDto> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) throw new HostedBotError(404, 'Bot session tidak ditemukan.');
    const adapter = this.createAdapterForBot(bot.id);
    await adapter.logout();
    return adapter.getStatus();
  }

  async deleteBot(botId: string): Promise<boolean> {
    const adapter = this.adapters.get(botId);
    if (adapter) {
      await adapter.logout().catch(() => adapter.disconnect());
      this.adapters.delete(botId);
    }
    await fs.rm(this.getAuthDir(botId), { recursive: true, force: true }).catch(() => {});
    return this.store.deleteHostedBot(botId);
  }

  async simulateBot(
    botId: string,
    payload: SimulatorDispatchDto,
  ): Promise<SimulatorDispatchResultDto> {
    const bot = await this.store.getHostedBot(botId);
    if (!bot) throw new HostedBotError(404, 'Bot session tidak ditemukan.');

    const simAdapter = new SimulatorAdapter();
    const scopedStore = this.buildScopedStore(bot);
    const outcome = await this.dispatcher.dispatchMessage({
      botId: bot.id,
      senderPhone: payload.senderPhone,
      senderName: payload.senderName,
      messageText: payload.messageText,
      mediaBase64: payload.mediaBase64,
      adapterOverride: simAdapter,
      storeOverride: scopedStore,
      ownerNumbersOverride: [bot.ownerPhone],
    });
    await this.store.updateHostedBot(bot.id, { messageCountDelta: 1 });

    return {
      accepted: true,
      executionStatus: outcome.status,
      latencyMs: outcome.latencyMs,
      commandMatched: outcome.commandMatched,
      cloudApiSupported: outcome.cloudApiSupported,
      outboundMessages: simAdapter.outbound,
      webhookPayloadSample: { source: 'hosted-bot-simulator', botId: bot.id },
      logEntry: outcome.logEntry,
    };
  }

  async shutdown(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      await adapter.disconnect().catch(() => {});
    }
    this.adapters.clear();
  }
}
