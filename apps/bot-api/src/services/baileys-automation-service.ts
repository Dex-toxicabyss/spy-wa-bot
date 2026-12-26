import crypto from 'node:crypto';
import type { WAMessage } from 'baileys';
import type { Redis } from 'ioredis';

export interface CachedWaMessage {
  id: string;
  chatId: string;
  senderJid: string;
  senderAltJid?: string;
  senderPhone: string;
  senderName: string;
  isGroup: boolean;
  fromMe: boolean;
  text: string;
  mediaType?: 'image' | 'video' | 'sticker' | 'audio' | 'document';
  mediaBufferB64?: string;
  mimeType?: string;
  fileName?: string;
  timestamp: number;
  rawMessage?: WAMessage;
  isBotRecovery?: boolean;
  recoveryDepth?: number;
  fromHistorySync?: boolean;
}

export interface GroupTransactionItem {
  id: string;
  buyerPhone: string;
  status: 'PROSES' | 'DONE' | 'BATAL';
  note: string;
  createdAt: number;
}

export interface GroupConfigState {
  antidelete: boolean;
  antiedit: boolean;
  antilink: boolean;
  antitoxic: boolean;
  antibadword: boolean;
  badwords: string[];
  antilinkchannel: boolean;
  antiluar: boolean;
  antispam: boolean;
  antisticker: boolean;
  antitagall: boolean;
  antitagsw: boolean;
  antiviewonce: boolean;
  antivirtex: boolean;
  antiwame: boolean;
  antibot: boolean;
  antikudeta: boolean;
  whitelistkudeta: string[];
  welcome: boolean;
  welcomeMsg: string;
  goodbye: boolean;
  byeMsg: string;
  welcomeType: 'text' | 'card';
  rules: string;
  mute: boolean;
  botDisabled: boolean;
  levelling: boolean;
  promotedetector: boolean;
  demotedetector: boolean;
  totalpesanEnabled: boolean;
  captchaEnabled: boolean;
  maxWarn: number;
  warnings: Record<string, number>;
  blacklist: string[];
  listRespon: Record<string, string>;
  tagGroups: Record<string, string[]>;
  absenTitle: string | null;
  absenUsers: string[];
  voteState: { topic: string; yes: string[]; no: string[]; neutral: string[] } | null;
  trxTemplates: { proses: string; done: string; batal: string };
  transactions: GroupTransactionItem[];
  birthdays: Record<string, string>;
  groupSchedule: {
    openTime?: string;
    closeTime?: string;
    closeAt?: number;
    openAt?: number;
    openText?: string;
    closeText?: string;
    lastOpenDate?: string;
    lastCloseDate?: string;
  };
  sewaExpiresAt: number | null;
  groupLimitOverride: number | null;
  groupPremium: boolean;
  memberMsgCounts: Record<string, number>;
  memberLastActive: Record<string, number>;
}

export type GroupBooleanFlagKey = {
  [K in keyof GroupConfigState]: GroupConfigState[K] extends boolean ? K : never;
}[keyof GroupConfigState];

export interface ScheduledAlarm {
  id: string;
  name: string;
  chatId: string;
  ownerPhone: string;
  timeHHMM: string;
  enabled: boolean;
  lastTriggeredDate?: string;
}

export interface ScheduledReminder {
  id: string;
  name: string;
  chatId: string;
  ownerPhone: string;
  triggerAt: number;
  label: string;
}

export interface ScheduledMessageJob {
  id: string;
  chatId: string;
  text: string;
  timeHHMM?: string;
  triggerAt: number;
  daily: boolean;
  lastTriggeredDate?: string;
}

