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
  type ConfessTicketDto,
  type DashboardOverviewDto,
  type GuildSummaryDto,
  type InventoryItemDto,
  type LogExecutionStatus,
  type MessageLogDto,
  type QueueStatsDto,
  type RedeemCodeDto,
  type RpgDashboardOverviewDto,
  type UserPetDto,
  type VipTier,
} from '@spy/shared';
import type { Redis } from 'ioredis';
import { enrichCommandMetadata } from '../core/registry.js';
import { autoResponKey, decodeAutoResponKey } from './auto-respon-key.js';
import { bestResponseKeyword } from './response-keyword-match.js';
import {
  computeLevelFromExp,
  inferItemRarity,
  maskPhoneNumber,
  resolveVipPatch,
  safeBigIntToNumber,
} from './helpers.js';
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
  private autoResponCache: { rules: AutoResponDto[]; expiresAt: number } | null = null;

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
    return enrichCommandMetadata({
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
    });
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
    vipTier: string;
    premiumExpiredAt: Date | null;
    banned: boolean;
    banReason: string | null;
    hideLeaderboard: boolean;
    confessBlocked: boolean;
    gender: string;
    level: number;
    exp: number;
    points: bigint | number;
    bankBalance: bigint | number;
    energy: number;
    maxEnergy: number;
    lastEnergyAt: Date;
    lastWorkAt: Date | null;
    guildId: string | null;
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
    const tier =
      row.vipTier === 'PRO' || row.vipTier === 'ULTIMATE' ? (row.vipTier as VipTier) : 'FREE';
    return {
      id: row.id,
      phone: row.phone,
      pushName: row.pushName,
      registered: row.registered,
      premium: row.premium,
      vipTier: tier,
      premiumExpiredAt: row.premiumExpiredAt?.toISOString() ?? null,
      banned: row.banned,
      banReason: row.banReason,
      hideLeaderboard: row.hideLeaderboard,
      confessBlocked: row.confessBlocked,
      gender: (row.gender as 'male' | 'female' | 'any') ?? 'any',
      level: row.level,
      exp: row.exp,
      points: safeBigIntToNumber(row.points),
      bankBalance: safeBigIntToNumber(row.bankBalance),
      energy: row.energy,
      maxEnergy: row.maxEnergy,
      lastEnergyAt: row.lastEnergyAt.toISOString(),
      lastWorkAt: row.lastWorkAt?.toISOString() ?? null,
      guildId: row.guildId,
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
        points: BigInt(config.defaultDailyPoints),
        limitRemaining: config.defaultDailyLimit,
      },
    });
    return this.mapUser(row);
  }

  async updateUser(phone: string, patch: BotUserMutation): Promise<BotUserRecord | null> {
    const existing = await this.prisma.botUser.findUnique({ where: { phone } });
    if (!existing) return null;

    const currentPoints = safeBigIntToNumber(existing.points);
    const nextPoints =
      patch.points !== undefined
        ? Math.max(0, patch.points)
        : patch.pointsDelta !== undefined
          ? Math.max(0, currentPoints + patch.pointsDelta)
          : currentPoints;

    const nextExp =
      patch.exp !== undefined
        ? Math.max(0, patch.exp)
        : patch.expDelta !== undefined
          ? Math.max(0, existing.exp + patch.expDelta)
          : existing.exp;
    const computedLevel = patch.level ?? computeLevelFromExp(nextExp);
    const currentTier: VipTier =
      existing.vipTier === 'PRO' || existing.vipTier === 'ULTIMATE'
        ? (existing.vipTier as VipTier)
        : 'FREE';
    const resolvedVip = resolveVipPatch(patch, existing.premium, currentTier);

    const row = await this.prisma.botUser.update({
      where: { phone },
      data: {
        pushName: patch.pushName ?? existing.pushName,
        registered: patch.registered ?? existing.registered,
        premium: resolvedVip.premium,
        vipTier: resolvedVip.vipTier,
        premiumExpiredAt:
          patch.premiumExpiredAt !== undefined
            ? patch.premiumExpiredAt
              ? new Date(patch.premiumExpiredAt)
              : null
            : existing.premiumExpiredAt,
        banned: patch.banned ?? existing.banned,
        banReason: patch.banReason !== undefined ? patch.banReason : existing.banReason,
        hideLeaderboard: patch.hideLeaderboard ?? existing.hideLeaderboard,
        confessBlocked: patch.confessBlocked ?? existing.confessBlocked,
        gender: patch.gender ?? existing.gender,
        points: BigInt(nextPoints),
        bankBalance:
          patch.bankBalance !== undefined
            ? BigInt(Math.max(0, patch.bankBalance))
            : existing.bankBalance,
        energy:
          patch.energy !== undefined
            ? Math.max(0, Math.min(patch.maxEnergy ?? existing.maxEnergy, patch.energy))
            : existing.energy,
        maxEnergy: patch.maxEnergy ?? existing.maxEnergy,
        lastEnergyAt: patch.lastEnergyAt ? new Date(patch.lastEnergyAt) : existing.lastEnergyAt,
        lastWorkAt:
          patch.lastWorkAt !== undefined
            ? patch.lastWorkAt
              ? new Date(patch.lastWorkAt)
              : null
            : existing.lastWorkAt,
        guildId: patch.guildId !== undefined ? patch.guildId : existing.guildId,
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

    const amt = BigInt(amount);
    return this.prisma.$transaction(async (tx) => {
      const debited = await tx.botUser.updateMany({
        where: { phone: fromPhone, points: { gte: amt } },
        data: { points: { decrement: amt } },
      });
      if (debited.count === 0) {
        const exists = await tx.botUser.findUnique({ where: { phone: fromPhone } });
        return {
          ok: false,
          reason: exists ? 'Saldo points tidak mencukupi.' : 'Pengirim tidak ditemukan.',
        };
      }
      const fromRow = await tx.botUser.findUniqueOrThrow({ where: { phone: fromPhone } });
      const toRow = await tx.botUser.upsert({
        where: { phone: toPhone },
        update: { points: { increment: amt } },
        create: { phone: toPhone, pushName: toPhone, points: BigInt(500) + amt },
      });
      return { ok: true, from: this.mapUser(fromRow), to: this.mapUser(toRow) };
    });
  }

  async depositPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah deposit harus lebih dari 0.' };
    const amt = BigInt(amount);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.botUser.updateMany({
        where: { phone, points: { gte: amt } },
        data: { points: { decrement: amt }, bankBalance: { increment: amt } },
      });
      if (updated.count === 0) {
        const exists = await tx.botUser.findUnique({ where: { phone } });
        return {
          ok: false,
          reason: exists ? 'Saldo dompet tidak mencukupi.' : 'Pengguna tidak ditemukan.',
        };
      }
      const row = await tx.botUser.findUniqueOrThrow({ where: { phone } });
      return { ok: true, user: this.mapUser(row) };
    });
  }

  async withdrawPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah penarikan harus lebih dari 0.' };
    const amt = BigInt(amount);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.botUser.updateMany({
        where: { phone, bankBalance: { gte: amt } },
        data: { bankBalance: { decrement: amt }, points: { increment: amt } },
      });
      if (updated.count === 0) {
        const exists = await tx.botUser.findUnique({ where: { phone } });
        return {
          ok: false,
          reason: exists ? 'Saldo Bank ATM tidak mencukupi.' : 'Pengguna tidak ditemukan.',
        };
      }
      const row = await tx.botUser.findUniqueOrThrow({ where: { phone } });
      return { ok: true, user: this.mapUser(row) };
    });
  }

  async atomicPurchase(input: {
    phone: string;
    cost: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
    limitDelta?: number;
    premiumPatch?: { premium: boolean; vipTier: VipTier; premiumExpiredAt: string | null };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    const costBig = BigInt(Math.max(0, input.cost));
    return this.prisma.$transaction(async (tx) => {
      const debited = await tx.botUser.updateMany({
        where: { phone: input.phone, points: { gte: costBig } },
        data: {
          points: { decrement: costBig },
          ...(input.limitDelta ? { limitRemaining: { increment: input.limitDelta } } : {}),
        },
      });
      if (debited.count === 0) {
        return { ok: false, reason: 'Points tidak cukup untuk transaksi ini.' };
      }

      const current = await tx.botUser.findUniqueOrThrow({ where: { phone: input.phone } });
      const nextInv =
        current.inventory && typeof current.inventory === 'object' && !Array.isArray(current.inventory)
          ? { ...(current.inventory as Record<string, number>) }
          : {};

      if (input.item) {
        nextInv[input.item.itemCode] = (nextInv[input.item.itemCode] ?? 0) + input.item.quantity;
        await tx.inventoryItem.upsert({
          where: { userPhone_itemCode: { userPhone: input.phone, itemCode: input.item.itemCode } },
          update: {
            quantity: { increment: input.item.quantity },
            rarity: input.item.rarity ?? inferItemRarity(input.item.itemCode),
          },
          create: {
            userPhone: input.phone,
            itemCode: input.item.itemCode,
            quantity: input.item.quantity,
            rarity: input.item.rarity ?? inferItemRarity(input.item.itemCode),
          },
        });
      }

      const row = await tx.botUser.update({
        where: { phone: input.phone },
        data: {
          ...(input.item ? { inventory: nextInv as Prisma.InputJsonValue } : {}),
          ...(input.premiumPatch
            ? {
                premium: input.premiumPatch.premium,
                vipTier: input.premiumPatch.vipTier,
                premiumExpiredAt: input.premiumPatch.premiumExpiredAt
                  ? new Date(input.premiumPatch.premiumExpiredAt)
                  : null,
              }
            : {}),
        },
      });
      return { ok: true, user: this.mapUser(row) };
    });
  }

  async atomicSellItem(
    phone: string,
    itemCode: string,
    quantity: number,
    earnPoints: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.botUser.findUnique({ where: { phone } });
      if (!current) return { ok: false, reason: 'Pengguna tidak ditemukan.' };
      const inv =
        current.inventory && typeof current.inventory === 'object' && !Array.isArray(current.inventory)
          ? { ...(current.inventory as Record<string, number>) }
          : {};
      const owned = inv[itemCode] ?? 0;
      if (owned < quantity) {
        return { ok: false, reason: `Jumlah ${itemCode} tidak mencukupi.` };
      }
      const remaining = owned - quantity;
      if (remaining <= 0) delete inv[itemCode];
      else inv[itemCode] = remaining;

      await tx.inventoryItem.upsert({
        where: { userPhone_itemCode: { userPhone: phone, itemCode } },
        update: { quantity: Math.max(0, remaining) },
        create: {
          userPhone: phone,
          itemCode,
          quantity: Math.max(0, remaining),
          rarity: inferItemRarity(itemCode),
        },
      });

      const updated = await tx.botUser.update({
        where: { phone },
        data: {
          points: { increment: BigInt(earnPoints) },
          inventory: inv as Prisma.InputJsonValue,
        },
      });
      return { ok: true, user: this.mapUser(updated) };
    });
  }

  async atomicSpendAndReward(input: {
    phone: string;
    cost: number;
    rewardPoints: number;
    expDelta: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }> {
    const costBig = BigInt(Math.max(0, input.cost));
    return this.prisma.$transaction(async (tx) => {
      if (input.cost > 0) {
        const debited = await tx.botUser.updateMany({
          where: { phone: input.phone, points: { gte: costBig } },
          data: { points: { decrement: costBig } },
        });
        if (debited.count === 0) {
          return { ok: false, reason: 'Saldo points tidak mencukupi.' };
        }
      }

      const current = await tx.botUser.findUniqueOrThrow({ where: { phone: input.phone } });
      const nextExp = current.exp + input.expDelta;
      const nextInv =
        current.inventory && typeof current.inventory === 'object' && !Array.isArray(current.inventory)
          ? { ...(current.inventory as Record<string, number>) }
          : {};

      if (input.item && input.item.quantity > 0) {
        nextInv[input.item.itemCode] = (nextInv[input.item.itemCode] ?? 0) + input.item.quantity;
        await tx.inventoryItem.upsert({
          where: { userPhone_itemCode: { userPhone: input.phone, itemCode: input.item.itemCode } },
          update: {
            quantity: { increment: input.item.quantity },
            rarity: input.item.rarity ?? inferItemRarity(input.item.itemCode),
          },
          create: {
            userPhone: input.phone,
            itemCode: input.item.itemCode,
            quantity: input.item.quantity,
            rarity: input.item.rarity ?? inferItemRarity(input.item.itemCode),
          },
        });
      }

      const updated = await tx.botUser.update({
        where: { phone: input.phone },
        data: {
          points: { increment: BigInt(Math.max(0, input.rewardPoints)) },
          exp: nextExp,
          level: computeLevelFromExp(nextExp),
          ...(input.item ? { inventory: nextInv as Prisma.InputJsonValue } : {}),
        },
      });
      return { ok: true, user: this.mapUser(updated) };
    });
  }

  async getUserInventory(phone: string): Promise<InventoryItemDto[]> {
    const rows = await this.prisma.inventoryItem.findMany({
      where: { userPhone: phone, quantity: { gt: 0 } },
      orderBy: { quantity: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      userPhone: r.userPhone,
      itemCode: r.itemCode,
      quantity: r.quantity,
      rarity: r.rarity,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async addInventoryItem(
    phone: string,
    itemCode: string,
    quantity: number,
    rarity?: string,
  ): Promise<InventoryItemDto> {
    const finalRarity = rarity ?? inferItemRarity(itemCode);
    const row = await this.prisma.$transaction(async (tx) => {
      const user = await tx.botUser.findUniqueOrThrow({ where: { phone } });
      const inv =
        user.inventory && typeof user.inventory === 'object' && !Array.isArray(user.inventory)
          ? { ...(user.inventory as Record<string, number>) }
          : {};
      const nextQty = Math.max(0, (inv[itemCode] ?? 0) + quantity);
      if (nextQty <= 0) delete inv[itemCode];
      else inv[itemCode] = nextQty;
      await tx.botUser.update({
        where: { phone },
        data: { inventory: inv as Prisma.InputJsonValue },
      });
      return tx.inventoryItem.upsert({
        where: { userPhone_itemCode: { userPhone: phone, itemCode } },
        update: { quantity: nextQty, rarity: finalRarity },
        create: { userPhone: phone, itemCode, quantity: nextQty, rarity: finalRarity },
      });
    });
    return {
      id: row.id,
      userPhone: row.userPhone,
      itemCode: row.itemCode,
      quantity: row.quantity,
      rarity: row.rarity,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getUserPet(phone: string): Promise<UserPetDto | null> {
    const row = await this.prisma.userPet.findUnique({ where: { userPhone: phone } });
    return row ? { ...row } : null;
  }

  async upsertUserPet(input: {
    userPhone: string;
    petType: string;
    name: string;
    bonusType: string;
    expDelta?: number;
    level?: number;
  }): Promise<UserPetDto> {
    const existing = await this.prisma.userPet.findUnique({ where: { userPhone: input.userPhone } });
    const nextExp = (existing?.exp ?? 0) + (input.expDelta ?? 0);
    const nextLevel = input.level ?? Math.max(1, Math.floor(nextExp / 100) + 1);
    const row = await this.prisma.userPet.upsert({
      where: { userPhone: input.userPhone },
      update: {
        petType: input.petType,
        name: input.name,
        bonusType: input.bonusType,
        exp: nextExp,
        level: nextLevel,
      },
      create: {
        userPhone: input.userPhone,
        petType: input.petType,
        name: input.name,
        bonusType: input.bonusType,
        exp: nextExp,
        level: nextLevel,
      },
    });
    return { ...row };
  }

  async listGuilds(): Promise<GuildSummaryDto[]> {
    const rows = await this.prisma.guild.findMany({
      include: { _count: { select: { members: true } } },
      orderBy: [{ level: 'desc' }, { treasury: 'desc' }],
    });
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      tag: g.tag,
      leaderPhoneMasked: maskPhoneNumber(g.leaderPhone),
      level: g.level,
      treasury: safeBigIntToNumber(g.treasury),
      memberCount: g._count.members,
      createdAt: g.createdAt.toISOString(),
    }));
  }

  async getGuildById(id: string): Promise<GuildSummaryDto | null> {
    const g = await this.prisma.guild.findUnique({
      where: { id },
      include: { _count: { select: { members: true } } },
    });
    if (!g) return null;
    return {
      id: g.id,
      name: g.name,
      tag: g.tag,
      leaderPhoneMasked: maskPhoneNumber(g.leaderPhone),
      level: g.level,
      treasury: safeBigIntToNumber(g.treasury),
      memberCount: g._count.members,
      createdAt: g.createdAt.toISOString(),
    };
  }

  async createGuild(
    leaderPhone: string,
    name: string,
    tag: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }> {
    const cleanName = name.trim();
    const cleanTag = tag.trim().toUpperCase();
    const exists = await this.prisma.guild.findFirst({
      where: { OR: [{ name: cleanName }, { tag: cleanTag }] },
    });
    if (exists) return { ok: false, reason: 'Nama atau Tag Guild sudah digunakan.' };

    const created = await this.prisma.$transaction(async (tx) => {
      const g = await tx.guild.create({
        data: { name: cleanName, tag: cleanTag, leaderPhone },
      });
      await tx.botUser.update({
        where: { phone: leaderPhone },
        data: { guildId: g.id },
      });
      return g;
    });
    return { ok: true, guild: (await this.getGuildById(created.id)) ?? undefined };
  }

  async joinGuild(
    phone: string,
    tagOrName: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }> {
    const q = tagOrName.trim();
    const found = await this.prisma.guild.findFirst({
      where: {
        OR: [{ tag: { equals: q, mode: 'insensitive' } }, { name: { equals: q, mode: 'insensitive' } }],
      },
    });
    if (!found) return { ok: false, reason: 'Guild tidak ditemukan.' };
    await this.prisma.botUser.update({ where: { phone }, data: { guildId: found.id } });
    return { ok: true, guild: (await this.getGuildById(found.id)) ?? undefined };
  }

  async leaveGuild(phone: string): Promise<{ ok: boolean; reason?: string }> {
    const user = await this.prisma.botUser.findUnique({ where: { phone } });
    if (!user?.guildId) return { ok: false, reason: 'Kamu belum bergabung di guild mana pun.' };
    await this.prisma.botUser.update({ where: { phone }, data: { guildId: null } });
    return { ok: true };
  }

  async depositGuildTreasury(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; treasury?: number; guildTag?: string }> {
    if (amount <= 0) return { ok: false, reason: 'Jumlah donasi harus lebih dari 0.' };
    const amt = BigInt(amount);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.botUser.findUnique({ where: { phone } });
      if (!user?.guildId) return { ok: false, reason: 'Kamu belum tergabung di Guild.' };
      const debited = await tx.botUser.updateMany({
        where: { phone, points: { gte: amt } },
        data: { points: { decrement: amt } },
      });
      if (debited.count === 0) return { ok: false, reason: 'Saldo points tidak mencukupi.' };
      const guild = await tx.guild.update({
        where: { id: user.guildId },
        data: { treasury: { increment: amt } },
      });
      const treasuryNum = safeBigIntToNumber(guild.treasury);
      const nextLevel = Math.max(guild.level, Math.floor(treasuryNum / 5000) + 1);
      if (nextLevel > guild.level) {
        await tx.guild.update({ where: { id: guild.id }, data: { level: nextLevel } });
      }
      return { ok: true, treasury: treasuryNum, guildTag: guild.tag };
    });
  }

  async createConfessTicket(input: {
    senderPhone: string;
    targetPhone: string;
    message: string;
    mediaPath?: string | null;
  }): Promise<ConfessTicketDto> {
    const row = await this.prisma.confessTicket.create({
      data: {
        senderPhone: input.senderPhone,
        targetPhone: input.targetPhone,
        message: input.message,
        mediaPath: input.mediaPath ?? null,
        status: 'DELIVERED',
      },
    });
    return {
      id: row.id,
      senderPhone: row.senderPhone,
      targetPhone: row.targetPhone,
      message: row.message,
      mediaPath: row.mediaPath,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async findLatestConfessForTarget(targetPhone: string): Promise<ConfessTicketDto | null> {
    const row = await this.prisma.confessTicket.findFirst({
      where: { targetPhone },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return null;
    return {
      id: row.id,
      senderPhone: row.senderPhone,
      targetPhone: row.targetPhone,
      message: row.message,
      mediaPath: row.mediaPath,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listConfessTickets(limit = 50): Promise<ConfessTicketDto[]> {
    const rows = await this.prisma.confessTicket.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      senderPhone: row.senderPhone,
      targetPhone: row.targetPhone,
      message: row.message,
      mediaPath: row.mediaPath,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async getRpgOverview(
    queues: RpgDashboardOverviewDto['queues'],
  ): Promise<RpgDashboardOverviewDto> {
    const [users, guilds, pets, invItems, totalConfessTickets] = await Promise.all([
      this.listUsers(),
      this.listGuilds(),
      this.prisma.userPet.findMany(),
      this.prisma.inventoryItem.findMany({ where: { quantity: { gt: 0 } } }),
      this.prisma.confessTicket.count(),
    ]);

    const petMap = new Map(pets.map((p) => [p.userPhone, p.name]));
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
      petName: petMap.get(u.phone) ?? null,
      guildTag: u.guildId ? (guildMap.get(u.guildId) ?? null) : null,
    }));

    const rarityCounts: Record<string, number> = { COMMON: 0, UNCOMMON: 0, RARE: 0, EPIC: 0, LEGENDARY: 0 };
    const itemTotals = new Map<string, { totalQuantity: number; rarity: string }>();
    let totalInventoryUnits = 0;

    for (const item of invItems) {
      totalInventoryUnits += item.quantity;
      rarityCounts[item.rarity] = (rarityCounts[item.rarity] ?? 0) + item.quantity;
      const prev = itemTotals.get(item.itemCode) ?? { totalQuantity: 0, rarity: item.rarity };
      itemTotals.set(item.itemCode, { totalQuantity: prev.totalQuantity + item.quantity, rarity: item.rarity });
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
        totalPets: pets.length,
        totalInventoryUnits,
        totalConfessTickets,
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
          points: { increment: BigInt(redeem.rewardPoints) },
          limitRemaining: { increment: redeem.rewardLimit },
          ...(redeem.rewardPremiumDays > 0
            ? {
                premium: true,
                vipTier: 'PRO',
                premiumExpiredAt: new Date(Date.now() + redeem.rewardPremiumDays * 86_400_000),
              }
            : {}),
        },
        create: {
          phone,
          pushName: phone,
          points: BigInt(500 + redeem.rewardPoints),
          limitRemaining: 25 + redeem.rewardLimit,
          premium: redeem.rewardPremiumDays > 0,
          vipTier: redeem.rewardPremiumDays > 0 ? 'PRO' : 'FREE',
          premiumExpiredAt:
            redeem.rewardPremiumDays > 0
              ? new Date(Date.now() + redeem.rewardPremiumDays * 86_400_000)
              : null,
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

  async addAutoRespon(keyword: string, reply: string, createdBy: string, targetPhone?: string): Promise<AutoResponDto> {
    const clean = autoResponKey(keyword, targetPhone);
    const row = await this.prisma.autoRespon.upsert({
      where: { keyword: clean },
      update: { reply: reply.trim(), createdBy },
      create: { keyword: clean, reply: reply.trim(), createdBy },
    });
    this.autoResponCache = null;
    return {
      ...decodeAutoResponKey(row.keyword),
      reply: row.reply,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async deleteAutoRespon(keyword: string, targetPhone?: string): Promise<boolean> {
    const res = await this.prisma.autoRespon.deleteMany({
      where: { keyword: autoResponKey(keyword, targetPhone) },
    });
    this.autoResponCache = null;
    return res.count > 0;
  }

  async listAutoRespon(): Promise<AutoResponDto[]> {
    if (this.autoResponCache && this.autoResponCache.expiresAt > Date.now()) {
      return this.autoResponCache.rules;
    }
    const rows = await this.prisma.autoRespon.findMany({ orderBy: { createdAt: 'desc' } });
    const rules = rows.map((r) => ({
      ...decodeAutoResponKey(r.keyword),
      reply: r.reply,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }));
    this.autoResponCache = { rules, expiresAt: Date.now() + 10_000 };
    return rules;
  }

  async findAutoRespon(text: string, senderPhone?: string): Promise<AutoResponDto | null> {
    const rules = await this.listAutoRespon();
    const targeted = senderPhone
      ? bestResponseKeyword(rules.filter((rule) => rule.targetPhone === senderPhone), text)
      : null;
    return targeted ?? bestResponseKeyword(rules.filter((rule) => !rule.targetPhone), text);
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
