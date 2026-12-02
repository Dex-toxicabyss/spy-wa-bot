import { Prisma, PrismaClient } from '@prisma/client';
import {
  type AnonSessionDto,
  type AutoResponDto,
  type BotConfigDto,
  type BotConfigUpdateDto,
  type BotMode,
  COMMAND_CATEGORIES,
  type CommandAccessLevel,
  type CommandCategory,
  type CommandMetadata,
  type CommandUpdateDto,
  type DashboardOverviewDto,
  type LogExecutionStatus,
  type MessageLogDto,
  type QueueStatsDto,
  type RedeemCodeDto,
} from '@spy/shared';
import type { Redis } from 'ioredis';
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

export class PrismaBotStore implements BotStore {
  readonly mode = 'postgres' as const;

  private readonly prisma: PrismaClient;
  private readonly redis: Redis | null;
  private readonly localCooldowns = new Map<string, number>();

  constructor(prisma: PrismaClient, redis: Redis | null) {
    this.prisma = prisma;
    this.redis = redis;
  }

  async initialize(seedCommands: CommandMetadata[]): Promise<void> {
    await this.prisma.botConfig.upsert({
      where: { id: 'default' },
      update: {},
      create: {
        id: 'default',
        botName: 'SPY',
        prefix: '!',
        mode: 'public',
      },
    });

    await this.prisma.commandConfig.createMany({
      data: seedCommands.map((cmd) => ({
        name: cmd.name,
        aliases: cmd.aliases,
        category: cmd.category,
        description: cmd.description,
        usage: cmd.usage,
        example: cmd.example,
        cloudApiSupported: cmd.cloudApiSupported,
        requiredAdapter: cmd.requiredAdapter,
        unavailableReason: cmd.unavailableReason ?? null,
        enabled: cmd.enabled,
        cooldownSeconds: cmd.cooldownSeconds,
        limitCost: cmd.limitCost,
        coinCost: cmd.coinCost,
        accessLevel: cmd.accessLevel,
        requiresMedia: cmd.requiresMedia ?? false,
        usageCount: cmd.usageCount,
      })),
      skipDuplicates: true,
    });

    const redeemCount = await this.prisma.redeemCode.count();
    if (redeemCount === 0) {
      await this.createRedeemCode({
        code: 'SPYLAUNCH2026',
        rewardPoints: 1000,
        rewardLimit: 15,
        rewardPremiumDays: 3,
        maxUses: 100,
      });
    }
  }

