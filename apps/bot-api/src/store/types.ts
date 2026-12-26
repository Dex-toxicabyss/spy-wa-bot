import type {
  AnonSessionDto,
  AutoResponDto,
  BotConfigDto,
  BotConfigUpdateDto,
  BotMode,
  BotUserDto,
  CommandMetadata,
  CommandUpdateDto,
  ConfessTicketDto,
  DashboardOverviewDto,
  GuildSummaryDto,
  InventoryItemDto,
  MessageLogDto,
  QueueStatsDto,
  RedeemCodeDto,
  RpgDashboardOverviewDto,
  UpdateBotUserDto,
  UserPetDto,
  VipTier,
} from '@spy/shared';

export interface BotUserRecord extends BotUserDto {
  inventory: Record<string, number>;
  stickerPack: string;
  stickerAuthor: string;
  lastDailyAt: string | null;
  lastWeeklyAt: string | null;
  lastWorkAt: string | null;
  lastMonthlyAt: string | null;
}

export interface BotUserMutation extends UpdateBotUserDto {
  registered?: boolean;
  premiumExpiredAt?: string | null;
  vipTier?: VipTier;
  level?: number;
  exp?: number;
  expDelta?: number;
  bankBalance?: number;
  energy?: number;
  maxEnergy?: number;
  lastEnergyAt?: string;
  lastWorkAt?: string | null;
  guildId?: string | null;
  confessBlocked?: boolean;
  inventory?: Record<string, number>;
  stickerPack?: string;
  stickerAuthor?: string;
  lastDailyAt?: string | null;
  lastWeeklyAt?: string | null;
  lastMonthlyAt?: string | null;
  commandCountDelta?: number;
}

export interface ActiveGameState {
  userPhone: string;
  gameType: string;
  question: string;
  answer: string;
  answersPool: string[];
  foundAnswers: string[];
  clue: string;
  rewardPoints: number;
  rewardExp: number;
  attemptsLeft: number;
  expiresAt: string;
}

export interface RedeemResult {
  ok: boolean;
  reason?: string;
  rewardPoints?: number;
  rewardLimit?: number;
  rewardPremiumDays?: number;
  user?: BotUserRecord;
}

export interface HostedBotRecord {
  id: string;
  botName: string;
  prefix: string;
  mode: BotMode;
  ownerPhone: string;
  manageTokenHash: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HostedBotCreateInput {
  id?: string;
  botName: string;
  prefix: string;
  mode: BotMode;
  ownerPhone: string;
  manageTokenHash: string;
}

export interface HostedBotUpdateInput {
  botName?: string;
  prefix?: string;
  mode?: BotMode;
  ownerPhone?: string;
  messageCountDelta?: number;
}

export interface BotStore {
  readonly mode: 'postgres' | 'memory';

  initialize(commands: CommandMetadata[]): Promise<void>;
  getConfig(): Promise<BotConfigDto>;
  updateConfig(patch: BotConfigUpdateDto): Promise<BotConfigDto>;

  listCommands(): Promise<CommandMetadata[]>;
  getCommand(nameOrAlias: string): Promise<CommandMetadata | null>;
  updateCommand(name: string, patch: CommandUpdateDto): Promise<CommandMetadata | null>;
  incrementCommandUsage(name: string): Promise<void>;

  listUsers(): Promise<BotUserRecord[]>;
  getUserByPhone(phone: string): Promise<BotUserRecord | null>;
  getOrCreateUser(phone: string, pushName?: string): Promise<BotUserRecord>;
  updateUser(phone: string, patch: BotUserMutation): Promise<BotUserRecord | null>;
  resetAllLimits(limitValue: number): Promise<number>;
  transferPoints(
    fromPhone: string,
    toPhone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; from?: BotUserRecord; to?: BotUserRecord }>;
  depositPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }>;
  withdrawPoints(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }>;
  atomicPurchase(input: {
    phone: string;
    cost: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
    limitDelta?: number;
    premiumPatch?: { premium: boolean; vipTier: VipTier; premiumExpiredAt: string | null };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }>;
  atomicSellItem(
    phone: string,
    itemCode: string,
    quantity: number,
    earnPoints: number,
  ): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }>;
  atomicSpendAndReward(input: {
    phone: string;
    cost: number;
    rewardPoints: number;
    expDelta: number;
    item?: { itemCode: string; quantity: number; rarity?: string };
  }): Promise<{ ok: boolean; reason?: string; user?: BotUserRecord }>;

