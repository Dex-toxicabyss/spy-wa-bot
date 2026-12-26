import { z } from 'zod';
import { CommandCategorySchema } from './categories.js';

export const BotModeSchema = z.enum(['public', 'self', 'onlypremium']);
export type BotMode = z.infer<typeof BotModeSchema>;

export const VipTierSchema = z.enum(['FREE', 'PRO', 'ULTIMATE']);
export type VipTier = z.infer<typeof VipTierSchema>;

export const BotConfigSchema = z.object({
  id: z.string().default('default'),
  botName: z.string().min(1).max(40).default('SPY'),
  prefix: z.string().min(1).max(3).default('!'),
  mode: BotModeSchema.default('public'),
  maintenanceMode: z.boolean().default(false),
  defaultDailyPoints: z.number().int().min(0).default(500),
  defaultDailyLimit: z.number().int().min(1).default(25),
  cloudApiOnlyMenu: z.boolean().default(false),
  autoReadMessages: z.boolean().default(true),
  graphVersion: z.string().default('v21.0'),
  dryRunMode: z.boolean().default(true),
  updatedAt: z.string().optional(),
});
export type BotConfigDto = z.infer<typeof BotConfigSchema>;

export const BotConfigUpdateSchema = BotConfigSchema.omit({ id: true, updatedAt: true }).partial();
export type BotConfigUpdateDto = z.infer<typeof BotConfigUpdateSchema>;

export const BotUserSchema = z.object({
  id: z.string(),
  phone: z.string(),
  pushName: z.string(),
  registered: z.boolean(),
  premium: z.boolean(),
  vipTier: VipTierSchema.default('FREE'),
  premiumExpiredAt: z.string().nullable().optional(),
  banned: z.boolean(),
  banReason: z.string().nullable().optional(),
  hideLeaderboard: z.boolean().default(false),
  confessBlocked: z.boolean().default(false),
  gender: z.enum(['male', 'female', 'any']).default('any'),
  level: z.number().int().min(1),
  exp: z.number().int().min(0),
  points: z.number().int().min(0),
  bankBalance: z.number().int().min(0),
  energy: z.number().int().min(0).default(100),
  maxEnergy: z.number().int().min(1).default(100),
  lastEnergyAt: z.string().optional(),
  lastWorkAt: z.string().nullable().optional(),
  guildId: z.string().nullable().optional(),
  limitRemaining: z.number().int().min(0),
  commandCount: z.number().int().min(0),
  lastActiveAt: z.string(),
  createdAt: z.string(),
});
export type BotUserDto = z.infer<typeof BotUserSchema>;

export const UpdateBotUserSchema = z.object({
  pushName: z.string().min(1).max(64).optional(),
  premium: z.boolean().optional(),
  vipTier: VipTierSchema.optional(),
  premiumExpiredAt: z.string().nullable().optional(),
  banned: z.boolean().optional(),
  banReason: z.string().max(200).nullable().optional(),
  hideLeaderboard: z.boolean().optional(),
  confessBlocked: z.boolean().optional(),
  gender: z.enum(['male', 'female', 'any']).optional(),
  pointsDelta: z.number().int().min(-10000000).max(10000000).optional(),
  points: z.number().int().min(0).optional(),
  exp: z.number().int().min(0).optional(),
  limitRemaining: z.number().int().min(0).max(100000).optional(),
});
export type UpdateBotUserDto = z.infer<typeof UpdateBotUserSchema>;

export const LogExecutionStatusSchema = z.enum([
  'SUCCESS',
  'ADAPTER_UNSUPPORTED',
  'DISABLED',
  'BANNED',
  'RATE_LIMITED',
  'INSUFFICIENT_FUNDS',
  'ERROR',
  'ANON_RELAY',
  'GAME_ANSWER',
  'AUTO_RESPON',
]);
export type LogExecutionStatus = z.infer<typeof LogExecutionStatusSchema>;

export const MessageLogSchema = z.object({
  id: z.string(),
  botId: z.string().nullable().optional(),
  waMessageId: z.string().nullable().optional(),
  direction: z.enum(['INBOUND', 'OUTBOUND']),
  senderPhone: z.string(),
  senderName: z.string(),
  rawText: z.string(),
  commandName: z.string().nullable().optional(),
  category: CommandCategorySchema.nullable().optional(),
  adapterUsed: z.enum(['whatsapp-cloud', 'baileys', 'simulator']),
  status: LogExecutionStatusSchema,
  latencyMs: z.number().int().min(0),
  responsePreview: z.string().nullable().optional(),
  payloadJson: z.unknown().optional(),
  createdAt: z.string(),
});
export type MessageLogDto = z.infer<typeof MessageLogSchema>;