export interface GlobalBotSettingsState {
  autoread: boolean;
  autotyping: boolean;
  anticall: boolean;
  anticallNumbers: Record<string, boolean>;
  globalGroupFlags: Partial<Record<GroupBooleanFlagKey, boolean>>;
  stickerReplies: Record<string, string>;
  readsw: boolean;
  antideletepc: boolean;
  antieditpc?: boolean;
  antideleteself: boolean;
  markonline: boolean;
  onlygroup: boolean;
  onlyindo: boolean;
  pconlyprem: boolean;
  modesewa: 'ignore' | 'warn';
  typo: boolean;
  autochatai: boolean;
  menuMode: 'full' | 'compact' | 'category';
  menuImageBase64: string | null;
  blacklistGlobal: string[];
  allowedGroups: string[];
  afkUsers: Record<string, { reason: string; since: number }>;
  afkUsersByGroup: Record<string, Record<string, { reason: string; since: number }>>;
  aiMemories: Record<string, string[]>;
  alarms: ScheduledAlarm[];
  reminders: ScheduledReminder[];
  scheduledMessages: ScheduledMessageJob[];
  groups: Record<string, GroupConfigState>;
}

function createDefaultGroupState(): GroupConfigState {
  return {
    antidelete: false,
    antiedit: false,
    antilink: false,
    antitoxic: false,
    antibadword: false,
    badwords: ['anjing', 'bangsat', 'kontol', 'memek', 'tolol', 'goblok'],
    antilinkchannel: false,
    antiluar: false,
    antispam: false,
    antisticker: false,
    antitagall: false,
    antitagsw: false,
    antiviewonce: false,
    antivirtex: false,
    antiwame: false,
    antibot: false,
    antikudeta: false,
    whitelistkudeta: [],
    welcome: false,
    welcomeMsg: '👋 Selamat datang @user di *@group*!\nSemoga betah ya!',
    goodbye: false,
    byeMsg: '👋 Sampai jumpa @user, semoga sukses selalu!',
    welcomeType: 'text',
    rules: '',
    mute: false,
    botDisabled: false,
    levelling: false,
    promotedetector: false,
    demotedetector: false,
    totalpesanEnabled: true,
    captchaEnabled: false,
    maxWarn: 3,
    warnings: {},
    blacklist: [],
    listRespon: {},
    tagGroups: {},
    absenTitle: null,
    absenUsers: [],
    voteState: null,
    trxTemplates: {
      proses: [
        '╭───「 *TRANSAKSI DIPROSES* 」',
        '│ • Order ID: `{id}`',
        '│ • Catatan: {note}',
        '╰──────────────────────',
        '_Pesanan sedang dikerjakan oleh admin._',
      ].join('\n'),
      done: [
        '╭───「 *TRANSAKSI SELESAI* 」',
        '│ • Order ID: `{id}`',
        '│ • Catatan: {note}',
        '╰──────────────────────',
        '_Terima kasih telah bertransaksi di grup ini._',
      ].join('\n'),
      batal: [
        '╭───「 *TRANSAKSI DIBATALKAN* 」',
        '│ • Order ID: `{id}`',
        '│ • Catatan: {note}',
        '╰──────────────────────',
        '_Hubungi admin grup jika butuh info lanjutan._',
      ].join('\n'),
    },
    transactions: [],
    birthdays: {},
    groupSchedule: {},
    sewaExpiresAt: null,
    groupLimitOverride: null,
    groupPremium: false,
    memberMsgCounts: {},
    memberLastActive: {},
  };
}

function createDefaultState(): GlobalBotSettingsState {
  return {
    autoread: false,
    autotyping: false,
    anticall: false,
    anticallNumbers: {},
    globalGroupFlags: {},
    stickerReplies: {},
    readsw: false,
    antideletepc: false,
    antideleteself: false,
    markonline: true,
    onlygroup: false,
    onlyindo: false,
    pconlyprem: false,
    modesewa: 'ignore',
    typo: false,
    autochatai: false,
    menuMode: 'full',
    menuImageBase64: null,
    blacklistGlobal: [],
    allowedGroups: [],
    afkUsers: {},
    afkUsersByGroup: {},
    aiMemories: {},
    alarms: [],
    reminders: [],
    scheduledMessages: [],
    groups: {},
  };
}

export interface PendingCaptcha {
  groupId: string;
  userJid: string;
  code: string;
  expiresAt: number;
}