  getUserInventory(phone: string): Promise<InventoryItemDto[]>;
  addInventoryItem(
    phone: string,
    itemCode: string,
    quantity: number,
    rarity?: string,
  ): Promise<InventoryItemDto>;

  getUserPet(phone: string): Promise<UserPetDto | null>;
  upsertUserPet(input: {
    userPhone: string;
    petType: string;
    name: string;
    bonusType: string;
    expDelta?: number;
    level?: number;
  }): Promise<UserPetDto>;

  listGuilds(): Promise<GuildSummaryDto[]>;
  getGuildById(id: string): Promise<GuildSummaryDto | null>;
  createGuild(
    leaderPhone: string,
    name: string,
    tag: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }>;
  joinGuild(
    phone: string,
    tagOrName: string,
  ): Promise<{ ok: boolean; reason?: string; guild?: GuildSummaryDto }>;
  leaveGuild(phone: string): Promise<{ ok: boolean; reason?: string }>;
  depositGuildTreasury(
    phone: string,
    amount: number,
  ): Promise<{ ok: boolean; reason?: string; treasury?: number; guildTag?: string }>;

  createConfessTicket(input: {
    senderPhone: string;
    targetPhone: string;
    message: string;
    mediaPath?: string | null;
  }): Promise<ConfessTicketDto>;
  findLatestConfessForTarget(targetPhone: string): Promise<ConfessTicketDto | null>;
  listConfessTickets(limit?: number): Promise<ConfessTicketDto[]>;

  getRpgOverview(queues: RpgDashboardOverviewDto['queues']): Promise<RpgDashboardOverviewDto>;

  createRedeemCode(input: {
    code: string;
    rewardPoints: number;
    rewardLimit: number;
    rewardPremiumDays?: number;
    maxUses?: number;
  }): Promise<RedeemCodeDto>;
  deleteRedeemCode(code: string): Promise<boolean>;
  listRedeemCodes(): Promise<RedeemCodeDto[]>;
  redeemCode(phone: string, code: string): Promise<RedeemResult>;

  addAutoRespon(keyword: string, reply: string, createdBy: string, targetPhone?: string): Promise<AutoResponDto>;
  deleteAutoRespon(keyword: string, targetPhone?: string): Promise<boolean>;
  listAutoRespon(): Promise<AutoResponDto[]>;
  findAutoRespon(text: string, senderPhone?: string): Promise<AutoResponDto | null>;

  checkCooldown(
    phone: string,
    commandName: string,
    cooldownSeconds: number,
  ): Promise<{ allowed: boolean; remainingSeconds: number }>;

  appendLog(entry: Omit<MessageLogDto, 'id' | 'createdAt'>): Promise<MessageLogDto>;
  listLogs(limit?: number, botId?: string | null): Promise<MessageLogDto[]>;

  listHostedBots(): Promise<HostedBotRecord[]>;
  getHostedBot(id: string): Promise<HostedBotRecord | null>;
  createHostedBot(input: HostedBotCreateInput): Promise<HostedBotRecord>;
  updateHostedBot(id: string, patch: HostedBotUpdateInput): Promise<HostedBotRecord | null>;
  deleteHostedBot(id: string): Promise<boolean>;

  getActiveGame(phone: string): Promise<ActiveGameState | null>;
  setActiveGame(session: ActiveGameState): Promise<void>;
  updateActiveGame(session: ActiveGameState): Promise<void>;
  clearActiveGame(phone: string): Promise<void>;
  countActiveGames(): Promise<number>;

  findOrStartAnonSession(
    phone: string,
  ): Promise<{ status: 'WAITING' | 'CHATTING'; partnerPhone?: string; session: AnonSessionDto }>;
  getActiveAnonSession(phone: string): Promise<AnonSessionDto | null>;
  stopAnonSession(phone: string): Promise<{ ended: boolean; partnerPhone?: string }>;
  agreeAnonProfileShare(phone: string): Promise<{ agreedBoth: boolean; partnerPhone?: string }>;
  incrementAnonMessageCount(sessionId: string): Promise<void>;
  resetAllAnonSessions(): Promise<number>;
  listAnonSessions(): Promise<AnonSessionDto[]>;

  getOverview(
    health: DashboardOverviewDto['botHealth'],
    queueStats: QueueStatsDto,
  ): Promise<DashboardOverviewDto>;
  close(): Promise<void>;
}