export interface CategoryBreakdownItem {
  category: string;
  totalCommands: number;
  cloudApiCommands: number;
  baileysOnlyCommands: number;
  executions: number;
}

export interface TrafficPointDto {
  label: string;
  inbound: number;
  outbound: number;
  unsupported: number;
}

export interface QueueStatsDto {
  mode: 'bullmq' | 'in-process';
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  ffmpegAvailable: boolean;
}

export interface RedeemCodeDto {
  code: string;
  rewardPoints: number;
  rewardLimit: number;
  rewardPremiumDays: number;
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface AutoResponDto {
  keyword: string;
  targetPhone?: string;
  reply: string;
  createdBy: string;
  createdAt: string;
}

export interface DashboardOverviewDto {
  botHealth: {
    status: 'healthy' | 'degraded';
    storageMode: 'postgres' | 'memory';
    redisConnected: boolean;
    queueMode: 'bullmq' | 'in-process';
    graphVersion: string;
    dryRunMode: boolean;
    uptimeSeconds: number;
  };
  metrics: {
    totalCommands: number;
    enabledCommands: number;
    cloudApiSupportedCount: number;
    baileysOnlyCount: number;
    totalUsers: number;
    activeUsers24h: number;
    totalMessages: number;
    successRatePercent: number;
    avgLatencyMs: number;
    totalEconomySupply: number;
    activeGameSessions: number;
    activeAnonPairs: number;
    waitingAnonQueue: number;
  };
  queueStats: QueueStatsDto;
  trafficSeries: TrafficPointDto[];
  categoryBreakdown: CategoryBreakdownItem[];
  topCommands: Array<{ name: string; category: string; usageCount: number; cloudApiSupported: boolean }>;
  recentLogs: MessageLogDto[];
}

export const SimulatorDispatchSchema = z.object({
  senderPhone: z.string().min(6).max(20).default('6281234567890'),
  senderName: z.string().min(1).max(60).default('Raffa'),
  messageText: z.string().min(1).max(4000),
  messageType: z.enum(['text', 'image']).default('text'),
  mediaBase64: z.string().optional(),
});
export type SimulatorDispatchDto = z.infer<typeof SimulatorDispatchSchema>;

export interface SimulatorOutboundMessage {
  type: 'text' | 'image' | 'sticker' | 'document';
  to: string;
  text?: string;
  caption?: string;
  dataUrl?: string;
  filename?: string;
  mediaId?: string;
  timestamp: string;
}

export interface SimulatorDispatchResultDto {
  accepted: boolean;
  executionStatus: LogExecutionStatus;
  latencyMs: number;
  commandMatched: string | null;
  cloudApiSupported: boolean | null;
  outboundMessages: SimulatorOutboundMessage[];
  webhookPayloadSample: unknown;
  logEntry: MessageLogDto;
}

export const BroadcastRequestSchema = z.object({
  message: z.string().min(1).max(2000),
  targetFilter: z.enum(['all', 'registered', 'premium']).default('all'),
  specificPhones: z.array(z.string()).optional(),
});
export type BroadcastRequestDto = z.infer<typeof BroadcastRequestSchema>;

export interface AnonSessionDto {
  id: string;
  userAPhone: string;
  userBPhone: string | null;
  status: 'WAITING' | 'CHATTING' | 'ENDED';
  agreedProfileShare?: boolean;
  messageCount: number;
  startedAt: string;
}

export interface BaileysStatusDto {
  adapterMode: 'cloud' | 'baileys' | 'both';
  connectionStatus: 'disabled' | 'disconnected' | 'connecting' | 'qr_ready' | 'connected' | 'error';
  qrDataUrl: string | null;
  connectedUser: {
    id: string;
    name?: string;
  } | null;
  lastError: string | null;
}

export interface AuthSessionDto {
  authRequired: boolean;
  adminKeyConfigured: boolean;
  isAdmin: boolean;
  multiBotEnabled: boolean;
  maxUserBots: number;
  activeUserBots: number;
  freeMaxBotsPerUser: number;
  premiumMaxBotsPerUser: number;
}

export const CreateHostedBotSchema = z.object({
  botName: z.string().trim().min(2).max(32),
  prefix: z
    .string()
    .trim()
    .min(1)
    .max(2)
    .refine((val) => !/\s/.test(val), 'Prefix tidak boleh mengandung spasi'),
  ownerPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length >= 8 && v.length <= 16, 'Nomor WhatsApp harus 8-16 digit'),
  mode: BotModeSchema.default('public'),
});
export type CreateHostedBotDto = z.infer<typeof CreateHostedBotSchema>;