export class BaileysAutomationService {
  private readonly redis: Redis | null;
  private readonly states = new Map<string, GlobalBotSettingsState>();
  private readonly messageCache = new Map<string, CachedWaMessage>();
  private readonly messageByIdCache = new Map<string, CachedWaMessage>();
  private readonly processedRevokes = new Set<string>();
  private readonly spamStreaks = new Map<string, { senderPhone: string; count: number; lastAt: number }>();
  private readonly adminDemoteWindows = new Map<string, number[]>();
  private readonly captchas = new Map<string, PendingCaptcha>();
  private readonly messageSenders = new Map<
    string,
    (chatId: string, text: string) => Promise<void>
  >();
  private readonly groupControllers = new Map<
    string,
    (groupId: string, open: boolean, announcementText?: string) => Promise<void>
  >();
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(redis: Redis | null) {
    this.redis = redis;
  }

  private redisKey(ns: string): string {
    return `spy:automation:${ns}`;
  }

  async getState(namespace = 'main'): Promise<GlobalBotSettingsState> {
    let current = this.states.get(namespace);
    if (!current && this.redis) {
      const raw = await this.redis.get(this.redisKey(namespace)).catch(() => null);
      if (raw) {
        try {
          current = { ...createDefaultState(), ...(JSON.parse(raw) as Partial<GlobalBotSettingsState>) };
          this.states.set(namespace, current);
        } catch {
          // fallback to default
        }
      }
    }
    if (!current) {
      current = createDefaultState();
      this.states.set(namespace, current);
    }
    return current;
  }

  async getGroupState(namespace: string, groupId: string): Promise<GroupConfigState> {
    const root = await this.getState(namespace);
    if (!root.groups[groupId]) {
      root.groups[groupId] = { ...createDefaultGroupState(), ...root.globalGroupFlags };
    } else {
      root.groups[groupId] = { ...createDefaultGroupState(), ...root.groups[groupId] };
    }
    return root.groups[groupId]!;
  }

  async persistState(namespace = 'main'): Promise<void> {
    const state = await this.getState(namespace);
    if (this.redis) {
      await this.redis.set(this.redisKey(namespace), JSON.stringify(state)).catch(() => {});
    }
  }

  private redisMsgKey(ns: string, chatId: string, messageId: string): string {
    return `spy:msgcache:${ns}:${chatId}:${messageId}`;
  }

  private redisMsgByIdKey(ns: string, messageId: string): string {
    return `spy:msgcache:${ns}:id:${messageId}`;
  }

  cacheMessage(namespace: string, msg: CachedWaMessage): void {
    const key = `${namespace}:${msg.chatId}:${msg.id}`;
    const byIdKey = `${namespace}:${msg.id}`;
    this.messageCache.set(key, msg);
    this.messageByIdCache.set(byIdKey, msg);
    if (this.messageCache.size > 20_000) {
      const oldest = this.messageCache.keys().next().value;
      if (oldest) this.messageCache.delete(oldest);
    }
    if (this.messageByIdCache.size > 20_000) {
      const oldest = this.messageByIdCache.keys().next().value;
      if (oldest) this.messageByIdCache.delete(oldest);
    }

    if (this.redis) {
      const compact: CachedWaMessage = {
        id: msg.id,
        chatId: msg.chatId,
        senderJid: msg.senderJid,
        senderAltJid: msg.senderAltJid,
        senderPhone: msg.senderPhone,
        senderName: msg.senderName,
        isGroup: msg.isGroup,
        fromMe: msg.fromMe,
        text: msg.text,
        mediaType: msg.mediaType,
        mediaBufferB64:
          msg.mediaBufferB64 && msg.mediaBufferB64.length <= 180_000
            ? msg.mediaBufferB64
            : undefined,
        mimeType: msg.mimeType,
        fileName: msg.fileName,
        timestamp: msg.timestamp,
        ...(msg.isBotRecovery ? { isBotRecovery: true } : {}),
        ...(msg.recoveryDepth !== undefined ? { recoveryDepth: msg.recoveryDepth } : {}),
      };
      const serialized = JSON.stringify(compact);
      void this.redis
        .set(this.redisMsgKey(namespace, msg.chatId, msg.id), serialized, 'EX', 86_400)
        .catch(() => {});
      void this.redis
        .set(this.redisMsgByIdKey(namespace, msg.id), serialized, 'EX', 86_400)
        .catch(() => {});
    }
  }