  async getConfig(): Promise<BotConfigDto> {
    const row = await this.prisma.botConfig.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
    return {
      id: row.id,
      botName: row.botName,
      prefix: row.prefix,
      mode: (row.mode as BotMode) ?? 'public',
      maintenanceMode: row.maintenanceMode,
      defaultDailyPoints: row.defaultDailyPoints,
      defaultDailyLimit: row.defaultDailyLimit,
      cloudApiOnlyMenu: row.cloudApiOnlyMenu,
      autoReadMessages: row.autoReadMessages,
      graphVersion: row.graphVersion,
      dryRunMode: row.dryRunMode,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async updateConfig(patch: BotConfigUpdateDto): Promise<BotConfigDto> {
    const row = await this.prisma.botConfig.upsert({
      where: { id: 'default' },
      update: patch,
      create: { id: 'default', ...patch },
    });
    return {
      id: row.id,
      botName: row.botName,
      prefix: row.prefix,
      mode: (row.mode as BotMode) ?? 'public',
      maintenanceMode: row.maintenanceMode,
      defaultDailyPoints: row.defaultDailyPoints,
      defaultDailyLimit: row.defaultDailyLimit,
      cloudApiOnlyMenu: row.cloudApiOnlyMenu,
      autoReadMessages: row.autoReadMessages,
      graphVersion: row.graphVersion,
      dryRunMode: row.dryRunMode,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapCommand(row: {
    name: string;
    aliases: string[];
    category: string;
    description: string;
    usage: string;
    example: string;
    cloudApiSupported: boolean;
    requiredAdapter: string;
    unavailableReason: string | null;
    enabled: boolean;
    cooldownSeconds: number;
    limitCost: number;
    coinCost: number;
    accessLevel: string;
    requiresMedia: boolean;
    usageCount: number;
  }): CommandMetadata {
    return {
      name: row.name,
      aliases: row.aliases,
      category: row.category as CommandCategory,
      description: row.description,
      usage: row.usage,
      example: row.example,
      cloudApiSupported: row.cloudApiSupported,
      requiredAdapter: row.requiredAdapter as 'whatsapp-cloud' | 'baileys',
      unavailableReason: row.unavailableReason ?? undefined,
      enabled: row.enabled,
      cooldownSeconds: row.cooldownSeconds,
      limitCost: row.limitCost,
      coinCost: row.coinCost,
      accessLevel: row.accessLevel as CommandAccessLevel,
      requiresMedia: row.requiresMedia,
      usageCount: row.usageCount,
    };
  }

  async listCommands(): Promise<CommandMetadata[]> {
    const rows = await this.prisma.commandConfig.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.mapCommand(r));
  }

  async getCommand(nameOrAlias: string): Promise<CommandMetadata | null> {
    const needle = nameOrAlias.toLowerCase();
    const direct = await this.prisma.commandConfig.findUnique({ where: { name: needle } });
    if (direct) return this.mapCommand(direct);
    const byAlias = await this.prisma.commandConfig.findFirst({
      where: { aliases: { has: needle } },
    });
    return byAlias ? this.mapCommand(byAlias) : null;
  }

  async updateCommand(name: string, patch: CommandUpdateDto): Promise<CommandMetadata | null> {
    const existing = await this.prisma.commandConfig.findUnique({
      where: { name: name.toLowerCase() },
    });
    if (!existing) return null;
    const row = await this.prisma.commandConfig.update({
      where: { name: existing.name },
      data: patch,
    });
    return this.mapCommand(row);
  }

  async incrementCommandUsage(name: string): Promise<void> {
    await this.prisma.commandConfig.updateMany({
      where: { name: name.toLowerCase() },
      data: { usageCount: { increment: 1 } },
    });
  }

  private mapUser(row: {
    id: string;
    phone: string;
    pushName: string;
    registered: boolean;
    premium: boolean;
    premiumExpiredAt: Date | null;
    banned: boolean;
    banReason: string | null;
    hideLeaderboard: boolean;
    gender: string;
    level: number;
    exp: number;
    points: number;
    bankBalance: number;
    limitRemaining: number;
    inventory: Prisma.JsonValue;
    stickerPack: string;
    stickerAuthor: string;
    commandCount: number;
    lastDailyAt: Date | null;
    lastWeeklyAt: Date | null;
    lastMonthlyAt: Date | null;
    lastActiveAt: Date;
    createdAt: Date;
  }): BotUserRecord {
    const inv =
      row.inventory && typeof row.inventory === 'object' && !Array.isArray(row.inventory)
        ? (row.inventory as Record<string, number>)
        : {};
    return {
      id: row.id,
      phone: row.phone,
      pushName: row.pushName,
      registered: row.registered,
      premium: row.premium,
      premiumExpiredAt: row.premiumExpiredAt?.toISOString() ?? null,
      banned: row.banned,
      banReason: row.banReason,
      hideLeaderboard: row.hideLeaderboard,
      gender: (row.gender as 'male' | 'female' | 'any') ?? 'any',
      level: row.level,
      exp: row.exp,
      points: row.points,
      bankBalance: row.bankBalance,
      limitRemaining: row.limitRemaining,
      inventory: inv,
      stickerPack: row.stickerPack,
      stickerAuthor: row.stickerAuthor,
      commandCount: row.commandCount,
      lastDailyAt: row.lastDailyAt?.toISOString() ?? null,
      lastWeeklyAt: row.lastWeeklyAt?.toISOString() ?? null,
      lastMonthlyAt: row.lastMonthlyAt?.toISOString() ?? null,
      lastActiveAt: row.lastActiveAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listUsers(): Promise<BotUserRecord[]> {
    const rows = await this.prisma.botUser.findMany({
      orderBy: [{ points: 'desc' }, { level: 'desc' }],
    });
    return rows.map((r) => this.mapUser(r));
  }

  async getUserByPhone(phone: string): Promise<BotUserRecord | null> {
    const row = await this.prisma.botUser.findUnique({ where: { phone } });
    return row ? this.mapUser(row) : null;
  }

  async getOrCreateUser(phone: string, pushName = 'User'): Promise<BotUserRecord> {
    const config = await this.getConfig();
    const row = await this.prisma.botUser.upsert({
      where: { phone },
      update: { pushName: pushName || undefined, lastActiveAt: new Date() },
      create: {
        phone,
        pushName,
        points: config.defaultDailyPoints,
        limitRemaining: config.defaultDailyLimit,
      },
    });
    return this.mapUser(row);
  }

  async updateUser(phone: string, patch: BotUserMutation): Promise<BotUserRecord | null> {
    const existing = await this.prisma.botUser.findUnique({ where: { phone } });
    if (!existing) return null;

    const nextPoints =
      patch.points !== undefined
        ? Math.max(0, patch.points)
        : patch.pointsDelta !== undefined
          ? Math.max(0, existing.points + patch.pointsDelta)
          : existing.points;

    const nextExp = patch.exp ?? existing.exp;
    const computedLevel = patch.level ?? Math.max(1, Math.floor(Math.sqrt(nextExp / 100)) + 1);

    const row = await this.prisma.botUser.update({
      where: { phone },
      data: {
        pushName: patch.pushName ?? existing.pushName,
        registered: patch.registered ?? existing.registered,
        premium: patch.premium ?? existing.premium,
        premiumExpiredAt:
          patch.premiumExpiredAt !== undefined
            ? patch.premiumExpiredAt
              ? new Date(patch.premiumExpiredAt)
              : null
            : existing.premiumExpiredAt,
        banned: patch.banned ?? existing.banned,
        banReason: patch.banReason !== undefined ? patch.banReason : existing.banReason,
        hideLeaderboard: patch.hideLeaderboard ?? existing.hideLeaderboard,
        gender: patch.gender ?? existing.gender,
        points: nextPoints,
        bankBalance:
          patch.bankBalance !== undefined ? Math.max(0, patch.bankBalance) : existing.bankBalance,
        limitRemaining:
          patch.limitRemaining !== undefined
            ? Math.max(0, patch.limitRemaining)
            : existing.limitRemaining,
        exp: nextExp,
        level: computedLevel,
        inventory: (patch.inventory ?? existing.inventory) as Prisma.InputJsonValue,
        stickerPack: patch.stickerPack ?? existing.stickerPack,
        stickerAuthor: patch.stickerAuthor ?? existing.stickerAuthor,
        lastDailyAt:
          patch.lastDailyAt !== undefined
            ? patch.lastDailyAt
              ? new Date(patch.lastDailyAt)
              : null
            : existing.lastDailyAt,
        lastWeeklyAt:
          patch.lastWeeklyAt !== undefined
            ? patch.lastWeeklyAt
              ? new Date(patch.lastWeeklyAt)
              : null
            : existing.lastWeeklyAt,
        lastMonthlyAt:
          patch.lastMonthlyAt !== undefined
            ? patch.lastMonthlyAt
              ? new Date(patch.lastMonthlyAt)
              : null
            : existing.lastMonthlyAt,
        commandCount: existing.commandCount + (patch.commandCountDelta ?? 0),
        lastActiveAt: new Date(),
      },
    });
    return this.mapUser(row);
  }

  async resetAllLimits(limitValue: number): Promise<number> {
    const res = await this.prisma.botUser.updateMany({
      data: { limitRemaining: limitValue },
    });
    return res.count;
  }

  async transferPoints(
    fromPhone: string,
    toPhone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; from?: BotUserRecord; to?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah transfer harus lebih dari 0.' };
    if (fromPhone === toPhone) return { ok: false, reason: 'Tidak bisa transfer ke diri sendiri.' };

    return this.prisma.$transaction(async (tx) => {
      const sender = await tx.botUser.findUnique({ where: { phone: fromPhone } });
      if (!sender) return { ok: false, reason: 'Pengirim tidak ditemukan.' };
      if (sender.points < amount) return { ok: false, reason: 'Saldo points tidak mencukupi.' };

      const fromRow = await tx.botUser.update({
        where: { phone: fromPhone },
        data: { points: { decrement: amount } },
      });
      const toRow = await tx.botUser.upsert({
        where: { phone: toPhone },
        update: { points: { increment: amount } },
        create: { phone: toPhone, pushName: toPhone, points: 500 + amount },
      });
      return { ok: true, from: this.mapUser(fromRow), to: this.mapUser(toRow) };
    });
  }

  async createRedeemCode(input: {
    code: string;
    rewardPoints: number;
    rewardLimit: number;
    rewardPremiumDays?: number;
    maxUses?: number;
  }): Promise<RedeemCodeDto> {
    const cleanCode = input.code.trim().toUpperCase();
    const row = await this.prisma.redeemCode.upsert({
      where: { code: cleanCode },
      update: {
        rewardPoints: input.rewardPoints,
        rewardLimit: input.rewardLimit,
        rewardPremiumDays: input.rewardPremiumDays ?? 0,
        maxUses: input.maxUses ?? 50,
      },
      create: {
        code: cleanCode,
        rewardPoints: input.rewardPoints,
        rewardLimit: input.rewardLimit,
        rewardPremiumDays: input.rewardPremiumDays ?? 0,
        maxUses: input.maxUses ?? 50,
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
      },
    });
    return {
      code: row.code,
      rewardPoints: row.rewardPoints,
      rewardLimit: row.rewardLimit,
      rewardPremiumDays: row.rewardPremiumDays,
      maxUses: row.maxUses,
      usedCount: row.usedCount,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async deleteRedeemCode(code: string): Promise<boolean> {
    const res = await this.prisma.redeemCode.deleteMany({
      where: { code: code.trim().toUpperCase() },
    });
    return res.count > 0;
  }

  async listRedeemCodes(): Promise<RedeemCodeDto[]> {
    const rows = await this.prisma.redeemCode.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((row) => ({
      code: row.code,
      rewardPoints: row.rewardPoints,
      rewardLimit: row.rewardLimit,
      rewardPremiumDays: row.rewardPremiumDays,
      maxUses: row.maxUses,
      usedCount: row.usedCount,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async redeemCode(phone: string, code: string): Promise<RedeemResult> {
    const cleanCode = code.trim().toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const redeem = await tx.redeemCode.findUnique({ where: { code: cleanCode } });
      if (!redeem) return { ok: false, reason: 'Kode redeem tidak ditemukan.' };
      if (redeem.expiresAt && redeem.expiresAt.getTime() < Date.now()) {
        return { ok: false, reason: 'Kode redeem sudah kedaluwarsa.' };
      }
      if (redeem.usedCount >= redeem.maxUses) {
        return { ok: false, reason: 'Kuota kode redeem sudah habis.' };
      }
      if (redeem.usedByPhones.includes(phone)) {
        return { ok: false, reason: 'Kamu sudah pernah mengklaim kode redeem ini.' };
      }

      await tx.redeemCode.update({
        where: { code: cleanCode },
        data: {
          usedCount: { increment: 1 },
          usedByPhones: { push: phone },
        },
      });

      const userRow = await tx.botUser.upsert({
        where: { phone },
        update: {
          points: { increment: redeem.rewardPoints },
          limitRemaining: { increment: redeem.rewardLimit },
          ...(redeem.rewardPremiumDays > 0
            ? {
                premium: true,
                premiumExpiredAt: new Date(Date.now() + redeem.rewardPremiumDays * 86_400_000),
              }
            : {}),
        },
        create: {
          phone,
          pushName: phone,
          points: 500 + redeem.rewardPoints,
          limitRemaining: 25 + redeem.rewardLimit,
          premium: redeem.rewardPremiumDays > 0,
        },
      });

      return {
        ok: true,
        rewardPoints: redeem.rewardPoints,
        rewardLimit: redeem.rewardLimit,
        rewardPremiumDays: redeem.rewardPremiumDays,
        user: this.mapUser(userRow),
      };
    });
  }

  async addAutoRespon(keyword: string, reply: string, createdBy: string): Promise<AutoResponDto> {
    const clean = keyword.trim().toLowerCase();
    const row = await this.prisma.autoRespon.upsert({
      where: { keyword: clean },
      update: { reply: reply.trim(), createdBy },
      create: { keyword: clean, reply: reply.trim(), createdBy },
    });
    return {
      keyword: row.keyword,
      reply: row.reply,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async deleteAutoRespon(keyword: string): Promise<boolean> {
    const res = await this.prisma.autoRespon.deleteMany({
      where: { keyword: keyword.trim().toLowerCase() },
    });
    return res.count > 0;
  }

  async listAutoRespon(): Promise<AutoResponDto[]> {
    const rows = await this.prisma.autoRespon.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((r) => ({
      keyword: r.keyword,
      reply: r.reply,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async findAutoRespon(text: string): Promise<AutoResponDto | null> {
    const row = await this.prisma.autoRespon.findUnique({
      where: { keyword: text.trim().toLowerCase() },
    });
    if (!row) return null;
    return {
      keyword: row.keyword,
      reply: row.reply,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async checkCooldown(
    phone: string,
    commandName: string,
    cooldownSeconds: number,
  ): Promise<{ allowed: boolean; remainingSeconds: number }> {
    if (cooldownSeconds <= 0) return { allowed: true, remainingSeconds: 0 };
    const key = `spy:cd:${phone}:${commandName}`;
    if (this.redis) {
      const ttl = await this.redis.ttl(key);
      if (ttl > 0) return { allowed: false, remainingSeconds: ttl };
      await this.redis.set(key, '1', 'EX', cooldownSeconds);
      return { allowed: true, remainingSeconds: 0 };
    }
    const now = Date.now();
    const exp = this.localCooldowns.get(key) ?? 0;
    if (exp > now) return { allowed: false, remainingSeconds: Math.ceil((exp - now) / 1000) };
    this.localCooldowns.set(key, now + cooldownSeconds * 1000);
    return { allowed: true, remainingSeconds: 0 };
  }

  async appendLog(entry: Omit<MessageLogDto, 'id' | 'createdAt'>): Promise<MessageLogDto> {
    const row = await this.prisma.messageLog.create({
      data: {
        botId: entry.botId ?? null,
        waMessageId: entry.waMessageId ?? null,
        direction: entry.direction,
        senderPhone: entry.senderPhone,
        senderName: entry.senderName,
        rawText: entry.rawText,
        commandName: entry.commandName ?? null,
        category: entry.category ?? null,
        adapterUsed: entry.adapterUsed,
        status: entry.status,
        latencyMs: entry.latencyMs,
        responsePreview: entry.responsePreview ?? null,
        payloadJson: (entry.payloadJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
    return {
      id: row.id,
      botId: row.botId,
      waMessageId: row.waMessageId,
      direction: row.direction as 'INBOUND' | 'OUTBOUND',
      senderPhone: row.senderPhone,
      senderName: row.senderName,
      rawText: row.rawText,
      commandName: row.commandName,
      category: (row.category as CommandCategory | null) ?? null,
      adapterUsed: row.adapterUsed as 'whatsapp-cloud' | 'baileys' | 'simulator',
      status: row.status as LogExecutionStatus,
      latencyMs: row.latencyMs,
      responsePreview: row.responsePreview,
      payloadJson: row.payloadJson ?? undefined,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listLogs(limit = 100, botId?: string | null): Promise<MessageLogDto[]> {
    const rows = await this.prisma.messageLog.findMany({
      ...(botId !== undefined ? { where: { botId } } : {}),
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      botId: row.botId,
      waMessageId: row.waMessageId,
      direction: row.direction as 'INBOUND' | 'OUTBOUND',
      senderPhone: row.senderPhone,
      senderName: row.senderName,
      rawText: row.rawText,
      commandName: row.commandName,
      category: (row.category as CommandCategory | null) ?? null,
      adapterUsed: row.adapterUsed as 'whatsapp-cloud' | 'baileys' | 'simulator',
      status: row.status as LogExecutionStatus,
      latencyMs: row.latencyMs,
      responsePreview: row.responsePreview,
      payloadJson: row.payloadJson ?? undefined,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private mapHostedBot(row: {
    id: string;
    botName: string;
    prefix: string;
    mode: string;
    ownerPhone: string;
    manageTokenHash: string;
    messageCount: number;
    createdAt: Date;
    updatedAt: Date;
  }): HostedBotRecord {
    return {
      id: row.id,
      botName: row.botName,
      prefix: row.prefix,
      mode: (row.mode as BotMode) ?? 'public',
      ownerPhone: row.ownerPhone,
      manageTokenHash: row.manageTokenHash,
      messageCount: row.messageCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listHostedBots(): Promise<HostedBotRecord[]> {
    const rows = await this.prisma.hostedBot.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapHostedBot(r));
  }

  async getHostedBot(id: string): Promise<HostedBotRecord | null> {
    const row = await this.prisma.hostedBot.findUnique({ where: { id } });
    return row ? this.mapHostedBot(row) : null;
  }

  async createHostedBot(input: HostedBotCreateInput): Promise<HostedBotRecord> {
    const row = await this.prisma.hostedBot.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        botName: input.botName,
        prefix: input.prefix,
        mode: input.mode,
        ownerPhone: input.ownerPhone,
        manageTokenHash: input.manageTokenHash,
      },
    });
    return this.mapHostedBot(row);
  }

  async updateHostedBot(id: string, patch: HostedBotUpdateInput): Promise<HostedBotRecord | null> {
    const existing = await this.prisma.hostedBot.findUnique({ where: { id } });
    if (!existing) return null;
    const row = await this.prisma.hostedBot.update({
      where: { id },
      data: {
        ...(patch.botName !== undefined ? { botName: patch.botName } : {}),
        ...(patch.prefix !== undefined ? { prefix: patch.prefix } : {}),
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        ...(patch.ownerPhone !== undefined ? { ownerPhone: patch.ownerPhone } : {}),
        ...(patch.messageCountDelta !== undefined
          ? { messageCount: { increment: patch.messageCountDelta } }
          : {}),
      },
    });
    return this.mapHostedBot(row);
  }

  async deleteHostedBot(id: string): Promise<boolean> {
    try {
      await this.prisma.hostedBot.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  async getActiveGame(phone: string): Promise<ActiveGameState | null> {
    const row = await this.prisma.activeGameSession.findUnique({ where: { userPhone: phone } });
    if (!row) return null;
    if (row.expiresAt.getTime() < Date.now()) {
      await this.prisma.activeGameSession.delete({ where: { userPhone: phone } });
      return null;
    }
    return {
      userPhone: row.userPhone,
      gameType: row.gameType,
      question: row.question,
      answer: row.answer,
      answersPool: row.answersPool,
      foundAnswers: row.foundAnswers,
      clue: row.clue,
      rewardPoints: row.rewardPoints,
      rewardExp: row.rewardExp,
      attemptsLeft: row.attemptsLeft,
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  async setActiveGame(session: ActiveGameState): Promise<void> {
    await this.prisma.activeGameSession.upsert({
      where: { userPhone: session.userPhone },
      update: {
        gameType: session.gameType,
        question: session.question,
        answer: session.answer,
        answersPool: session.answersPool,
        foundAnswers: session.foundAnswers,
        clue: session.clue,
        rewardPoints: session.rewardPoints,
        rewardExp: session.rewardExp,
        attemptsLeft: session.attemptsLeft,
        expiresAt: new Date(session.expiresAt),
      },
      create: {
        userPhone: session.userPhone,
        gameType: session.gameType,
        question: session.question,
        answer: session.answer,
        answersPool: session.answersPool,
        foundAnswers: session.foundAnswers,
        clue: session.clue,
        rewardPoints: session.rewardPoints,
        rewardExp: session.rewardExp,
        attemptsLeft: session.attemptsLeft,
        expiresAt: new Date(session.expiresAt),
      },
    });
  }

  async updateActiveGame(session: ActiveGameState): Promise<void> {
    await this.setActiveGame(session);
  }

  async clearActiveGame(phone: string): Promise<void> {
    await this.prisma.activeGameSession.deleteMany({ where: { userPhone: phone } });
  }

  async countActiveGames(): Promise<number> {
    return this.prisma.activeGameSession.count({
      where: { expiresAt: { gt: new Date() } },
    });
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

    const waiting = await this.prisma.anonSession.findFirst({
      where: { status: 'WAITING', NOT: { userAPhone: phone } },
      orderBy: { startedAt: 'asc' },
    });

    if (waiting) {
      const updated = await this.prisma.anonSession.update({
        where: { id: waiting.id },
        data: { userBPhone: phone, status: 'CHATTING' },
      });
      return {
        status: 'CHATTING',
        partnerPhone: updated.userAPhone,
        session: {
          id: updated.id,
          userAPhone: updated.userAPhone,
          userBPhone: updated.userBPhone,
          status: 'CHATTING',
          agreedProfileShare: updated.agreedProfileShare,
          messageCount: updated.messageCount,
          startedAt: updated.startedAt.toISOString(),
        },
      };
    }

    const created = await this.prisma.anonSession.create({
      data: { userAPhone: phone, status: 'WAITING' },
    });
    return {
      status: 'WAITING',
      session: {
        id: created.id,
        userAPhone: created.userAPhone,
        userBPhone: created.userBPhone,
        status: 'WAITING',
        agreedProfileShare: created.agreedProfileShare,
        messageCount: created.messageCount,
        startedAt: created.startedAt.toISOString(),
      },
    };
  }

  async getActiveAnonSession(phone: string): Promise<AnonSessionDto | null> {
    const row = await this.prisma.anonSession.findFirst({
      where: {
        status: { not: 'ENDED' },
        OR: [{ userAPhone: phone }, { userBPhone: phone }],
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      userAPhone: row.userAPhone,
      userBPhone: row.userBPhone,
      status: row.status as 'WAITING' | 'CHATTING' | 'ENDED',
      agreedProfileShare: row.agreedProfileShare,
      messageCount: row.messageCount,
      startedAt: row.startedAt.toISOString(),
    };
  }

  async stopAnonSession(phone: string): Promise<{ ended: boolean; partnerPhone?: string }> {
    const active = await this.prisma.anonSession.findFirst({
      where: {
        status: { not: 'ENDED' },
        OR: [{ userAPhone: phone }, { userBPhone: phone }],
      },
    });
    if (!active) return { ended: false };
    await this.prisma.anonSession.update({
      where: { id: active.id },
      data: { status: 'ENDED', endedAt: new Date() },
    });
    return {
      ended: true,
      partnerPhone:
        active.userAPhone === phone ? (active.userBPhone ?? undefined) : active.userAPhone,
    };
  }

  async agreeAnonProfileShare(
    phone: string,
  ): Promise<{ agreedBoth: boolean; partnerPhone?: string }> {
    const active = await this.prisma.anonSession.findFirst({
      where: {
        status: 'CHATTING',
        OR: [{ userAPhone: phone }, { userBPhone: phone }],
      },
    });
    if (!active || !active.userBPhone) return { agreedBoth: false };
    const partnerPhone = active.userAPhone === phone ? active.userBPhone : active.userAPhone;
    if (!active.agreedProfileShare) {
      await this.prisma.anonSession.update({
        where: { id: active.id },
        data: { agreedProfileShare: true },
      });
    }
    return { agreedBoth: true, partnerPhone };
  }

  async incrementAnonMessageCount(sessionId: string): Promise<void> {
    await this.prisma.anonSession.updateMany({
      where: { id: sessionId },
      data: { messageCount: { increment: 1 } },
    });
  }

  async resetAllAnonSessions(): Promise<number> {
    const res = await this.prisma.anonSession.updateMany({
      where: { status: { not: 'ENDED' } },
      data: { status: 'ENDED', endedAt: new Date() },
    });
    return res.count;
  }

  async listAnonSessions(): Promise<AnonSessionDto[]> {
    const rows = await this.prisma.anonSession.findMany({
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      userAPhone: row.userAPhone,
      userBPhone: row.userBPhone,
      status: row.status as 'WAITING' | 'CHATTING' | 'ENDED',
      agreedProfileShare: row.agreedProfileShare,
      messageCount: row.messageCount,
      startedAt: row.startedAt.toISOString(),
    }));
  }

  async getOverview(
    botHealth: DashboardOverviewDto['botHealth'],
    queueStats: QueueStatsDto,
  ): Promise<DashboardOverviewDto> {
    const [commands, users, logs, activeGameSessions, activeAnonPairs, waitingAnonQueue] =
      await Promise.all([
        this.listCommands(),
        this.listUsers(),
        this.listLogs(100),
        this.countActiveGames(),
        this.prisma.anonSession.count({ where: { status: 'CHATTING' } }),
        this.prisma.anonSession.count({ where: { status: 'WAITING' } }),
      ]);

    const now = Date.now();
    const activeUsers24h = users.filter(
      (u) => now - new Date(u.lastActiveAt).getTime() <= 86_400_000,
    ).length;

    const totalMessages = logs.length;
    const successCount = logs.filter(
      (l) =>
        l.status === 'SUCCESS' ||
        l.status === 'ANON_RELAY' ||
        l.status === 'GAME_ANSWER' ||
        l.status === 'AUTO_RESPON',
    ).length;
    const avgLatencyMs =
      totalMessages > 0
        ? Math.round(logs.reduce((acc, l) => acc + l.latencyMs, 0) / totalMessages)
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
      const unsupportedLogs = logs.filter((l) => l.status === 'ADAPTER_UNSUPPORTED').length;
      return {
        label,
        inbound: isNow ? base + totalMessages : base,
        outbound: isNow ? base + successCount : Math.round(base * 0.94),
        unsupported: isNow ? unsupportedLogs : (idx % 3) + 1,
      };
    });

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
        activeAnonPairs,
        waitingAnonQueue,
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
      recentLogs: logs.slice(0, 12),
    };
  }

  async close(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
