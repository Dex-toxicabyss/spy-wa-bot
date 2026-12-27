import crypto from 'node:crypto';
import {
  type AnonSessionDto,
  type AutoResponDto,
  type BotConfigDto,
  type BotConfigUpdateDto,
  COMMAND_CATEGORIES,
  type CommandMetadata,
  type CommandUpdateDto,
  type ConfessTicketDto,
  type DashboardOverviewDto,
  type GuildSummaryDto,
  type InventoryItemDto,
  type MessageLogDto,
  type QueueStatsDto,
  type RedeemCodeDto,
  type RpgDashboardOverviewDto,
  type UserPetDto,
  type VipTier,
} from '@spy/shared';
import {
  computeLevelFromExp,
  inferItemRarity,
  maskPhoneNumber,
  resolveVipPatch,
} from './helpers.js';
import { autoResponKey } from './auto-respon-key.js';
import { bestResponseKeyword } from './response-keyword-match.js';
import type {
  ActiveGameState,
  BotStore,
  BotUserMutation,
  BotUserRecord,
  HostedBotCreateInput,
  HostedBotRecord,
  HostedBotUpdateInput,
  RedeemResult,
} from './types.js';

export class MemoryBotStore implements BotStore {
  readonly mode = 'memory' as const;

  private config: BotConfigDto;
  private commands = new Map<string, CommandMetadata>();
  private aliasIndex = new Map<string, string>();
  private users = new Map<string, BotUserRecord>();
  private redeemCodes = new Map<string, RedeemCodeDto & { usedByPhones: string[] }>();
  private autoResponMap = new Map<string, AutoResponDto>();
  private logs: MessageLogDto[] = [];
  private cooldowns = new Map<string, number>();
  private activeGames = new Map<string, ActiveGameState>();
  private anonSessions = new Map<string, AnonSessionDto & { consentedPhones: Set<string> }>();
  private hostedBots = new Map<string, HostedBotRecord>();
  private pets = new Map<string, UserPetDto>();
  private guilds = new Map<string, GuildSummaryDto & { leaderPhone: string; memberPhones: Set<string> }>();
  private confessTickets: ConfessTicketDto[] = [];
  private phoneLocks = new Map<string, Promise<unknown>>();

  constructor(initialConfig?: Partial<BotConfigDto>) {
    this.config = {
      id: 'default',
      botName: initialConfig?.botName ?? 'SPY',
      prefix: initialConfig?.prefix ?? '!',
      mode: initialConfig?.mode ?? 'public',
      maintenanceMode: initialConfig?.maintenanceMode ?? false,
      defaultDailyPoints: initialConfig?.defaultDailyPoints ?? 500,
      defaultDailyLimit: initialConfig?.defaultDailyLimit ?? 25,
      cloudApiOnlyMenu: initialConfig?.cloudApiOnlyMenu ?? false,
      autoReadMessages: initialConfig?.autoReadMessages ?? true,
      graphVersion: initialConfig?.graphVersion ?? 'v21.0',
      dryRunMode: initialConfig?.dryRunMode ?? true,
      updatedAt: new Date().toISOString(),
    };
  }

  async initialize(seedCommands: CommandMetadata[]): Promise<void> {
    this.commands.clear();
    this.aliasIndex.clear();
    for (const cmd of seedCommands) {
      this.commands.set(cmd.name, { ...cmd });
      this.aliasIndex.set(cmd.name, cmd.name);
      for (const alias of cmd.aliases) {
        if (!this.aliasIndex.has(alias)) {
          this.aliasIndex.set(alias, cmd.name);
        }
      }
    }

    if (this.users.size === 0) {
      this.seedDemoState();
    }
  }