export const UpdateHostedBotSchema = z.object({
  botName: z.string().trim().min(2).max(32).optional(),
  prefix: z
    .string()
    .trim()
    .min(1)
    .max(2)
    .refine((val) => !/\s/.test(val), 'Prefix tidak boleh mengandung spasi')
    .optional(),
  ownerPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length >= 8 && v.length <= 16, 'Nomor WhatsApp harus 8-16 digit')
    .optional(),
  mode: BotModeSchema.optional(),
});
export type UpdateHostedBotDto = z.infer<typeof UpdateHostedBotSchema>;

export interface HostedBotPublicDto {
  id: string;
  botName: string;
  prefix: string;
  mode: BotMode;
  ownerPhoneMasked: string;
  connectionStatus: BaileysStatusDto['connectionStatus'];
  connectedUser: BaileysStatusDto['connectedUser'];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HostedBotDetailDto extends HostedBotPublicDto {
  ownerPhone: string;
  baileysStatus: BaileysStatusDto;
  recentLogs: MessageLogDto[];
}

export interface InventoryItemDto {
  id: string;
  userPhone: string;
  itemCode: string;
  quantity: number;
  rarity: string;
  updatedAt: string;
}

export interface UserPetDto {
  id: string;
  userPhone: string;
  petType: string;
  name: string;
  level: number;
  exp: number;
  bonusType: string;
}

export interface GuildSummaryDto {
  id: string;
  name: string;
  tag: string;
  leaderPhoneMasked: string;
  level: number;
  treasury: number;
  memberCount: number;
  createdAt: string;
}

export interface ConfessTicketDto {
  id: string;
  senderPhone: string;
  targetPhone: string;
  message: string;
  mediaPath: string | null;
  status: string;
  createdAt: string;
}

export interface QueueCounterDto {
  mode: 'bullmq' | 'in-process';
  waiting: number;
  active: number;
  completed: number;
  failed: number;
}

export interface RpgDashboardOverviewDto {
  leaderboard: Array<{
    rank: number;
    pushName: string;
    phoneMasked: string;
    vipTier: VipTier;
    level: number;
    exp: number;
    walletPoints: number;
    bankBalance: number;
    totalWealth: number;
    petName: string | null;
    guildTag: string | null;
  }>;
  guilds: GuildSummaryDto[];
  economyStats: {
    totalGuilds: number;
    totalPets: number;
    totalInventoryUnits: number;
    totalConfessTickets: number;
    rarityCounts: Record<string, number>;
    topItems: Array<{ itemCode: string; totalQuantity: number; rarity: string }>;
  };
  queues: {
    mediaQueue: QueueStatsDto;
    downloadQueue: QueueCounterDto;
    makerQueue: QueueCounterDto;
  };
}

export const MetaWebhookPayloadSchema = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        id: z.string(),
        changes: z.array(
          z.object({
            field: z.string(),
            value: z.object({
              messaging_product: z.string().optional(),
              metadata: z
                .object({
                  display_phone_number: z.string().optional(),
                  phone_number_id: z.string().optional(),
                })
                .optional(),
              contacts: z
                .array(
                  z.object({
                    profile: z.object({ name: z.string().optional() }).optional(),
                    wa_id: z.string(),
                  }),
                )
                .optional(),
              messages: z
                .array(
                  z.object({
                    from: z.string(),
                    id: z.string(),
                    timestamp: z.string(),
                    type: z.string(),
                    text: z.object({ body: z.string() }).optional(),
                    image: z
                      .object({
                        id: z.string(),
                        mime_type: z.string().optional(),
                        caption: z.string().optional(),
                      })
                      .optional(),
                    audio: z
                      .object({
                        id: z.string(),
                        mime_type: z.string().optional(),
                      })
                      .optional(),
                    video: z
                      .object({
                        id: z.string(),
                        mime_type: z.string().optional(),
                        caption: z.string().optional(),
                      })
                      .optional(),
                    sticker: z
                      .object({
                        id: z.string(),
                        mime_type: z.string().optional(),
                      })
                      .optional(),
                    interactive: z
                      .object({
                        type: z.string().optional(),
                        button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
                        list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
                      })
                      .optional(),
                    context: z
                      .object({
                        from: z.string().optional(),
                        id: z.string().optional(),
                      })
                      .optional(),
                  }),
                )
                .optional(),
              statuses: z.array(z.record(z.unknown())).optional(),
            }),
          }),
        ),
      }),
    )
    .default([]),
});
export type MetaWebhookPayload = z.infer<typeof MetaWebhookPayloadSchema>;