  getCachedMessage(namespace: string, chatId: string, messageId: string): CachedWaMessage | null {
    return (
      this.messageCache.get(`${namespace}:${chatId}:${messageId}`) ??
      this.messageByIdCache.get(`${namespace}:${messageId}`) ??
      null
    );
  }

  async getCachedMessageAsync(
    namespace: string,
    chatId: string,
    messageId: string,
  ): Promise<CachedWaMessage | null> {
    const ramHit = this.getCachedMessage(namespace, chatId, messageId);
    if (ramHit) return ramHit;
    if (!this.redis) return null;

    const raw =
      (await this.redis.get(this.redisMsgKey(namespace, chatId, messageId)).catch(() => null)) ??
      (await this.redis.get(this.redisMsgByIdKey(namespace, messageId)).catch(() => null));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as CachedWaMessage;
      this.messageCache.set(`${namespace}:${parsed.chatId}:${messageId}`, parsed);
      this.messageByIdCache.set(`${namespace}:${messageId}`, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  markRevokeHandled(namespace: string, messageId: string): boolean {
    const key = `${namespace}:${messageId}`;
    if (this.processedRevokes.has(key)) return false;
    this.processedRevokes.add(key);
    if (this.processedRevokes.size > 10_000) {
      const oldest = this.processedRevokes.values().next().value;
      if (oldest) this.processedRevokes.delete(oldest);
    }
    return true;
  }

  recordSpamTick(namespace: string, chatId: string, userPhone: string): number {
    const key = `${namespace}:${chatId}`;
    const now = Date.now();
    const previous = this.spamStreaks.get(key);
    const count = previous?.senderPhone === userPhone && now - previous.lastAt <= 10_000
      ? previous.count + 1 : 1;
    this.spamStreaks.delete(key);
    this.spamStreaks.set(key, { senderPhone: userPhone, count, lastAt: now });
    if (this.spamStreaks.size > 10_000) {
      const oldest = this.spamStreaks.keys().next().value;
      if (oldest) this.spamStreaks.delete(oldest);
    }
    return count;
  }

  recordAdminDemote(namespace: string, chatId: string, actorJid: string): number {
    const key = `${namespace}:${chatId}:${actorJid}`;
    const now = Date.now();
    const recent = (this.adminDemoteWindows.get(key) ?? []).filter((ts) => now - ts < 20_000);
    recent.push(now);
    this.adminDemoteWindows.set(key, recent);
    return recent.length;
  }

  setPendingCaptcha(namespace: string, groupId: string, userJid: string): PendingCaptcha {
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const entry: PendingCaptcha = {
      groupId,
      userJid,
      code,
      expiresAt: Date.now() + 90_000,
    };
    this.captchas.set(`${namespace}:${groupId}:${userJid}`, entry);
    return entry;
  }

  getPendingCaptcha(namespace: string, groupId: string, userJid: string): PendingCaptcha | null {
    const key = `${namespace}:${groupId}:${userJid}`;
    const entry = this.captchas.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.captchas.delete(key);
      return null;
    }
    return entry;
  }

  clearPendingCaptcha(namespace: string, groupId: string, userJid: string): void {
    this.captchas.delete(`${namespace}:${groupId}:${userJid}`);
  }

  async addMemoryNote(namespace: string, phone: string, note: string): Promise<string[]> {
    const state = await this.getState(namespace);
    const list = state.aiMemories[phone] ?? [];
    list.push(note);
    state.aiMemories[phone] = list.slice(-12);
    await this.persistState(namespace);
    return state.aiMemories[phone]!;
  }

  registerSender(
    namespace: string,
    senderFn: (chatId: string, text: string) => Promise<void>,
  ): void {
    this.messageSenders.set(namespace, senderFn);
    if (!this.schedulerTimer) {
      this.schedulerTimer = setInterval(() => {
        void this.tickSchedulers();
      }, 25_000);
      this.schedulerTimer.unref();
    }
  }

  registerGroupController(
    namespace: string,
    controllerFn: (groupId: string, open: boolean, announcementText?: string) => Promise<void>,
  ): void {
    this.groupControllers.set(namespace, controllerFn);
  }

  unregisterSender(namespace: string): void {
    this.messageSenders.delete(namespace);
    this.groupControllers.delete(namespace);
  }

  async tickSchedulers(): Promise<void> {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const dateKey = now.toISOString().slice(0, 10);
    const nowMs = now.getTime();

    for (const [ns, state] of this.states.entries()) {
      const sendFn = this.messageSenders.get(ns);
      if (!sendFn) continue;

      let dirty = false;

      // Alarms
      for (const alarm of state.alarms) {
        if (alarm.enabled && alarm.timeHHMM === hhmm && alarm.lastTriggeredDate !== dateKey) {
          alarm.lastTriggeredDate = dateKey;
          dirty = true;
          await sendFn(alarm.chatId, `⏰ *ALARM [${alarm.name}]:* Waktunya (${alarm.timeHHMM})!`).catch(
            () => {},
          );
        }
      }

      // One-shot reminders
      const remainingReminders: ScheduledReminder[] = [];
      for (const rem of state.reminders) {
        if (rem.triggerAt <= nowMs) {
          dirty = true;
          await sendFn(rem.chatId, `🔔 *PENGINGAT [${rem.name}]:* ${rem.label}`).catch(() => {});
        } else {
          remainingReminders.push(rem);
        }
      }
      state.reminders = remainingReminders;

      // Scheduled messages (!jadwalpesan)
      const nextScheduled: ScheduledMessageJob[] = [];
      for (const job of state.scheduledMessages) {
        if (job.daily) {
          if (job.timeHHMM === hhmm && job.lastTriggeredDate !== dateKey) {
            job.lastTriggeredDate = dateKey;
            dirty = true;
            await sendFn(job.chatId, `📅 *Pesan Terjadwal:*\n${job.text}`).catch(() => {});
          }
          nextScheduled.push(job);
        } else if (job.triggerAt <= nowMs) {
          dirty = true;
          await sendFn(job.chatId, `📅 *Pesan Terjadwal:*\n${job.text}`).catch(() => {});
        } else {
          nextScheduled.push(job);
        }
      }
      state.scheduledMessages = nextScheduled;

      // Group Schedules (daily open/close HH:mm & temporary grouptime timers)
      const groupCtrl = this.groupControllers.get(ns);
      if (groupCtrl) {
        for (const [gid, grp] of Object.entries(state.groups)) {
          const sched = grp.groupSchedule;
          if (sched.openTime && sched.openTime === hhmm && sched.lastOpenDate !== dateKey) {
            sched.lastOpenDate = dateKey;
            dirty = true;
            await groupCtrl(gid, true, sched.openText ?? '🔓 Grup dibuka sesuai jadwal harian!').catch(
              () => {},
            );
          }
          if (sched.closeTime && sched.closeTime === hhmm && sched.lastCloseDate !== dateKey) {
            sched.lastCloseDate = dateKey;
            dirty = true;
            await groupCtrl(gid, false, sched.closeText ?? '🔒 Grup ditutup sesuai jadwal harian.').catch(
              () => {},
            );
          }
          if (sched.openAt && sched.openAt <= nowMs) {
            sched.openAt = undefined;
            dirty = true;
            await groupCtrl(gid, true, sched.openText ?? '🔓 Waktu tutup sementara selesai, grup dibuka kembali.').catch(
              () => {},
            );
          }
          if (sched.closeAt && sched.closeAt <= nowMs) {
            sched.closeAt = undefined;
            dirty = true;
            await groupCtrl(gid, false, sched.closeText ?? '🔒 Waktu buka sementara selesai, grup ditutup kembali.').catch(
              () => {},
            );
          }
        }
      }

      if (dirty) {
        await this.persistState(ns);
      }
    }
  }

  close(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.messageSenders.clear();
    this.groupControllers.clear();
  }
}