  private seedDemoState(): void {
    const now = Date.now();
    const demoUsers: Array<Partial<BotUserRecord> & { phone: string; pushName: string }> = [
      {
        phone: '6281234567890',
        pushName: 'Raffa (Owner)',
        registered: true,
        premium: true,
        gender: 'male',
        level: 28,
        exp: 14200,
        points: 48500,
        bankBalance: 120000,
        limitRemaining: 999,
        commandCount: 412,
        inventory: { pickaxe: 2, fishing_rod: 1, diamond: 5, coffee: 3 },
      },
      {
        phone: '6285711223344',
        pushName: 'Nadia Putri',
        registered: true,
        premium: true,
        gender: 'female',
        level: 19,
        exp: 6450,
        points: 19200,
        bankBalance: 45000,
        limitRemaining: 84,
        commandCount: 238,
        inventory: { fishing_rod: 1, iron_ore: 12, lucky_charm: 1 },
      },
      {
        phone: '6287899887766',
        pushName: 'Bagas Pratama',
        registered: true,
        premium: false,
        gender: 'male',
        level: 11,
        exp: 2850,
        points: 6340,
        bankBalance: 12000,
        limitRemaining: 18,
        commandCount: 109,
        inventory: { pickaxe: 1, potion: 4 },
      },
      {
        phone: '6289655443322',
        pushName: 'Sinta Wijaya',
        registered: true,
        premium: false,
        gender: 'female',
        level: 8,
        exp: 1720,
        points: 4100,
        bankBalance: 5500,
        limitRemaining: 22,
        commandCount: 67,
        inventory: { coffee: 2 },
      },
      {
        phone: '6281900112233',
        pushName: 'SpamBotTest',
        registered: false,
        premium: false,
        banned: true,
        banReason: 'Automated rate limit abuse',
        level: 2,
        exp: 180,
        points: 200,
        bankBalance: 0,
        limitRemaining: 0,
        commandCount: 14,
      },
    ];

    for (const [idx, u] of demoUsers.entries()) {
      const createdAt = new Date(now - (14 - idx * 2) * 86_400_000).toISOString();
      const lastActiveAt = new Date(now - idx * 3_600_000).toISOString();
      this.users.set(u.phone, {
        id: crypto.randomUUID(),
        phone: u.phone,
        pushName: u.pushName,
        registered: u.registered ?? false,
        premium: u.premium ?? false,
        vipTier: u.premium ? (idx === 0 ? 'ULTIMATE' : 'PRO') : 'FREE',
        premiumExpiredAt: u.premium ? new Date(now + 30 * 86_400_000).toISOString() : null,
        banned: u.banned ?? false,
        banReason: u.banReason ?? null,
        hideLeaderboard: false,
        confessBlocked: false,
        gender: u.gender ?? 'any',
        level: u.level ?? 1,
        exp: u.exp ?? 0,
        points: u.points ?? 500,
        bankBalance: u.bankBalance ?? 0,
        energy: 100,
        maxEnergy: 100,
        lastEnergyAt: new Date(now).toISOString(),
        lastWorkAt: null,
        guildId: null,
        limitRemaining: u.limitRemaining ?? 25,
        inventory: u.inventory ?? {},
        stickerPack: 'SPY WA Bot',
        stickerAuthor: 'SPY Official',
        commandCount: u.commandCount ?? 0,
        lastDailyAt: new Date(now - 7_200_000).toISOString(),
        lastWeeklyAt: null,
        lastMonthlyAt: null,
        lastActiveAt,
        createdAt,
      });
    }

    this.redeemCodes.set('SPYLAUNCH2026', {
      code: 'SPYLAUNCH2026',
      rewardPoints: 1000,
      rewardLimit: 15,
      rewardPremiumDays: 3,
      maxUses: 100,
      usedCount: 2,
      usedByPhones: [],
      expiresAt: new Date(now + 90 * 86_400_000).toISOString(),
      createdAt: new Date(now - 86_400_000).toISOString(),
    });

    this.autoResponMap.set('halo spy', {
      keyword: 'halo spy',
      reply: `Halo! Ketik *{prefix}menu* untuk melihat seluruh ${this.commands.size} perintah SPY WA Bot.`,
      createdBy: '6281234567890',
      createdAt: new Date(now - 86_400_000).toISOString(),
    });

    const sampleEvents: Array<{
      phone: string;
      name: string;
      text: string;
      cmd: string | null;
      cat: MessageLogDto['category'];
      status: MessageLogDto['status'];
      latency: number;
      preview: string;
      minsAgo: number;
    }> = [
      {
        phone: '6281234567890',
        name: 'Raffa (Owner)',
        text: '!menu',
        cmd: 'menu',
        cat: 'MAIN',
        status: 'SUCCESS',
        latency: 14,
        preview: `╭───「 SPY 」 • Total: ${this.commands.size} Commands`,
        minsAgo: 4,
      },
      {
        phone: '6285711223344',
        name: 'Nadia Putri',
        text: '!brat deploy jumat',
        cmd: 'brat',
        cat: 'STICKER',
        status: 'SUCCESS',
        latency: 64,
        preview: 'WebP sticker 512x512 uploaded & sent via Graph API v21.0',
        minsAgo: 9,
      },
      {
        phone: '6287899887766',
        name: 'Bagas Pratama',
        text: '!daily',
        cmd: 'daily',
        cat: 'USER',
        status: 'SUCCESS',
        latency: 11,
        preview: '+500 Points & +25 Limit diklaim!',
        minsAgo: 15,
      },
      {
        phone: '6287899887766',
        name: 'Bagas Pratama',
        text: '!kick @6289655443322',
        cmd: 'kick',
        cat: 'GROUP',
        status: 'ADAPTER_UNSUPPORTED',
        latency: 4,
        preview: 'Command !kick membutuhkan Baileys Adapter (tidak tersedia di Meta Cloud API).',
        minsAgo: 22,
      },
      {
        phone: '6289655443322',
        name: 'Sinta Wijaya',
        text: '!tebakkata',
        cmd: 'tebakkata',
        cat: 'GAME',
        status: 'SUCCESS',
        latency: 9,
        preview: 'Sesi Tebak Kata dimulai (TTL 90s, Reward: 180 Points)',
        minsAgo: 31,
      },
      {
        phone: '6285711223344',
        name: 'Nadia Putri',
        text: '!weton 1945-08-17',
        cmd: 'weton',
        cat: 'RAMALAN',
        status: 'SUCCESS',
        latency: 5,
        preview: 'Jumat Legi • Neptu 11 (Jumat 6 + Legi 5)',
        minsAgo: 41,
      },
      {
        phone: '6285711223344',
        name: 'Nadia Putri',
        text: '!qr https://spybot.dev',
        cmd: 'qr',
        cat: 'TOOLS',
        status: 'SUCCESS',
        latency: 38,
        preview: 'QR Code PNG generated & delivered via Graph API v21.0',
        minsAgo: 47,
      },
      {
        phone: '6281900112233',
        name: 'SpamBotTest',
        text: '!daily',
        cmd: 'daily',
        cat: 'USER',
        status: 'BANNED',
        latency: 2,
        preview: 'User is banned: Automated rate limit abuse',
        minsAgo: 63,
      },
    ];

    for (const ev of sampleEvents) {
      this.logs.push({
        id: crypto.randomUUID(),
        waMessageId: `wamid.seed.${crypto.randomBytes(6).toString('hex')}`,
        direction: 'INBOUND',
        senderPhone: ev.phone,
        senderName: ev.name,
        rawText: ev.text,
        commandName: ev.cmd,
        category: ev.cat,
        adapterUsed: 'whatsapp-cloud',
        status: ev.status,
        latencyMs: ev.latency,
        responsePreview: ev.preview,
        payloadJson: {
          object: 'whatsapp_business_account',
          entry: [{ id: 'seed', changes: [{ field: 'messages', value: { text: ev.text } }] }],
        },
        createdAt: new Date(now - ev.minsAgo * 60_000).toISOString(),
      });

      if (ev.cmd) {
        const target = this.commands.get(ev.cmd);
        if (target) target.usageCount += 12;
      }
    }
  }

  async getConfig(): Promise<BotConfigDto> {
    return { ...this.config };
  }

  async updateConfig(patch: BotConfigUpdateDto): Promise<BotConfigDto> {
    this.config = {
      ...this.config,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.config };
  }

  async listCommands(): Promise<CommandMetadata[]> {
    return Array.from(this.commands.values()).map((c) => ({ ...c }));
  }

  async getCommand(nameOrAlias: string): Promise<CommandMetadata | null> {
    const key = nameOrAlias.toLowerCase();
    const resolved = this.aliasIndex.get(key);
    if (!resolved) return null;
    const found = this.commands.get(resolved);
    return found ? { ...found } : null;
  }

  async updateCommand(name: string, patch: CommandUpdateDto): Promise<CommandMetadata | null> {
    const found = this.commands.get(name.toLowerCase());
    if (!found) return null;
    const updated: CommandMetadata = {
      ...found,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.cooldownSeconds !== undefined ? { cooldownSeconds: patch.cooldownSeconds } : {}),
      ...(patch.limitCost !== undefined ? { limitCost: patch.limitCost } : {}),
      ...(patch.coinCost !== undefined ? { coinCost: patch.coinCost } : {}),
      ...(patch.accessLevel !== undefined ? { accessLevel: patch.accessLevel } : {}),
    };
    this.commands.set(updated.name, updated);
    return { ...updated };
  }

  async incrementCommandUsage(name: string): Promise<void> {
    const found = this.commands.get(name.toLowerCase());
    if (found) found.usageCount += 1;
  }

  async listUsers(): Promise<BotUserRecord[]> {
    return Array.from(this.users.values())
      .map((u) => ({ ...u, inventory: { ...u.inventory } }))
      .sort((a, b) => b.points + b.bankBalance - (a.points + a.bankBalance));
  }

  async getUserByPhone(phone: string): Promise<BotUserRecord | null> {
    const found = this.users.get(phone);
    return found ? { ...found, inventory: { ...found.inventory } } : null;
  }

  private async withUserLocks<T>(phones: string[], fn: () => Promise<T>): Promise<T> {
    const keys = [...new Set(phones)].sort();
    const waitAll = keys.map((k) => this.phoneLocks.get(k) ?? Promise.resolve());
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const combined = Promise.all(waitAll).then(() => gate);
    for (const k of keys) {
      this.phoneLocks.set(k, combined);
    }
    try {
      await Promise.all(waitAll);
      return await fn();
    } finally {
      release();
    }
  }

  async getOrCreateUser(phone: string, pushName = 'User'): Promise<BotUserRecord> {
    const existing = this.users.get(phone);
    if (existing) {
      existing.pushName = pushName || existing.pushName;
      existing.lastActiveAt = new Date().toISOString();
      return { ...existing, inventory: { ...existing.inventory } };
    }
    const nowIso = new Date().toISOString();
    const created: BotUserRecord = {
      id: crypto.randomUUID(),
      phone,
      pushName,
      registered: false,
      premium: false,
      vipTier: 'FREE',
      premiumExpiredAt: null,
      banned: false,
      banReason: null,
      hideLeaderboard: false,
      confessBlocked: false,
      gender: 'any',
      level: 1,
      exp: 0,
      points: this.config.defaultDailyPoints,
      bankBalance: 0,
      energy: 100,
      maxEnergy: 100,
      lastEnergyAt: nowIso,
      lastWorkAt: null,
      guildId: null,
      limitRemaining: this.config.defaultDailyLimit,
      inventory: {},
      stickerPack: 'SPY WA Bot',
      stickerAuthor: 'SPY Official',
      commandCount: 0,
      lastDailyAt: null,
      lastWeeklyAt: null,
      lastMonthlyAt: null,
      lastActiveAt: nowIso,
      createdAt: nowIso,
    };
    this.users.set(phone, created);
    return { ...created, inventory: {} };
  }

  async updateUser(phone: string, patch: BotUserMutation): Promise<BotUserRecord | null> {
    const existing = this.users.get(phone);
    if (!existing) return null;

    const nextPoints =
      patch.points !== undefined
        ? Math.max(0, patch.points)
        : patch.pointsDelta !== undefined
          ? Math.max(0, existing.points + patch.pointsDelta)
          : existing.points;

    const nextExp =
      patch.exp !== undefined
        ? Math.max(0, patch.exp)
        : patch.expDelta !== undefined
          ? Math.max(0, existing.exp + patch.expDelta)
          : existing.exp;
    const computedLevel = patch.level ?? computeLevelFromExp(nextExp);
    const resolvedVip = resolveVipPatch(patch, existing.premium, existing.vipTier);

    const updated: BotUserRecord = {
      ...existing,
      pushName: patch.pushName ?? existing.pushName,
      registered: patch.registered ?? existing.registered,
      premium: resolvedVip.premium,
      vipTier: resolvedVip.vipTier,
      premiumExpiredAt:
        patch.premiumExpiredAt !== undefined ? patch.premiumExpiredAt : existing.premiumExpiredAt,
      banned: patch.banned ?? existing.banned,
      banReason: patch.banReason !== undefined ? patch.banReason : existing.banReason,
      hideLeaderboard: patch.hideLeaderboard ?? existing.hideLeaderboard,
      confessBlocked: patch.confessBlocked ?? existing.confessBlocked,
      gender: patch.gender ?? existing.gender,
      points: nextPoints,
      bankBalance:
        patch.bankBalance !== undefined ? Math.max(0, patch.bankBalance) : existing.bankBalance,
      energy:
        patch.energy !== undefined
          ? Math.max(0, Math.min(patch.maxEnergy ?? existing.maxEnergy, patch.energy))
          : existing.energy,
      maxEnergy: patch.maxEnergy ?? existing.maxEnergy,
      lastEnergyAt: patch.lastEnergyAt ?? existing.lastEnergyAt,
      lastWorkAt: patch.lastWorkAt !== undefined ? patch.lastWorkAt : existing.lastWorkAt,
      guildId: patch.guildId !== undefined ? patch.guildId : existing.guildId,
      limitRemaining:
        patch.limitRemaining !== undefined
          ? Math.max(0, patch.limitRemaining)
          : existing.limitRemaining,
      exp: nextExp,
      level: computedLevel,
      inventory: patch.inventory ?? existing.inventory,
      stickerPack: patch.stickerPack ?? existing.stickerPack,
      stickerAuthor: patch.stickerAuthor ?? existing.stickerAuthor,
      lastDailyAt: patch.lastDailyAt !== undefined ? patch.lastDailyAt : existing.lastDailyAt,
      lastWeeklyAt: patch.lastWeeklyAt !== undefined ? patch.lastWeeklyAt : existing.lastWeeklyAt,
      lastMonthlyAt:
        patch.lastMonthlyAt !== undefined ? patch.lastMonthlyAt : existing.lastMonthlyAt,
      commandCount: existing.commandCount + (patch.commandCountDelta ?? 0),
      lastActiveAt: new Date().toISOString(),
    };

    this.users.set(phone, updated);
    return { ...updated, inventory: { ...updated.inventory } };
  }

  async resetAllLimits(limitValue: number): Promise<number> {
    let count = 0;
    for (const [phone, u] of this.users.entries()) {
      this.users.set(phone, { ...u, limitRemaining: limitValue });
      count++;
    }
    return count;
  }

  async transferPoints(
    fromPhone: string,
    toPhone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; from?: BotUserRecord; to?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah transfer harus lebih dari 0.' };
    if (fromPhone === toPhone) return { ok: false, reason: 'Tidak bisa transfer ke diri sendiri.' };
    return this.withUserLocks([fromPhone, toPhone], async () => {
      const sender = this.users.get(fromPhone);
      if (!sender) return { ok: false, reason: 'Pengirim tidak ditemukan.' };
      if (sender.points < amount) return { ok: false, reason: 'Saldo points tidak mencukupi.' };

      const receiver = await this.getOrCreateUser(toPhone, toPhone);
      const updatedSender = await this.updateUser(fromPhone, { points: sender.points - amount });
      const updatedReceiver = await this.updateUser(toPhone, { points: receiver.points + amount });
      return { ok: true, from: updatedSender ?? undefined, to: updatedReceiver ?? undefined };
    });
  }

  async depositPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah deposit harus lebih dari 0.' };
    return this.withUserLocks([phone], async () => {
      const user = this.users.get(phone);
      if (!user) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      if (user.points < amount) return { ok: false, reason: 'Saldo dompet tidak mencukupi.' };
      const updated = await this.updateUser(phone, {
        points: user.points - amount,
        bankBalance: user.bankBalance + amount,
      });
      return { ok: true, user: updated ?? undefined };
    });
  }

  async withdrawPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah penarikan harus lebih dari 0.' };
    return this.withUserLocks([phone], async () => {
      const user = this.users.get(phone);
      if (!user) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      if (user.bankBalance < amount) return { ok: false, reason: 'Saldo Bank ATM tidak mencukupi.' };
      const updated = await this.updateUser(phone, {
        points: user.points + amount,
        bankBalance: user.bankBalance - amount,
      });
      return { ok: true, user: updated ?? undefined };
    });
  }

  async atomicPurchase(input: {
    phone: string;
    cost: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
    limitDelta?: number;
    premiumPatch?: { premium: boolean; vipTier: VipTier; premiumExpiredAt: string | null };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    return this.withUserLocks([input.phone], async () => {
      const user = this.users.get(input.phone);
      if (!user) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      if (user.points < input.cost) {
        return { ok: false, reason: `Points tidak cukup (butuh ${input.cost}, saldo ${user.points}).` };
      }
      const nextInv = { ...user.inventory };
      if (input.item) {
        nextInv[input.item.itemCode] = (nextInv[input.item.itemCode] ?? 0) + input.item.quantity;
      }
      const updated = await this.updateUser(input.phone, {
        points: user.points - input.cost,
        limitRemaining: user.limitRemaining + (input.limitDelta ?? 0),
        inventory: nextInv,
        ...(input.premiumPatch ?? {}),
      });
      return { ok: true, user: updated ?? undefined };
    });
  }

  async atomicSellItem(
    phone: string,
    itemCode: string,
    quantity: number,
    earnPoints: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    return this.withUserLocks([phone], async () => {
      const user = this.users.get(phone);
      if (!user) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      const owned = user.inventory[itemCode] ?? 0;
      if (owned < quantity) {
        return { ok: false, reason: `Jumlah ${itemCode} tidak mencukupi (${owned} < ${quantity}).` };
      }
      const nextInv = { ...user.inventory, [itemCode]: owned - quantity };
      if (nextInv[itemCode] === 0) delete nextInv[itemCode];
      const updated = await this.updateUser(phone, {
        points: user.points + earnPoints,
        inventory: nextInv,
      });
      return { ok: true, user: updated ?? undefined };
    });
  }

  async atomicSpendAndReward(input: {
    phone: string;
    cost: number;
    rewardPoints: number;
    expDelta: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    return this.withUserLocks([input.phone], async () => {
      const user = this.users.get(input.phone);
      if (!user) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      if (user.points < input.cost) {
        return { ok: false, reason: `Saldo points tidak cukup (${user.points} < ${input.cost}).` };
      }
      const nextInv = { ...user.inventory };
      if (input.item && input.item.quantity > 0) {
        nextInv[input.item.itemCode] = (nextInv[input.item.itemCode] ?? 0) + input.item.quantity;
      }
      const updated = await this.updateUser(input.phone, {
        points: user.points - input.cost + input.rewardPoints,
        exp: user.exp + input.expDelta,
        inventory: nextInv,
      });
      return { ok: true, user: updated ?? undefined };
    });
  }

  async getUserInventory(phone: string): Promise<InventoryItemDto[]> {
    const user = this.users.get(phone);
    if (!user) return [];
    const now = new Date().toISOString();
    return Object.entries(user.inventory)
      .filter(([, q]) => q > 0)
      .map(([itemCode, quantity]) => ({
        id: `${phone}:${itemCode}`,
        userPhone: phone,
        itemCode,
        quantity,
        rarity: inferItemRarity(itemCode),
        updatedAt: now,
      }));
  }

  async addInventoryItem(
    phone: string,
    itemCode: string,
    quantity: number,
    rarity?: string,
  ): Promise<InventoryItemDto> {
    const user = await this.getOrCreateUser(phone);
    const nextQty = Math.max(0, (user.inventory[itemCode] ?? 0) + quantity);
    const nextInv = { ...user.inventory, [itemCode]: nextQty };
    if (nextQty === 0) delete nextInv[itemCode];
    await this.updateUser(phone, { inventory: nextInv });
    return {
      id: `${phone}:${itemCode}`,
      userPhone: phone,
      itemCode,
      quantity: nextQty,
      rarity: rarity ?? inferItemRarity(itemCode),
      updatedAt: new Date().toISOString(),
    };
  }

  async getUserPet(phone: string): Promise<UserPetDto | null> {
    const pet = this.pets.get(phone);
    return pet ? { ...pet } : null;
  }

  async upsertUserPet(input: {
    userPhone: string;
    petType: string;
    name: string;
    bonusType: string;
    expDelta?: number;
    level?: number;
  }): Promise<UserPetDto> {
    const current = this.pets.get(input.userPhone);
    const nextExp = (current?.exp ?? 0) + (input.expDelta ?? 0);
    const nextLevel = input.level ?? Math.max(1, Math.floor(nextExp / 100) + 1);
    const pet: UserPetDto = {
      id: current?.id ?? crypto.randomUUID(),
      userPhone: input.userPhone,
      petType: input.petType,
      name: input.name,
      level: nextLevel,
      exp: nextExp,
      bonusType: input.bonusType,
    };
    this.pets.set(input.userPhone, pet);
    return { ...pet };
  }

  async listGuilds(): Promise<GuildSummaryDto[]> {
    return Array.from(this.guilds.values()).map(({ leaderPhone, memberPhones, ...rest }) => ({
      ...rest,
      leaderPhoneMasked: maskPhoneNumber(leaderPhone),
      memberCount: memberPhones.size,
    }));
  }

  async getGuildById(id: string): Promise<GuildSummaryDto | null> {
    const g = this.guilds.get(id);
    if (!g) return null;
    const { leaderPhone, memberPhones, ...rest } = g;
    return {
      ...rest,
      leaderPhoneMasked: maskPhoneNumber(leaderPhone),
      memberCount: memberPhones.size,
    };
  }

  async createGuild(
    leaderPhone: string,
    name: string,
    tag: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }> {
    const cleanName = name.trim();
    const cleanTag = tag.trim().toUpperCase();
    for (const g of this.guilds.values()) {
      if (g.name.toLowerCase() === cleanName.toLowerCase() || g.tag === cleanTag) {
        return { ok: false, reason: 'Nama atau Tag Guild sudah digunakan.' };
      }
    }
    const id = crypto.randomUUID().slice(0, 10);
    const created = {
      id,
      name: cleanName,
      tag: cleanTag,
      leaderPhone,
      leaderPhoneMasked: maskPhoneNumber(leaderPhone),
      level: 1,
      treasury: 0,
      memberCount: 1,
      memberPhones: new Set([leaderPhone]),
      createdAt: new Date().toISOString(),
    };
    this.guilds.set(id, created);
    await this.updateUser(leaderPhone, { guildId: id });
    return { ok: true, guild: await this.getGuildById(id) ?? undefined };
  }

  async joinGuild(
    phone: string,
    tagOrName: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }> {
    const q = tagOrName.trim().toLowerCase();
    const found = Array.from(this.guilds.values()).find(
      (g) => g.tag.toLowerCase() === q || g.name.toLowerCase() === q,
    );
    if (!found) return { ok: false, reason: 'Guild tidak ditemukan.' };
    for (const g of this.guilds.values()) g.memberPhones.delete(phone);
    found.memberPhones.add(phone);
    await this.updateUser(phone, { guildId: found.id });
    return { ok: true, guild: await this.getGuildById(found.id) ?? undefined };
  }

  async leaveGuild(phone: string): Promise<{ ok: boolean; reason?: string }> {
    const user = this.users.get(phone);
    if (!user?.guildId) return { ok: false, reason: 'Kamu belum bergabung di guild mana pun.' };
    const guild = this.guilds.get(user.guildId);
    guild?.memberPhones.delete(phone);
    await this.updateUser(phone, { guildId: null });
    return { ok: true };
  }

  async depositGuildTreasury(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; treasury?: number; guildTag?: string }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah donasi harus lebih dari 0.' };
    return this.withUserLocks([phone], async () => {
      const user = this.users.get(phone);
      if (!user?.guildId) return { ok: false, reason: 'Kamu belum tergabung di Guild.' };
      const guild = this.guilds.get(user.guildId);
      if (!guild) return { ok: false, reason: 'Guild tidak ditemukan.' };
      if (user.points < amount) return { ok: false, reason: 'Saldo points tidak mencukupi.' };
      await this.updateUser(phone, { points: user.points - amount });
      guild.treasury += amount;
      guild.level = Math.max(guild.level, Math.floor(guild.treasury / 5000) + 1);
      return { ok: true, treasury: guild.treasury, guildTag: guild.tag };
    });
  }

  async createConfessTicket(input: {
    senderPhone: string;
    targetPhone: string;
    message: string;
    mediaPath?: string | null;
  }): Promise<ConfessTicketDto> {
    const ticket: ConfessTicketDto = {
      id: crypto.randomUUID(),
      senderPhone: input.senderPhone,
      targetPhone: input.targetPhone,
      message: input.message,
      mediaPath: input.mediaPath ?? null,
      status: 'DELIVERED',
      createdAt: new Date().toISOString(),
    };
    this.confessTickets.unshift(ticket);
    if (this.confessTickets.length > 500) this.confessTickets.length = 500;
    return ticket;
  }

  async findLatestConfessForTarget(targetPhone: string): Promise<ConfessTicketDto | null> {
    return this.confessTickets.find((t) => t.targetPhone === targetPhone) ?? null;
  }

  async listConfessTickets(limit = 50): Promise<ConfessTicketDto[]> {
    return this.confessTickets.slice(0, limit);
  }

  async getRpgOverview(
    queues: RpgDashboardOverviewDto['queues'],
  ): Promise<RpgDashboardOverviewDto> {
    const users = await this.listUsers();
    const guilds = await this.listGuilds();
    const guildMap = new Map(guilds.map((g) => [g.id, g.tag]));

    const sortedWealth = [...users]
      .filter((u) => !u.hideLeaderboard)
      .sort((a, b) => b.points + b.bankBalance - (a.points + a.bankBalance))
      .slice(0, 20);

    const leaderboard = sortedWealth.map((u, idx) => ({
      rank: idx + 1,
      pushName: u.pushName,
      phoneMasked: maskPhoneNumber(u.phone),
      vipTier: u.vipTier,
      level: u.level,
      exp: u.exp,
      walletPoints: u.points,
      bankBalance: u.bankBalance,
      totalWealth: u.points + u.bankBalance,
      petName: this.pets.get(u.phone)?.name ?? null,
      guildTag: u.guildId ? (guildMap.get(u.guildId) ?? null) : null,
    }));

    const rarityCounts: Record<string, number> = { COMMON: 0, UNCOMMON: 0, RARE: 0, EPIC: 0, LEGENDARY: 0 };
    const itemTotals = new Map<string, { totalQuantity: number; rarity: string }>();
    let totalInventoryUnits = 0;

    for (const u of users) {
      for (const [code, qty] of Object.entries(u.inventory)) {
        if (qty <= 0) continue;
        const rarity = inferItemRarity(code);
        totalInventoryUnits += qty;
        rarityCounts[rarity] = (rarityCounts[rarity] ?? 0) + qty;
        const prev = itemTotals.get(code) ?? { totalQuantity: 0, rarity };
        itemTotals.set(code, { totalQuantity: prev.totalQuantity + qty, rarity });
      }
    }

    const topItems = Array.from(itemTotals.entries())
      .map(([itemCode, v]) => ({ itemCode, ...v }))
      .sort((a, b) => b.totalQuantity - a.totalQuantity)
      .slice(0, 10);

    return {
      leaderboard,
      guilds,
      economyStats: {
        totalGuilds: guilds.length,
        totalPets: this.pets.size,
        totalInventoryUnits,
        totalConfessTickets: this.confessTickets.length,
        rarityCounts,
        topItems,
      },
      queues,
    };
  }

  async createRedeemCode(input: {
    code: string;
    rewardPoints: number;
    rewardLimit: number;
    rewardPremiumDays?: number;
    maxUses?: number;
  }): Promise<RedeemCodeDto> {
    const cleanCode = input.code.trim().toUpperCase();
    const record = {
      code: cleanCode,
      rewardPoints: input.rewardPoints,
      rewardLimit: input.rewardLimit,
      rewardPremiumDays: input.rewardPremiumDays ?? 0,
      maxUses: input.maxUses ?? 50,
      usedCount: 0,
      usedByPhones: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.redeemCodes.set(cleanCode, record);
    const { usedByPhones: _omit, ...dto } = record;
    return dto;
  }

  async deleteRedeemCode(code: string): Promise<boolean> {
    return this.redeemCodes.delete(code.trim().toUpperCase());
  }

  async listRedeemCodes(): Promise<RedeemCodeDto[]> {
    return Array.from(this.redeemCodes.values()).map(({ usedByPhones: _omit, ...dto }) => dto);
  }

  async redeemCode(phone: string, code: string): Promise<RedeemResult> {
    const cleanCode = code.trim().toUpperCase();
    const record = this.redeemCodes.get(cleanCode);
    if (!record) return { ok: false, reason: 'Kode redeem tidak ditemukan.' };
    if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
      return { ok: false, reason: 'Kode redeem sudah kedaluwarsa.' };
    }
    if (record.usedCount >= record.maxUses) {
      return { ok: false, reason: 'Kuota kode redeem sudah habis.' };
    }
    if (record.usedByPhones.includes(phone)) {
      return { ok: false, reason: 'Kamu sudah pernah mengklaim kode redeem ini.' };
    }

    const user = await this.getOrCreateUser(phone);
    record.usedCount += 1;
    record.usedByPhones.push(phone);

    const updatedUser = await this.updateUser(phone, {
      points: user.points + record.rewardPoints,
      limitRemaining: user.limitRemaining + record.rewardLimit,
      premium: record.rewardPremiumDays > 0 ? true : user.premium,
      ...(record.rewardPremiumDays > 0 && user.vipTier === 'FREE' ? { vipTier: 'PRO' as const } : {}),
      premiumExpiredAt:
        record.rewardPremiumDays > 0
          ? new Date(Date.now() + record.rewardPremiumDays * 86_400_000).toISOString()
          : user.premiumExpiredAt,
    });

    return {
      ok: true,
      rewardPoints: record.rewardPoints,
      rewardLimit: record.rewardLimit,
      rewardPremiumDays: record.rewardPremiumDays,
      user: updatedUser ?? undefined,
    };
  }

  async addAutoRespon(keyword: string, reply: string, createdBy: string, targetPhone?: string): Promise<AutoResponDto> {
    const clean = keyword.trim().toLowerCase();
    const item: AutoResponDto = {
      keyword: clean,
      targetPhone,
      reply: reply.trim(),
      createdBy,
      createdAt: new Date().toISOString(),
    };
    this.autoResponMap.set(autoResponKey(clean, targetPhone), item);
    return item;
  }

  async deleteAutoRespon(keyword: string, targetPhone?: string): Promise<boolean> {
    return this.autoResponMap.delete(autoResponKey(keyword, targetPhone));
  }

  async listAutoRespon(): Promise<AutoResponDto[]> {
    return Array.from(this.autoResponMap.values());
  }

  async findAutoRespon(text: string, senderPhone?: string): Promise<AutoResponDto | null> {
    const rules = Array.from(this.autoResponMap.values());
    const targeted = senderPhone
      ? bestResponseKeyword(rules.filter((rule) => rule.targetPhone === senderPhone), text)
      : null;
    return targeted ?? bestResponseKeyword(
      rules.filter((rule) => !rule.targetPhone), text);
  }

  async checkCooldown(
    phone: string,
    commandName: string,
    cooldownSeconds: number,
  ): Promise<{ allowed: boolean; remainingSeconds: number }> {
    if (cooldownSeconds <= 0) return { allowed: true, remainingSeconds: 0 };
    const key = `${phone}:${commandName}`;
    const now = Date.now();
    const expiresAt = this.cooldowns.get(key) ?? 0;
    if (expiresAt > now) {
      return { allowed: false, remainingSeconds: Math.ceil((expiresAt - now) / 1000) };
    }
    this.cooldowns.set(key, now + cooldownSeconds * 1000);
    return { allowed: true, remainingSeconds: 0 };
  }

  async appendLog(entry: Omit<MessageLogDto, 'id' | 'createdAt'>): Promise<MessageLogDto> {
    const item: MessageLogDto = {
      ...entry,
      botId: entry.botId ?? null,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.logs.unshift(item);
    if (this.logs.length > 500) this.logs.length = 500;
    return item;
  }

  async listLogs(limit = 100, botId?: string | null): Promise<MessageLogDto[]> {
    const filtered = botId === undefined ? this.logs : this.logs.filter((l) => (l.botId ?? null) === botId);
    return filtered.slice(0, limit);
  }

  async listHostedBots(): Promise<HostedBotRecord[]> {
    return Array.from(this.hostedBots.values())
      .map((b) => ({ ...b }))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async getHostedBot(id: string): Promise<HostedBotRecord | null> {
    const found = this.hostedBots.get(id);
    return found ? { ...found } : null;
  }

  async createHostedBot(input: HostedBotCreateInput): Promise<HostedBotRecord> {
    const now = new Date().toISOString();
    const record: HostedBotRecord = {
      id: input.id ?? crypto.randomUUID().slice(0, 12),
      botName: input.botName,
      prefix: input.prefix,
      mode: input.mode,
      ownerPhone: input.ownerPhone,
      manageTokenHash: input.manageTokenHash,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.hostedBots.set(record.id, record);
    return { ...record };
  }

  async updateHostedBot(id: string, patch: HostedBotUpdateInput): Promise<HostedBotRecord | null> {
    const current = this.hostedBots.get(id);
    if (!current) return null;
    const updated: HostedBotRecord = {
      ...current,
      ...(patch.botName !== undefined ? { botName: patch.botName } : {}),
      ...(patch.prefix !== undefined ? { prefix: patch.prefix } : {}),
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.ownerPhone !== undefined ? { ownerPhone: patch.ownerPhone } : {}),
      messageCount: current.messageCount + (patch.messageCountDelta ?? 0),
      updatedAt: new Date().toISOString(),
    };
    this.hostedBots.set(id, updated);
    return { ...updated };
  }

  async deleteHostedBot(id: string): Promise<boolean> {
    return this.hostedBots.delete(id);
  }

  async getActiveGame(phone: string): Promise<ActiveGameState | null> {
    const found = this.activeGames.get(phone);
    if (!found) return null;
    if (new Date(found.expiresAt).getTime() < Date.now()) {
      this.activeGames.delete(phone);
      return null;
    }
    return {
      ...found,
      answersPool: [...found.answersPool],
      foundAnswers: [...found.foundAnswers],
    };
  }

  async setActiveGame(session: ActiveGameState): Promise<void> {
    this.activeGames.set(session.userPhone, {
      ...session,
      answersPool: [...session.answersPool],
      foundAnswers: [...session.foundAnswers],
    });
  }

  async updateActiveGame(session: ActiveGameState): Promise<void> {
    this.activeGames.set(session.userPhone, {
      ...session,
      answersPool: [...session.answersPool],
      foundAnswers: [...session.foundAnswers],
    });
  }

  async clearActiveGame(phone: string): Promise<void> {
    this.activeGames.delete(phone);
  }

  async countActiveGames(): Promise<number> {
    const now = Date.now();
    for (const [k, v] of this.activeGames.entries()) {
      if (new Date(v.expiresAt).getTime() < now) this.activeGames.delete(k);
    }
    return this.activeGames.size;
  }

  async findOrStartAnonSession(
    phone: string,
  ): Promise<{ status: 'WAITING' | 'CHATTING'; partnerPhone?: string; session: AnonSessionDto }> {
    const existing = await this.getActiveAnonSession(phone);
    if (existing) {
      return {
        status: existing.status === 'CHATTING' ? 'CHATTING' : 'WAITING',
        partnerPhone:
          existing.userAPhone === phone
            ? (existing.userBPhone ?? undefined)
            : existing.userAPhone,
        session: existing,
      };
    }

    const waiting = Array.from(this.anonSessions.values()).find(
      (s) => s.status === 'WAITING' && s.userAPhone !== phone,
    );

    if (waiting) {
      waiting.userBPhone = phone;
      waiting.status = 'CHATTING';
      return {
        status: 'CHATTING',
        partnerPhone: waiting.userAPhone,
        session: {
          id: waiting.id,
          userAPhone: waiting.userAPhone,
          userBPhone: waiting.userBPhone,
          status: 'CHATTING',
          agreedProfileShare: waiting.agreedProfileShare,
          messageCount: waiting.messageCount,
          startedAt: waiting.startedAt,
        },
      };
    }

    const created = {
      id: crypto.randomUUID(),
      userAPhone: phone,
      userBPhone: null,
      status: 'WAITING' as const,
      agreedProfileShare: false,
      messageCount: 0,
      startedAt: new Date().toISOString(),
      consentedPhones: new Set<string>(),
    };
    this.anonSessions.set(created.id, created);
    return {
      status: 'WAITING',
      session: {
        id: created.id,
        userAPhone: created.userAPhone,
        userBPhone: created.userBPhone,
        status: created.status,
        agreedProfileShare: created.agreedProfileShare,
        messageCount: created.messageCount,
        startedAt: created.startedAt,
      },
    };
  }

  async getActiveAnonSession(phone: string): Promise<AnonSessionDto | null> {
    const found = Array.from(this.anonSessions.values()).find(
      (s) => s.status !== 'ENDED' && (s.userAPhone === phone || s.userBPhone === phone),
    );
    if (!found) return null;
    return {
      id: found.id,
      userAPhone: found.userAPhone,
      userBPhone: found.userBPhone,
      status: found.status,
      agreedProfileShare: found.agreedProfileShare,
      messageCount: found.messageCount,
      startedAt: found.startedAt,
    };
  }

  async stopAnonSession(phone: string): Promise<{ ended: boolean; partnerPhone?: string }> {
    const active = Array.from(this.anonSessions.values()).find(
      (s) => s.status !== 'ENDED' && (s.userAPhone === phone || s.userBPhone === phone),
    );
    if (!active) return { ended: false };
    active.status = 'ENDED';
    const partnerPhone =
      active.userAPhone === phone ? (active.userBPhone ?? undefined) : active.userAPhone;
    return { ended: true, partnerPhone };
  }

  async agreeAnonProfileShare(
    phone: string,
  ): Promise<{ agreedBoth: boolean; partnerPhone?: string }> {
    const active = Array.from(this.anonSessions.values()).find(
      (s) => s.status === 'CHATTING' && (s.userAPhone === phone || s.userBPhone === phone),
    );
    if (!active || !active.userBPhone) return { agreedBoth: false };
    active.consentedPhones.add(phone);
    const partnerPhone = active.userAPhone === phone ? active.userBPhone : active.userAPhone;
    const agreedBoth =
      active.consentedPhones.has(active.userAPhone) &&
      active.consentedPhones.has(active.userBPhone);
    if (agreedBoth) active.agreedProfileShare = true;
    return { agreedBoth, partnerPhone };
  }

  async incrementAnonMessageCount(sessionId: string): Promise<void> {
    const found = this.anonSessions.get(sessionId);
    if (found) found.messageCount += 1;
  }

  async resetAllAnonSessions(): Promise<number> {
    let count = 0;
    for (const s of this.anonSessions.values()) {
      if (s.status !== 'ENDED') {
        s.status = 'ENDED';
        count++;
      }
    }
    return count;
  }

  async listAnonSessions(): Promise<AnonSessionDto[]> {
    return Array.from(this.anonSessions.values())
      .map(({ consentedPhones: _omit, ...dto }) => dto)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async getOverview(
    botHealth: DashboardOverviewDto['botHealth'],
    queueStats: QueueStatsDto,
  ): Promise<DashboardOverviewDto> {
    const commands = Array.from(this.commands.values());
    const users = Array.from(this.users.values());
    const now = Date.now();
    const activeUsers24h = users.filter(
      (u) => now - new Date(u.lastActiveAt).getTime() <= 86_400_000,
    ).length;

    const totalMessages = this.logs.length;
    const successCount = this.logs.filter(
      (l) =>
        l.status === 'SUCCESS' ||
        l.status === 'ANON_RELAY' ||
        l.status === 'GAME_ANSWER' ||
        l.status === 'AUTO_RESPON',
    ).length;
    const avgLatencyMs =
      totalMessages > 0
        ? Math.round(this.logs.reduce((acc, l) => acc + l.latencyMs, 0) / totalMessages)
        : 0;

    const categoryBreakdown = COMMAND_CATEGORIES.map((category) => {
      const items = commands.filter((c) => c.category === category);
      return {
        category,
        totalCommands: items.length,
        cloudApiCommands: items.filter((c) => c.cloudApiSupported).length,
        baileysOnlyCommands: items.filter((c) => !c.cloudApiSupported).length,
        executions: items.reduce((acc, c) => acc + c.usageCount, 0),
      };
    });

    const trafficBuckets = ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00', 'Now'];
    const trafficSeries = trafficBuckets.map((label, idx) => {
      const base = 18 + ((idx * 17) % 35);
      const isNow = idx === trafficBuckets.length - 1;
      const unsupportedLogs = this.logs.filter((l) => l.status === 'ADAPTER_UNSUPPORTED').length;
      return {
        label,
        inbound: isNow ? base + totalMessages : base,
        outbound: isNow ? base + successCount : Math.round(base * 0.94),
        unsupported: isNow ? unsupportedLogs : (idx % 3) + 1,
      };
    });

    const activeGameSessions = await this.countActiveGames();
    const anonValues = Array.from(this.anonSessions.values());

    return {
      botHealth,
      metrics: {
        totalCommands: commands.length,
        enabledCommands: commands.filter((c) => c.enabled).length,
        cloudApiSupportedCount: commands.filter((c) => c.cloudApiSupported).length,
        baileysOnlyCount: commands.filter((c) => !c.cloudApiSupported).length,
        totalUsers: users.length,
        activeUsers24h,
        totalMessages,
        successRatePercent:
          totalMessages > 0 ? Math.round((successCount / totalMessages) * 1000) / 10 : 100,
        avgLatencyMs,
        totalEconomySupply: users.reduce((acc, u) => acc + u.points + u.bankBalance, 0),
        activeGameSessions,
        activeAnonPairs: anonValues.filter((s) => s.status === 'CHATTING').length,
        waitingAnonQueue: anonValues.filter((s) => s.status === 'WAITING').length,
      },
      queueStats,
      trafficSeries,
      categoryBreakdown,
      topCommands: [...commands]
        .sort((a, b) => b.usageCount - a.usageCount)
        .slice(0, 8)
        .map((c) => ({
          name: c.name,
          category: c.category,
          usageCount: c.usageCount,
          cloudApiSupported: c.cloudApiSupported,
        })),
      recentLogs: this.logs.slice(0, 12),
    };
  }

  async close(): Promise<void> {}
}
