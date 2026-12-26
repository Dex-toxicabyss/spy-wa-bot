import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BaileysStatusDto } from '@spy/shared';
import makeWASocket, {
  type BinaryNode,
  Browsers,
  type Contact,
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  type GroupMetadata,
  type GroupParticipant,
  type LIDMapping,
  type WASocket,
  type WAMessage,
  WAMessageStubType,
  type proto,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import type {
  BaileysAutomationService,
  CachedWaMessage,
} from '../services/baileys-automation-service.js';
import { formatWibTime, spyCard } from '../core/formatter.js';
import { detectVirtexPayload } from '../utils/virtex-detector.js';
import { containsExternalLink } from '../utils/link-detector.js';
import { stickerReplyKey } from '../utils/sticker-reply.js';
import {
  downloadWaMediaBuffer,
  hasViewOnceWrapper,
  unwrapSingleWaWrapper,
  unwrapWaMessageContent,
} from '../utils/wa-media.js';
import type { AdapterSendResult, MediaUploadResult, MessagingAdapter } from './types.js';

export interface BaileysInboundEvent {
  senderPhone: string;
  senderName: string;
  replyJid: string;
  messageText: string;
  waMessageId?: string;
  mediaBase64?: string;
  quotedText?: string;
  isGroup: boolean;
  rawMessage: WAMessage;
}

export interface BaileysAdapterOptions {
  authDir: string;
  adapterMode: 'cloud' | 'baileys' | 'both';
  namespace?: string;
  automation?: BaileysAutomationService;
  ownerNumbers?: () => string[];
  maxUnlinkedQrCycles?: number;
  mediaDownloader?: (msg: WAMessage, sock: WASocket) => Promise<Buffer | undefined>;
  onMessage: (event: BaileysInboundEvent) => Promise<void>;
}

const MAX_CACHE_MEDIA_BYTES = 2 * 1024 * 1024;
const DEFAULT_BOUNDED_ID_LIMIT = 5_000;
const EARLY_REVOKE_TTL_MS = 15_000;
const MAX_EARLY_REVOKES = 5_000;
const REVOKE_MISS_RETRY_ATTEMPTS = 10;
const GROUP_SUBJECT_CACHE_TTL_MS = 60_000;
const MAX_RECOVERY_CHAIN_DEPTH = 100;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const HISTORY_SYNC_MAX_AGE_SEC = 24 * 60 * 60;
const MAX_SENT_PAYLOADS = 500;
const MAX_CONTACT_MAPPINGS = 5_000;

function nonEmptyJid(...candidates: Array<string | null | undefined>): string | undefined {
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function stripDeviceSuffix(jid: string): string {
  const trimmed = jid.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return trimmed;
  const local = trimmed.slice(0, atIdx).split(':')[0] ?? '';
  const domain = trimmed.slice(atIdx + 1);
  return local ? `${local}@${domain}` : trimmed;
}

function isLidJid(jid?: string | null): boolean {
  return Boolean(jid && stripDeviceSuffix(jid).endsWith('@lid'));
}

function isDirectPnJid(jid?: string | null): boolean {
  if (!jid) return false;
  const norm = stripDeviceSuffix(jid);
  return norm.endsWith('@s.whatsapp.net') || norm.endsWith('@c.us');
}

function isDirectChatJid(jid?: string | null): boolean {
  return isLidJid(jid) || isDirectPnJid(jid);
}

function extractJidFromStubParam(param: unknown): string | undefined {
  if (typeof param === 'string') {
    const trimmed = param.trim();
    return trimmed.includes('@') ? trimmed : undefined;
  }
  if (param && typeof param === 'object') {
    const rec = param as { phoneNumber?: unknown; pn?: unknown; id?: unknown; lid?: unknown };
    return nonEmptyJid(
      typeof rec.phoneNumber === 'string' && rec.phoneNumber.includes('@') ? rec.phoneNumber : undefined,
      typeof rec.pn === 'string' && rec.pn.includes('@') ? rec.pn : undefined,
      typeof rec.id === 'string' && rec.id.includes('@') ? rec.id : undefined,
      typeof rec.lid === 'string' && rec.lid.includes('@') ? rec.lid : undefined,
    );
  }
  return undefined;
}

type PendingEarlyEvent =
  | {
      kind: 'revoke';
      chatId: string;
      actorJid: string;
      isAdminRevoke: boolean;
      actorAltJid?: string;
      expiresAt: number;
    }
  | {
      kind: 'edit';
      chatId: string;
      payload: proto.IMessage;
      expiresAt: number;
    };

function extractEditEnvelope(msg?: proto.IMessage | null): {
  payload: proto.IMessage | null;
  targetId?: string | null;
  isStandalone: boolean;
} {
  let cur = msg;
  let sawEditedWrapper = false;
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.protocolMessage?.type === 14) {
      return {
        payload: cur.protocolMessage.editedMessage ?? null,
        targetId: cur.protocolMessage.key?.id ?? null,
        isStandalone: true,
      };
    }
    if (cur.editedMessage?.message) {
      sawEditedWrapper = true;
      cur = cur.editedMessage.message;
      continue;
    }
    const next = unwrapSingleWaWrapper(cur, { skipEdited: true });
    if (next) {
      cur = next;
      continue;
    }
    if (sawEditedWrapper) {
      return {
        payload: cur,
        targetId: null,
        isStandalone: true,
      };
    }
    break;
  }
  return { payload: null, targetId: null, isStandalone: false };
}

export function extractTextFromWAMessage(msg?: proto.IMessage | null): string {
  const m = unwrapWaMessageContent(msg);
  if (!m) return '';
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    (m.videoMessage ?? m.ptvMessage)?.caption ??
    m.documentMessage?.caption ??
    m.buttonsResponseMessage?.selectedButtonId ??
    m.listResponseMessage?.singleSelectReply?.selectedRowId ??
    m.templateButtonReplyMessage?.selectedId ??
    ''
  );
}

function getContextInfo(m?: proto.IMessage | null) {
  if (!m) return undefined;
  return (
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.stickerMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.contactsArrayMessage?.contextInfo ??
    m.contactMessage?.contextInfo ??
    m.pollCreationMessage?.contextInfo ??
    m.pollCreationMessageV2?.contextInfo ??
    m.pollCreationMessageV3?.contextInfo ??
    m.buttonsMessage?.contextInfo ??
    m.listMessage?.contextInfo ??
    m.locationMessage?.contextInfo ??
    m.liveLocationMessage?.contextInfo ??
    m.productMessage?.contextInfo ??
    m.orderMessage?.contextInfo
  );
}

export class BaileysAdapter implements MessagingAdapter {
  readonly channel = 'baileys' as const;
  readonly supportsCloudApi = false;

  private readonly authDir: string;
  private readonly adapterMode: 'cloud' | 'baileys' | 'both';
  private readonly namespace: string;
  private readonly automation?: BaileysAutomationService;
  private readonly ownerNumbers?: () => string[];
  private readonly maxUnlinkedQrCycles?: number;
  private readonly mediaDownloader?: (msg: WAMessage, sock: WASocket) => Promise<Buffer | undefined>;
  private readonly onMessage: (event: BaileysInboundEvent) => Promise<void>;
  private readonly logger = pino({ level: 'silent' });
  private readonly sentMessageIds = new Set<string>();
  private readonly processedViewOnceIds = new Set<string>();
  private readonly processedCallOffers = new Set<string>();
  private readonly failedViewOnceIds = new Set<string>();
  private readonly seenHistoryIds = new Set<string>();
  private readonly pendingEarlyEvents = new Map<string, PendingEarlyEvent>();
  private readonly recentEditTransitions = new Map<string, number>();
  private readonly groupSubjectCache = new Map<string, { subject: string; expiresAt: number }>();
  private readonly mediaBufferCache = new Map<string, { buffer: Buffer; mimeType: string }>();
  private readonly lidToPhone = new Map<string, string>();
  private readonly phoneToLid = new Map<string, string>();
  private readonly jidToName = new Map<string, string>();
  private readonly sentPayloads = new Map<string, proto.IMessage>();

  private sock: WASocket | null = null;
  private connectionGeneration = 0;
  private unlinkedQrCount = 0;
  private reconnectAttempts = 0;
  private status: BaileysStatusDto['connectionStatus'] = 'disconnected';
  private qrDataUrl: string | null = null;
  private connectedUser: BaileysStatusDto['connectedUser'] = null;
  private lastError: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private wsMessageListener: ((node: BinaryNode) => void) | null = null;
  private intentionallyClosed = false;

  constructor(options: BaileysAdapterOptions) {
    this.authDir = path.resolve(options.authDir);
    this.adapterMode = options.adapterMode;
    this.namespace = options.namespace ?? 'main';
    this.automation = options.automation;
    this.ownerNumbers = options.ownerNumbers;
    this.maxUnlinkedQrCycles = options.maxUnlinkedQrCycles;
    this.mediaDownloader = options.mediaDownloader;
    this.onMessage = options.onMessage;
  }

  getSocket(): WASocket | null {
    return this.sock;
  }

  getStatus(): BaileysStatusDto {
    return {
      adapterMode: this.adapterMode,
      connectionStatus: this.status,
      qrDataUrl: this.qrDataUrl,
      connectedUser: this.connectedUser,
      lastError: this.lastError,
    };
  }

  private toJid(target: string): string {
    if (target.includes('@')) return target;
    const digits = target.replace(/\D/g, '');
    return `${digits}@s.whatsapp.net`;
  }

  private extractPhone(jid: string): string {
    const base = jid.split('@')[0] ?? '';
    return base.split(':')[0]?.replace(/\D/g, '') || jid;
  }

  private isBotOwner(phone: string): boolean {
    const owners = this.ownerNumbers ? this.ownerNumbers() : [];
    return owners.includes(phone);
  }

  private trackSentId(id?: string | null): void {
    this.recordBoundedId(this.sentMessageIds, id);
  }

  private cleanupSocket(sock: WASocket | null): void {
    this.automation?.unregisterSender(this.namespace);
    if (!sock) return;
    try {
      if (this.wsMessageListener) {
        (sock as unknown as { ws?: { off?: (ev: string, fn: (n: BinaryNode) => void) => void } })
          .ws?.off?.('CB:message', this.wsMessageListener);
        this.wsMessageListener = null;
      }
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.ev.removeAllListeners('contacts.upsert');
      sock.ev.removeAllListeners('contacts.update');
      sock.ev.removeAllListeners('lid-mapping.update');
      sock.ev.removeAllListeners('messaging-history.set');
      sock.ev.removeAllListeners('groups.upsert');
      sock.ev.removeAllListeners('groups.update');
      sock.ev.removeAllListeners('messages.upsert');
      sock.ev.removeAllListeners('messages.update');
      sock.ev.removeAllListeners('group-participants.update');
      sock.ev.removeAllListeners('call');
      sock.end(undefined);
    } catch {
      // ignore cleanup failures
    }
  }

  async connect(): Promise<void> {
    this.reconnectAttempts = 0;
    await this.connectSocket();
  }

  private async connectSocket(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const generation = ++this.connectionGeneration;
    this.cleanupSocket(this.sock);
    this.sock = null;

    this.intentionallyClosed = false;
    this.unlinkedQrCount = 0;
    this.status = 'connecting';
    this.lastError = null;

    try {
      await fs.mkdir(this.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      let version: [number, number, number];
      try {
        const waWeb = await fetchLatestWaWebVersion({
          signal: AbortSignal.timeout(5_000),
        });
        version = waWeb.isLatest !== false ? waWeb.version : DEFAULT_CONNECTION_CONFIG.version;
      } catch {
        try {
          const fallback = await fetchLatestBaileysVersion();
          version = fallback.version;
        } catch {
          version = DEFAULT_CONNECTION_CONFIG.version;
        }
      }

      if (this.connectionGeneration !== generation || this.intentionallyClosed) return;

      const sock = makeWASocket({
        version,
        logger: this.logger,
        browser: Browsers.macOS('Chrome'),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, this.logger),
        },
        connectTimeoutMs: 30_000,
        retryRequestDelayMs: 100,
        syncFullHistory: false,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
        getMessage: async (key) => {
          if (key.id) {
            const outbound = this.sentPayloads.get(key.id);
            if (outbound) return outbound;
          }
          if (!key.id || !this.automation) return undefined;
          const cached = await this.automation.getCachedMessageAsync(
            this.namespace,
            key.remoteJid ?? '',
            key.id,
          );
          return cached?.rawMessage?.message ?? undefined;
        },
      });

      this.sock = sock;
      this.attachSocketListeners(sock, generation, saveCreds);
    } catch (err) {
      if (this.connectionGeneration !== generation) return;
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : 'Gagal inisialisasi Baileys socket';
    }
  }

  private attachSocketListeners(
    sock: WASocket,
    generation: number,
    saveCreds?: () => Promise<void>,
  ): void {
    if (saveCreds) {
      sock.ev.on('creds.update', saveCreds);
    }

    const wsListener = (node: BinaryNode) => {
      if (this.connectionGeneration !== generation) return;
      void this.handleRawMessageNode(sock, node).catch(() => {});
    };
    this.wsMessageListener = wsListener;
    (sock as unknown as { ws?: { on?: (ev: string, fn: (n: BinaryNode) => void) => void } })
      .ws?.on?.('CB:message', wsListener);

    sock.ev.on('contacts.upsert', (contacts) => {
      if (this.connectionGeneration !== generation) return;
      for (const contact of contacts) {
        this.ingestContactEntry(contact);
      }
    });

    sock.ev.on('contacts.update', (contacts) => {
      if (this.connectionGeneration !== generation) return;
      for (const contact of contacts) {
        this.ingestContactEntry(contact);
      }
    });

    sock.ev.on('lid-mapping.update', (mapping: LIDMapping) => {
      if (this.connectionGeneration !== generation) return;
      this.registerLidPhonePair(mapping.lid, mapping.pn);
    });

    sock.ev.on('groups.upsert', (groups) => {
      if (this.connectionGeneration !== generation) return;
      this.ingestGroupMetadataBatch(groups);
    });

    sock.ev.on('groups.update', (updates) => {
      if (this.connectionGeneration !== generation) return;
      this.ingestGroupMetadataBatch(updates);
    });

    sock.ev.on('messaging-history.set', ({ contacts, messages, lidPnMappings }) => {
      if (this.connectionGeneration !== generation) return;
      for (const c of contacts ?? []) {
        this.ingestContactEntry(c);
      }
      for (const m of lidPnMappings ?? []) {
        this.registerLidPhonePair(m.lid, m.pn);
      }
      if (!this.automation || !messages?.length) return;

      for (const msg of messages) {
        const remoteJid = nonEmptyJid(msg.key?.remoteJid);
        const msgId = nonEmptyJid(msg.key?.id);
        if (!remoteJid || !msgId || remoteJid === 'status@broadcast') continue;
        if (!this.recordBoundedId(this.seenHistoryIds, `${remoteJid}:${msgId}`, DEFAULT_BOUNDED_ID_LIMIT)) {
          continue;
        }
        this.captureSenderFromMessage(msg);
        if (msg.messageStubType || !msg.message) continue;
        const unwrapped = unwrapWaMessageContent(msg.message);
        const protoMsg = msg.message.protocolMessage ?? unwrapped?.protocolMessage;
        if (protoMsg?.type === 0 || protoMsg?.type === 14) continue;
        if (!this.isRecentWithinSeconds(msg, HISTORY_SYNC_MAX_AGE_SEC)) continue;

        const built = this.buildCachedMessageFromWAMessage(sock, msg, remoteJid);
        if (built) {
          this.automation.cacheMessage(this.namespace, {
            ...built.cached,
            fromHistorySync: true,
          });
          this.flushPendingEarlyEvents(sock, built.cached.id);
        }
      }
    });

    sock.ev.on('connection.update', async (update) => {
      if (this.connectionGeneration !== generation) return;

      if (update.qr) {
        this.unlinkedQrCount += 1;
        if (this.maxUnlinkedQrCycles && this.unlinkedQrCount > this.maxUnlinkedQrCycles) {
          this.intentionallyClosed = true;
          this.status = 'disconnected';
          this.qrDataUrl = null;
          this.lastError =
            'QR kedaluwarsa karena belum di-scan. Klik Connect & Generate QR untuk membuat QR baru.';
          this.cleanupSocket(sock);
          this.sock = null;
          return;
        }
        this.status = 'qr_ready';
        this.lastError = null;
        this.qrDataUrl = await QRCode.toDataURL(update.qr, { width: 320, margin: 2 });
        const ascii = await QRCode.toString(update.qr, { type: 'terminal', small: true });
        console.log('\n[SPY WA • Baileys] Scan QR code di WhatsApp -> Perangkat Tertaut:\n' + ascii);
      }

      if (update.connection === 'open') {
        this.unlinkedQrCount = 0;
        this.reconnectAttempts = 0;
        this.status = 'connected';
        this.qrDataUrl = null;
        this.lastError = null;
        this.connectedUser = sock.user
          ? { id: sock.user.id, name: sock.user.name }
          : { id: 'linked' };
        const userLid = (sock.user as { lid?: string } | undefined)?.lid;
        if (sock.user?.id && userLid) {
          this.registerLidPhonePair(userLid, sock.user.id);
        }
        if (sock.user?.id && sock.user.name) {
          this.recordContactName(sock.user.id, sock.user.name);
        }
        console.log(
          `[SPY WA • Baileys] Terhubung sebagai ${this.connectedUser.name ?? this.connectedUser.id}`,
        );

        void this.refreshGroupsAndLidMappings(sock, generation).catch(() => {});

        if (this.automation) {
          const rootState = await this.automation.getState(this.namespace);
          await sock
            .sendPresenceUpdate(rootState.markonline ? 'available' : 'unavailable')
            .catch(() => {});

          this.automation.registerSender(this.namespace, async (chatId, text) => {
            await this.sendRawMessage(sock, this.toJid(chatId), { text });
          });

          this.automation.registerGroupController(
            this.namespace,
            async (groupId, open, announcementText) => {
              await sock.groupSettingUpdate(
                groupId,
                open ? 'not_announcement' : 'announcement',
              );
              if (announcementText) {
                await this.sendRawMessage(sock, groupId, { text: announcementText });
              }
            },
          );
        }
      }

      if (update.connection === 'close') {
        const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } })
          ?.output?.statusCode;
        this.connectedUser = null;
        this.automation?.unregisterSender(this.namespace);

        if (this.intentionallyClosed) {
          this.status = 'disconnected';
          return;
        }

        if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
          this.reconnectAttempts = 0;
          this.status = 'disconnected';
          this.qrDataUrl = null;
          this.lastError =
            'Sesi WhatsApp keluar (logged out). Klik Connect & Generate QR untuk tautkan ulang.';
          await fs.rm(this.authDir, { recursive: true, force: true }).catch(() => {});
          return;
        }

        this.reconnectAttempts += 1;
        const baseDelay = Math.min(
          RECONNECT_BASE_MS * 2 ** (this.reconnectAttempts - 1),
          RECONNECT_MAX_MS,
        );
        const delayMs = Math.round(baseDelay + Math.random() * 500);

        this.status = 'connecting';
        this.lastError = `Koneksi terputus (${statusCode ?? 'unknown'}), menyambung ulang...`;
        this.reconnectTimer = setTimeout(() => {
          if (this.connectionGeneration === generation && !this.intentionallyClosed) {
            void this.connectSocket();
          }
        }, delayMs);
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (this.connectionGeneration !== generation) return;
      await Promise.all(
        messages.map((msg) =>
          this.handleUpsertMessage(sock, msg, type).catch((err) => {
            if (process.env.NODE_ENV !== 'test') {
              console.error(`[SPY:Baileys] upsert error (${this.namespace}):`, err);
            }
          }),
        ),
      );
    });

    sock.ev.on('messages.update', async (updates) => {
      if (this.connectionGeneration !== generation || !this.automation) return;
      await Promise.all(
        updates.map(async (u) => {
          const chatId = nonEmptyJid(u.key.remoteJid);
          const targetMsgId = nonEmptyJid(u.key.id);
          if (!chatId || !targetMsgId) return;

          const editEnv = extractEditEnvelope(u.update.message);
          if (editEnv.payload) {
            const editTargetId = nonEmptyJid(editEnv.targetId, targetMsgId) ?? targetMsgId;
            await this.handleEdit(sock, chatId, editTargetId, editEnv.payload).catch((err) => {
              if (process.env.NODE_ENV !== 'test') {
                console.error(`[SPY:Baileys] update edit error (${this.namespace}):`, err);
              }
            });
          }

          const stub = u.update.messageStubType;
          const isAdminRevoke = stub === WAMessageStubType.ADMIN_REVOKE;
          const stubRevoked =
            stub === WAMessageStubType.REVOKE ||
            isAdminRevoke ||
            u.update.message === null;
          if (stubRevoked) {
            const stubParams = Array.isArray(u.update.messageStubParameters)
              ? (u.update.messageStubParameters as unknown[])
              : [];
            const stubJid = stubParams.map(extractJidFromStubParam).find(Boolean);
            const actorJid =
              nonEmptyJid(
                u.update.participant,
                u.update.key?.participant,
                u.key.participant,
                stubJid,
                chatId,
              ) ?? chatId;
            const actorAltJid = nonEmptyJid(u.update.key?.participantAlt, u.key.participantAlt);
            await this.handleRevoke(
              sock,
              chatId,
              targetMsgId,
              actorJid,
              isAdminRevoke,
              actorAltJid,
            ).catch((err) => {
              if (process.env.NODE_ENV !== 'test') {
                console.error(`[SPY:Baileys] update revoke error (${this.namespace}):`, err);
              }
            });
          }
        }),
      );
    });

    sock.ev.on('group-participants.update', async (ev) => {
      if (this.connectionGeneration !== generation || !this.automation) return;
      await this.handleGroupParticipantsUpdate(sock, ev).catch(() => {});
    });

    sock.ev.on('call', async (calls) => {
      if (this.connectionGeneration !== generation || !this.automation) return;
      await this.handleIncomingCalls(sock, calls);
    });
  }

  private async handleIncomingCalls(
    sock: WASocket,
    calls: Array<{ id: string; from: string; status: string }>,
  ): Promise<void> {
    if (!this.automation) return;
    const rootState = await this.automation.getState(this.namespace);
    for (const call of calls) {
      if (call.status !== 'offer') continue;
      if (call.from.endsWith('@lid')) await this.resolveLidViaSignal(sock, call.from);
      const callerPhone = this.pickDisplayPhone(call.from);
      if (this.isBotOwner(callerPhone)) continue;
      if (!(rootState.anticallNumbers[callerPhone] ?? rootState.anticall)) continue;
      const key = `${call.from}:${call.id}`;
      if (this.processedCallOffers.has(key)) continue;
      try {
        await sock.rejectCall(call.id, call.from);
      } catch {
        continue;
      }
      this.recordBoundedId(this.processedCallOffers, key);
      await this.sendRawMessage(sock, call.from, {
        text: spyCard({
          title: 'PANGGILAN DITOLAK', badge: 'ANTI-CALL',
          sections: [{ lines: ['Panggilan suara/video ditolak otomatis oleh sistem.',
            `• Waktu: ${formatWibTime()}`] }],
          footer: 'Silakan kirim pesan teks saja untuk menghubungi nomor ini.',
        }),
      }).catch(() => undefined);
    }
  }

  private getSelfRecoveryJid(sock: WASocket): string | null {
    const sockPhone = sock.user?.id ? this.extractPhone(sock.user.id) : '';
    if (sockPhone) return `${sockPhone}@s.whatsapp.net`;
    const ownerPhone = this.ownerNumbers?.()[0];
    return ownerPhone ? this.toJid(ownerPhone) : null;
  }

  private setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, value);
    if (map.size > max) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  }

  private clearSessionCaches(): void {
    this.lidToPhone.clear();
    this.phoneToLid.clear();
    this.jidToName.clear();
    this.sentPayloads.clear();
    this.seenHistoryIds.clear();
    this.groupSubjectCache.clear();
  }

  private isRecentWithinSeconds(msg: WAMessage, maxAgeSec: number): boolean {
    const rawTs = msg.messageTimestamp;
    if (rawTs == null) return true;
    const sec =
      typeof rawTs === 'number'
        ? rawTs
        : typeof rawTs === 'object' && 'toNumber' in rawTs
          ? rawTs.toNumber()
          : Number(rawTs);
    if (!Number.isFinite(sec) || sec <= 0) return true;
    return Math.floor(Date.now() / 1000) - sec <= maxAgeSec;
  }

  private isRecentForSelfCache(msg: WAMessage): boolean {
    return this.isRecentWithinSeconds(msg, 900);
  }

  private registerLidPhonePair(lidRaw?: string | null, phoneRaw?: string | null): void {
    const lidClean = nonEmptyJid(lidRaw);
    const phoneClean = nonEmptyJid(phoneRaw);
    if (!lidClean || !phoneClean) return;
    const lidNorm = stripDeviceSuffix(lidClean);
    const phoneNorm = stripDeviceSuffix(phoneClean);
    if (!isLidJid(lidNorm) || !isDirectPnJid(phoneNorm)) return;
    this.setBoundedMapEntry(this.lidToPhone, lidNorm, phoneNorm, MAX_CONTACT_MAPPINGS);
    this.setBoundedMapEntry(this.phoneToLid, phoneNorm, lidNorm, MAX_CONTACT_MAPPINGS);
  }

  private recordContactName(jidRaw?: string | null, nameRaw?: string | null): void {
    const jidClean = nonEmptyJid(jidRaw);
    const nameClean = nonEmptyJid(nameRaw);
    if (!jidClean || !nameClean || !jidClean.includes('@')) return;
    const norm = stripDeviceSuffix(jidClean);
    const digits = this.extractPhone(norm);
    if (nameClean === digits) return;
    this.setBoundedMapEntry(this.jidToName, norm, nameClean, MAX_CONTACT_MAPPINGS);
    const mappedPn = this.lidToPhone.get(norm);
    if (mappedPn && !this.jidToName.has(mappedPn)) {
      this.setBoundedMapEntry(this.jidToName, mappedPn, nameClean, MAX_CONTACT_MAPPINGS);
    }
    const mappedLid = this.phoneToLid.get(norm);
    if (mappedLid && !this.jidToName.has(mappedLid)) {
      this.setBoundedMapEntry(this.jidToName, mappedLid, nameClean, MAX_CONTACT_MAPPINGS);
    }
  }

  private ingestContactEntry(
    entry: Partial<Contact> & { pn?: string },
  ): void {
    const lid = nonEmptyJid(entry.lid, isLidJid(entry.id) ? entry.id : undefined);
    const pn = nonEmptyJid(
      entry.phoneNumber,
      entry.pn,
      isDirectPnJid(entry.id) ? entry.id : undefined,
    );
    if (lid && pn) {
      this.registerLidPhonePair(lid, pn);
    }
    const displayName = nonEmptyJid(entry.name, entry.notify, entry.verifiedName);
    if (displayName) {
      for (const jid of [entry.id, lid, pn]) {
        if (jid) this.recordContactName(jid, displayName);
      }
    }
  }

  private ingestGroupMetadataBatch(groups: Array<Partial<GroupMetadata>>): void {
    for (const grp of groups) {
      const gid = nonEmptyJid(grp.id);
      if (!gid) continue;
      if (grp.subject) {
        this.groupSubjectCache.set(gid, {
          subject: grp.subject,
          expiresAt: Date.now() + GROUP_SUBJECT_CACHE_TTL_MS,
        });
      }
      for (const participant of grp.participants ?? []) {
        this.ingestContactEntry(participant);
      }
    }
  }

  private captureSenderFromMessage(msg: WAMessage): void {
    const remoteJid = nonEmptyJid(msg.key?.remoteJid);
    const remoteJidAlt = nonEmptyJid(msg.key?.remoteJidAlt);
    const participant = nonEmptyJid(msg.key?.participant, msg.participant);
    const participantAlt = nonEmptyJid(msg.key?.participantAlt);

    if (participant && participantAlt) {
      if (isLidJid(participant) && isDirectPnJid(participantAlt)) {
        this.registerLidPhonePair(participant, participantAlt);
      } else if (isLidJid(participantAlt) && isDirectPnJid(participant)) {
        this.registerLidPhonePair(participantAlt, participant);
      }
    }
    if (remoteJid && remoteJidAlt && isDirectChatJid(remoteJid)) {
      if (isLidJid(remoteJid) && isDirectPnJid(remoteJidAlt)) {
        this.registerLidPhonePair(remoteJid, remoteJidAlt);
      } else if (isLidJid(remoteJidAlt) && isDirectPnJid(remoteJid)) {
        this.registerLidPhonePair(remoteJidAlt, remoteJid);
      }
    }

    const pushName = nonEmptyJid(msg.pushName);
    if (pushName && !msg.key?.fromMe) {
      const targetJid = participant ?? (isDirectChatJid(remoteJid) ? remoteJid : undefined);
      const targetAlt = participant ? participantAlt : remoteJidAlt;
      if (targetJid) this.recordContactName(targetJid, pushName);
      if (targetAlt) this.recordContactName(targetAlt, pushName);
    }
  }

  private async resolveLidViaSignal(sock: WASocket, jid?: string | null): Promise<string | undefined> {
    const clean = nonEmptyJid(jid);
    if (!clean || !isLidJid(clean)) return undefined;
    const norm = stripDeviceSuffix(clean);
    const existing = this.lidToPhone.get(norm);
    if (existing) return existing;

    const signalRepo = (
      sock as unknown as {
        signalRepository?: {
          lidMapping?: {
            getPNForLID?: (lid: string) => Promise<string | null | undefined>;
          };
        };
      }
    ).signalRepository;
    const resolved = await signalRepo?.lidMapping?.getPNForLID?.(clean).catch(() => undefined);
    const pnClean = nonEmptyJid(resolved);
    if (pnClean && isDirectPnJid(pnClean)) {
      this.registerLidPhonePair(clean, pnClean);
      return stripDeviceSuffix(pnClean);
    }
    return undefined;
  }

  private async refreshGroupsAndLidMappings(sock: WASocket, generation: number): Promise<void> {
    const fetcher = (
      sock as unknown as {
        groupFetchAllParticipating?: () => Promise<Record<string, GroupMetadata>>;
      }
    ).groupFetchAllParticipating;
    if (typeof fetcher === 'function') {
      const groupsMap = await fetcher.call(sock).catch(() => null);
      if (this.connectionGeneration !== generation) return;
      if (groupsMap && typeof groupsMap === 'object') {
        this.ingestGroupMetadataBatch(Object.values(groupsMap));
      }
    }

    const pendingLids = Array.from(this.jidToName.keys())
      .filter((jid) => isLidJid(jid) && !this.lidToPhone.has(jid))
      .slice(0, 100);
    for (const lid of pendingLids) {
      if (this.connectionGeneration !== generation) return;
      await this.resolveLidViaSignal(sock, lid);
    }
  }

  private expandIdentityPhones(a?: string, b?: string): Set<string> {
    const phones = new Set<string>();
    for (const raw of [a, b]) {
      const clean = nonEmptyJid(raw);
      if (!clean || !clean.includes('@')) continue;
      const norm = stripDeviceSuffix(clean);
      phones.add(this.extractPhone(norm));
      const mappedPn = this.lidToPhone.get(norm);
      if (mappedPn) phones.add(this.extractPhone(mappedPn));
      const mappedLid = this.phoneToLid.get(norm);
      if (mappedLid) phones.add(this.extractPhone(mappedLid));
    }
    return phones;
  }

  private isSameIdentity(
    aJid: string | undefined,
    aAltJid: string | undefined,
    bJid: string | undefined,
    bAltJid: string | undefined,
  ): boolean {
    const aPhones = this.expandIdentityPhones(aJid, aAltJid);
    const bPhones = this.expandIdentityPhones(bJid, bAltJid);
    for (const phone of aPhones) {
      if (bPhones.has(phone)) return true;
    }
    return false;
  }

  private resolvePreferredJid(primaryJid?: string | null, altJid?: string | null): string | undefined {
    const primary = nonEmptyJid(primaryJid);
    const alt = nonEmptyJid(altJid);
    if (alt && isDirectPnJid(alt)) return stripDeviceSuffix(alt);
    if (primary && isDirectPnJid(primary)) return stripDeviceSuffix(primary);
    for (const candidate of [primary, alt]) {
      if (!candidate) continue;
      const mapped = this.lidToPhone.get(stripDeviceSuffix(candidate));
      if (mapped) return mapped;
    }
    return primary ?? alt;
  }

  private pickDisplayPhone(primaryJid: string, altJid?: string): string {
    const preferred = this.resolvePreferredJid(primaryJid, altJid) ?? primaryJid;
    return this.extractPhone(preferred);
  }

  private resolveKnownName(primaryJid?: string | null, altJid?: string | null): string | undefined {
    for (const candidate of [altJid, primaryJid]) {
      const clean = nonEmptyJid(candidate);
      if (!clean) continue;
      const norm = stripDeviceSuffix(clean);
      const direct = this.jidToName.get(norm);
      if (direct) return direct;
      const mappedPn = this.lidToPhone.get(norm);
      if (mappedPn && this.jidToName.has(mappedPn)) return this.jidToName.get(mappedPn);
      const mappedLid = this.phoneToLid.get(norm);
      if (mappedLid && this.jidToName.has(mappedLid)) return this.jidToName.get(mappedLid);
    }
    return undefined;
  }

  private resolveCachedDisplayPhone(cached: CachedWaMessage): string {
    const resolved = this.pickDisplayPhone(cached.senderJid, cached.senderAltJid);
    if (
      resolved &&
      (isLidJid(cached.senderJid) || !cached.senderPhone) &&
      resolved !== this.extractPhone(cached.senderJid)
    ) {
      return resolved;
    }
    return cached.senderPhone || resolved;
  }

  private resolveDisplayName(
    primaryJid: string,
    altJid: string | undefined,
    existingName: string | undefined,
    displayPhone: string,
  ): string {
    const known = this.resolveKnownName(primaryJid, altJid);
    const rawIdDigits = this.extractPhone(primaryJid);
    if (known && (!existingName || existingName === rawIdDigits || existingName === displayPhone)) {
      return known;
    }
    if (existingName && existingName !== rawIdDigits) return existingName;
    return known || displayPhone;
  }

  private resolveMentionJid(
    primaryJid: string,
    altJid: string | undefined,
    displayPhone: string,
  ): string {
    const preferred = this.resolvePreferredJid(primaryJid, altJid);
    if (preferred && isDirectPnJid(preferred) && this.extractPhone(preferred) === displayPhone) {
      if (isLidJid(primaryJid) && this.extractPhone(primaryJid) !== displayPhone) {
        return preferred;
      }
    }
    return primaryJid;
  }

  private buildCachedMessageFromWAMessage(
    sock: WASocket,
    msg: WAMessage,
    remoteJid: string,
  ): {
    cached: CachedWaMessage;
    participantJid: string;
    participantAltJid?: string;
    senderPhone: string;
    senderName: string;
    textBody: string;
    unwrapped: ReturnType<typeof unwrapWaMessageContent>;
  } | null {
    const rawMsgContent = msg.message;
    const msgId = nonEmptyJid(msg.key?.id);
    if (!rawMsgContent || !msgId) return null;

    const isGroup = remoteJid.endsWith('@g.us');
    const fallbackSelfJid = msg.key.fromMe
      ? (this.getSelfRecoveryJid(sock) ?? remoteJid)
      : remoteJid;
    const participantJid = isGroup
      ? (nonEmptyJid(msg.key.participant, msg.participant) ?? fallbackSelfJid)
      : fallbackSelfJid;
    const sockLid = msg.key.fromMe
      ? nonEmptyJid((sock.user as { lid?: string } | undefined)?.lid)
      : undefined;
    const mappedPnFromLid = isLidJid(participantJid)
      ? this.lidToPhone.get(stripDeviceSuffix(participantJid))
      : undefined;
    const participantAltJid = nonEmptyJid(
      isGroup ? msg.key.participantAlt : msg.key.remoteJidAlt,
      mappedPnFromLid,
      sockLid,
    );
    const senderPhone = this.pickDisplayPhone(participantJid, participantAltJid);
    const senderName =
      nonEmptyJid(msg.pushName) ??
      this.resolveKnownName(participantJid, participantAltJid) ??
      senderPhone;

    const unwrapped = unwrapWaMessageContent(rawMsgContent);
    const textBody = extractTextFromWAMessage(rawMsgContent);

    let cachedMediaType: CachedWaMessage['mediaType'];
    let cachedMime: string | undefined;
    let cachedFileName: string | undefined;

    const videoNode = unwrapped?.videoMessage ?? unwrapped?.ptvMessage;
    if (unwrapped?.imageMessage) {
      cachedMediaType = 'image';
      cachedMime = unwrapped.imageMessage.mimetype ?? 'image/jpeg';
    } else if (videoNode) {
      cachedMediaType = 'video';
      cachedMime = videoNode.mimetype ?? 'video/mp4';
    } else if (unwrapped?.stickerMessage) {
      cachedMediaType = 'sticker';
      cachedMime = unwrapped.stickerMessage.mimetype ?? 'image/webp';
    } else if (unwrapped?.audioMessage) {
      cachedMediaType = 'audio';
      cachedMime = unwrapped.audioMessage.mimetype ?? 'audio/mp4';
    } else if (unwrapped?.documentMessage) {
      cachedMediaType = 'document';
      cachedMime = unwrapped.documentMessage.mimetype ?? 'application/octet-stream';
      cachedFileName = unwrapped.documentMessage.fileName ?? 'document';
    }

    const cached: CachedWaMessage = {
      id: msgId,
      chatId: remoteJid,
      senderJid: participantJid,
      senderAltJid: participantAltJid,
      senderPhone,
      senderName,
      isGroup,
      fromMe: Boolean(msg.key.fromMe),
      text: textBody,
      mediaType: cachedMediaType,
      mimeType: cachedMime,
      fileName: cachedFileName,
      timestamp: Date.now(),
      rawMessage: msg,
    };

    return {
      cached,
      participantJid,
      participantAltJid,
      senderPhone,
      senderName,
      textBody,
      unwrapped,
    };
  }

  private async sendRawMessage(
    sock: WASocket,
    destJid: string,
    content: Parameters<WASocket['sendMessage']>[1],
    retryOnClosed = true,
  ): Promise<Awaited<ReturnType<WASocket['sendMessage']>>> {
    const exec = async (targetSock: WASocket) => {
      const sent = await targetSock.sendMessage(destJid, content);
      if (sent?.key.id && sent.message) {
        this.setBoundedMapEntry(
          this.sentPayloads,
          sent.key.id,
          sent.message,
          MAX_SENT_PAYLOADS,
        );
      }
      this.trackSentId(sent?.key.id);
      return sent;
    };

    try {
      return await exec(sock);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (retryOnClosed && msg.includes('Connection Closed')) {
        if (this.sock && this.sock !== sock) {
          return await exec(this.sock);
        }
        await new Promise((r) => setTimeout(r, 800));
        return await exec(this.sock ?? sock);
      }
      throw err;
    }
  }

  private trackRecoverySentMessage(
    sock: WASocket,
    destJid: string,
    sentId: string | null | undefined,
    cached: CachedWaMessage,
    nextRecoveryDepth?: number,
  ): void {
    this.trackSentId(sentId);
    if (!sentId || !this.automation || nextRecoveryDepth == null) return;
    this.automation.cacheMessage(this.namespace, {
      ...cached,
      id: sentId,
      chatId: destJid,
      isGroup: destJid.endsWith('@g.us'),
      fromMe: true,
      isBotRecovery: true,
      recoveryDepth: nextRecoveryDepth,
      timestamp: Date.now(),
      rawMessage: undefined,
    });
    this.flushPendingEarlyEvents(sock, sentId);
  }

  private claimEditTransition(
    chatId: string,
    targetId: string,
    prevText: string,
    newText: string,
  ): boolean {
    const now = Date.now();
    for (const [k, expiresAt] of this.recentEditTransitions) {
      if (expiresAt <= now) this.recentEditTransitions.delete(k);
    }
    const key = `${this.namespace}:${chatId}:${targetId}:${prevText}=>${newText}`;
    if ((this.recentEditTransitions.get(key) ?? 0) > now) return false;
    this.recentEditTransitions.set(key, now + 1_500);
    if (this.recentEditTransitions.size > MAX_EARLY_REVOKES) {
      const oldest = this.recentEditTransitions.keys().next().value;
      if (oldest) this.recentEditTransitions.delete(oldest);
    }
    return true;
  }

  private async sendWithMentionFallback(
    sock: WASocket,
    destJid: string,
    content: Parameters<WASocket['sendMessage']>[1],
    fallbackWithoutMentions: Parameters<WASocket['sendMessage']>[1] | undefined,
    trackRecovery?: { cached: CachedWaMessage; recoveryDepth?: number },
  ): Promise<string | null | undefined> {
    let sent: Awaited<ReturnType<WASocket['sendMessage']>> | undefined;
    try {
      sent = await this.sendRawMessage(sock, destJid, content, !fallbackWithoutMentions);
    } catch (err) {
      if (!fallbackWithoutMentions) throw err;
      sent = await this.sendRawMessage(sock, destJid, fallbackWithoutMentions);
    }
    const sentId = sent?.key.id;
    if (trackRecovery) {
      this.trackRecoverySentMessage(
        sock,
        destJid,
        sentId,
        trackRecovery.cached,
        trackRecovery.recoveryDepth,
      );
    }
    return sentId;
  }

  private async sendRevokePayload(
    sock: WASocket,
    destJid: string,
    header: string,
    mentions: string[],
    cached: CachedWaMessage,
    nextRecoveryDepth?: number,
  ): Promise<void> {
    const recovery = { cached, recoveryDepth: nextRecoveryDepth };

    let mediaB64 = cached.mediaBufferB64;
    if (!mediaB64 && cached.fromHistorySync && cached.mediaType && cached.rawMessage) {
      const dlPromise = this.mediaDownloader
        ? this.mediaDownloader(cached.rawMessage, sock).catch(() => undefined)
        : downloadWaMediaBuffer(cached.rawMessage, { sock, logger: this.logger });
      let dlTimeout: ReturnType<typeof setTimeout> | undefined;
      const lazyBuf = await Promise.race([
        dlPromise,
        new Promise<undefined>((resolve) => {
          dlTimeout = setTimeout(() => resolve(undefined), 5_000);
          dlTimeout.unref();
        }),
      ]).finally(() => {
        if (dlTimeout) clearTimeout(dlTimeout);
      });
      if (lazyBuf && lazyBuf.byteLength <= MAX_CACHE_MEDIA_BYTES) {
        mediaB64 = lazyBuf.toString('base64');
      }
    }

    if (mediaB64 && cached.mediaType) {
      const buf = Buffer.from(mediaB64, 'base64');
      try {
        if (cached.mediaType === 'image') {
          await this.sendWithMentionFallback(
            sock,
            destJid,
            { image: buf, caption: header, mentions },
            mentions.length ? { image: buf, caption: header } : undefined,
            recovery,
          );
          return;
        }
        if (cached.mediaType === 'video') {
          await this.sendWithMentionFallback(
            sock,
            destJid,
            { video: buf, caption: header, mentions },
            mentions.length ? { video: buf, caption: header } : undefined,
            recovery,
          );
          return;
        }
        if (cached.mediaType === 'sticker') {
          await this.sendWithMentionFallback(
            sock,
            destJid,
            { text: header, mentions },
            mentions.length ? { text: header } : undefined,
            recovery,
          );
          await this.sendWithMentionFallback(sock, destJid, { sticker: buf }, undefined, recovery);
          return;
        }
        if (cached.mediaType === 'audio') {
          await this.sendWithMentionFallback(
            sock,
            destJid,
            { text: header, mentions },
            mentions.length ? { text: header } : undefined,
            recovery,
          );
          await this.sendWithMentionFallback(
            sock,
            destJid,
            { audio: buf, mimetype: cached.mimeType ?? 'audio/mp4' },
            undefined,
            recovery,
          );
          return;
        }
        const docBase = {
          document: buf,
          mimetype: cached.mimeType ?? 'application/octet-stream',
          fileName: cached.fileName ?? 'deleted-file',
          caption: header,
        };
        await this.sendWithMentionFallback(
          sock,
          destJid,
          { ...docBase, mentions },
          mentions.length ? docBase : undefined,
          recovery,
        );
        return;
      } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
          console.warn(
            `[SPY:AntiDelete] Media send fallback to text (${this.namespace}):`,
            err,
          );
        }
      }
    }

    const textMsg = header || `🗑️ *ANTI-DELETE*: Pesan ditarik oleh @${cached.senderPhone}.`;
    await this.sendWithMentionFallback(
      sock,
      destJid,
      { text: textMsg, mentions },
      mentions.length ? { text: textMsg } : undefined,
      recovery,
    );
  }

  private async handleEdit(
    sock: WASocket,
    chatId: string,
    targetId: string,
    editedPayload: proto.IMessage,
  ): Promise<void> {
    if (!this.automation) return;
    const isGroup = chatId.endsWith('@g.us');
    if (isGroup) {
      const grp = await this.automation.getGroupState(this.namespace, chatId);
      if (!grp.antiedit) {
        if (process.env.NODE_ENV !== 'test') {
          console.info(
            `[SPY:AntiEdit] Ignored (${this.namespace}): grp.antiedit=false chat=${chatId} targetId=${targetId}`,
          );
        }
        return;
      }
    } else {
      const rootState = await this.automation.getState(this.namespace);
      const pcEditEnabled = rootState.antieditpc ?? rootState.antideletepc;
      if (!pcEditEnabled) {
        if (process.env.NODE_ENV !== 'test') {
          console.info(
            `[SPY:AntiEdit] Ignored (${this.namespace}): antieditpc=false chat=${chatId} targetId=${targetId}`,
          );
        }
        return;
      }
    }

    const oldCached = await this.resolveCachedMessageWithRetry(chatId, targetId, {
      kind: 'edit',
      chatId,
      payload: editedPayload,
    });
    const innerEdit = extractEditEnvelope(editedPayload);
    const resolvedPayload = innerEdit.payload ?? editedPayload;
    const newText = extractTextFromWAMessage(resolvedPayload);

    if (!oldCached) {
      if (process.env.NODE_ENV !== 'test') {
        console.info(`[SPY:AntiEdit] Edit miss (${this.namespace}): chat=${chatId} targetId=${targetId}`);
      }
      return;
    }

    const prevText = oldCached.text ?? '';
    if (Boolean(newText || prevText) && prevText !== newText) {
      if (!this.claimEditTransition(chatId, targetId, prevText, newText)) return;
      if (isLidJid(oldCached.senderJid) && !this.lidToPhone.has(stripDeviceSuffix(oldCached.senderJid))) {
        await this.resolveLidViaSignal(sock, oldCached.senderJid);
      }
      const displayPhone = this.resolveCachedDisplayPhone(oldCached);
      const displayName = this.resolveDisplayName(
        oldCached.senderJid,
        oldCached.senderAltJid,
        oldCached.senderName,
        displayPhone,
      );
      const mentionJid = this.resolveMentionJid(
        oldCached.senderJid,
        oldCached.senderAltJid,
        displayPhone,
      );
      const updatedCached: CachedWaMessage = {
        ...oldCached,
        senderPhone: displayPhone,
        senderName: displayName,
        text: newText,
      };
      this.automation.cacheMessage(this.namespace, updatedCached);

      if (process.env.NODE_ENV !== 'test') {
        console.info(
          `[SPY:AntiEdit] Edit hit (${this.namespace}): chat=${chatId} targetId=${targetId} sender=${displayPhone}`,
        );
      }

      const senderLabel = isGroup
        ? `@${displayPhone}`
        : `@${displayPhone} (${displayName})`;
      const cardText = spyCard({
        title: `ANTI-EDIT ${isGroup ? 'GRUP' : 'CHAT PRIBADI'}`,
        sections: [
          {
            lines: [
              `• Pengirim: ${senderLabel}`,
              `• Pesan Asli: "${prevText || '(tanpa teks/caption)'}"`,
              `• Diedit Menjadi: "${newText || '(kosong / caption dihapus)'}"`,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: 'Riwayat suntingan direkam oleh sistem keamanan obrolan.',
      });
      const recoverySnapshot: CachedWaMessage = {
        ...updatedCached,
        text: `Catatan Anti-Edit:\n• Pesan Asli: "${prevText || '(tanpa teks/caption)'}"\n• Diedit Menjadi: "${newText || '(kosong / caption dihapus)'}"`,
      };
      await this.sendWithMentionFallback(
        sock,
        chatId,
        { text: cardText, mentions: [mentionJid] },
        { text: cardText },
        { cached: recoverySnapshot, recoveryDepth: isGroup ? 1 : undefined },
      );
    }
  }

  private earlyEventKeys(messageId: string): [string, string] {
    return [`edit:${messageId}`, `revoke:${messageId}`];
  }

  private recordPendingEarlyEvent(key: string, entry: PendingEarlyEvent): void {
    const now = Date.now();
    for (const [k, v] of this.pendingEarlyEvents) {
      if (v.expiresAt <= now) this.pendingEarlyEvents.delete(k);
    }
    this.pendingEarlyEvents.set(key, entry);
    if (this.pendingEarlyEvents.size > MAX_EARLY_REVOKES) {
      const oldest = this.pendingEarlyEvents.keys().next().value;
      if (oldest) this.pendingEarlyEvents.delete(oldest);
    }
  }

  private flushPendingEarlyEvents(sock: WASocket, messageId?: string | null): void {
    if (!messageId) return;
    const now = Date.now();
    for (const key of this.earlyEventKeys(messageId)) {
      const pending = this.pendingEarlyEvents.get(key);
      if (!pending) continue;
      this.pendingEarlyEvents.delete(key);
      if (pending.expiresAt <= now) continue;

      if (pending.kind === 'edit') {
        void this.handleEdit(sock, pending.chatId, messageId, pending.payload).catch(() => {});
      } else {
        void this.handleRevoke(
          sock,
          pending.chatId,
          messageId,
          pending.actorJid,
          pending.isAdminRevoke,
          pending.actorAltJid,
        ).catch(() => {});
      }
    }
  }

  private async resolveCachedMessageWithRetry(
    chatId: string,
    targetId: string,
    earlyEvent:
      | { kind: 'revoke'; chatId: string; actorJid: string; isAdminRevoke: boolean; actorAltJid?: string }
      | { kind: 'edit'; chatId: string; payload: proto.IMessage },
  ): Promise<CachedWaMessage | null> {
    if (!this.automation) return null;
    const eventKey = `${earlyEvent.kind}:${targetId}`;
    const immediate = await this.automation.getCachedMessageAsync(this.namespace, chatId, targetId);
    if (immediate) {
      this.pendingEarlyEvents.delete(eventKey);
      return immediate;
    }

    // Immediate delete/edit or out-of-order race: record hook + 10x fast RAM/Redis probe
    this.recordPendingEarlyEvent(eventKey, {
      ...earlyEvent,
      expiresAt: Date.now() + EARLY_REVOKE_TTL_MS,
    });

    const delayMs = process.env.NODE_ENV === 'test' ? 5 : 40;
    for (let attempt = 1; attempt <= REVOKE_MISS_RETRY_ATTEMPTS; attempt++) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      const found =
        attempt === REVOKE_MISS_RETRY_ATTEMPTS
          ? await this.automation.getCachedMessageAsync(this.namespace, chatId, targetId)
          : this.automation.getCachedMessage(this.namespace, chatId, targetId);
      if (found) {
        this.pendingEarlyEvents.delete(eventKey);
        return found;
      }
    }
    return null;
  }

  private async getGroupSubject(sock: WASocket, groupId: string): Promise<string | null> {
    const now = Date.now();
    const cached = this.groupSubjectCache.get(groupId);
    if (cached && cached.expiresAt > now) {
      return cached.subject;
    }
    const meta = await sock.groupMetadata(groupId).catch(() => null);
    if (meta?.subject) {
      this.groupSubjectCache.set(groupId, {
        subject: meta.subject,
        expiresAt: now + GROUP_SUBJECT_CACHE_TTL_MS,
      });
      if (this.groupSubjectCache.size > 500) {
        const oldest = this.groupSubjectCache.keys().next().value;
        if (oldest) this.groupSubjectCache.delete(oldest);
      }
      return meta.subject;
    }
    return null;
  }

  private async handleRevoke(
    sock: WASocket,
    chatId: string,
    targetId: string,
    actorJid: string,
    isAdminRevoke = false,
    actorAltJid?: string,
  ): Promise<void> {
    if (!this.automation) return;

    const cached = await this.resolveCachedMessageWithRetry(chatId, targetId, {
      kind: 'revoke',
      chatId,
      actorJid,
      isAdminRevoke,
      actorAltJid,
    });
    if (!cached) {
      if (process.env.NODE_ENV !== 'test') {
        console.info(
          `[SPY:AntiDelete] Revoke miss (${this.namespace}): chat=${chatId} targetId=${targetId} actor=${actorJid}`,
        );
      }
      return;
    }
    if (!this.automation.markRevokeHandled(this.namespace, targetId)) return;

    const normalizedActorJid = nonEmptyJid(actorJid, chatId) ?? chatId;
    if (isLidJid(normalizedActorJid) && !this.lidToPhone.has(stripDeviceSuffix(normalizedActorJid))) {
      await this.resolveLidViaSignal(sock, normalizedActorJid);
    }
    if (isLidJid(cached.senderJid) && !this.lidToPhone.has(stripDeviceSuffix(cached.senderJid))) {
      await this.resolveLidViaSignal(sock, cached.senderJid);
    }

    const rootState = await this.automation.getState(this.namespace);
    const grp = cached.isGroup ? await this.automation.getGroupState(this.namespace, chatId) : null;
    const currentDepth = cached.recoveryDepth ?? 0;
    if (cached.isBotRecovery && currentDepth >= MAX_RECOVERY_CHAIN_DEPTH) {
      if (process.env.NODE_ENV !== 'test') {
        console.info(
          `[SPY:AntiDelete] Recovery chain max depth (${MAX_RECOVERY_CHAIN_DEPTH}) reached: chat=${chatId} targetId=${targetId}`,
        );
      }
      return;
    }

    const actorKnown = normalizedActorJid !== chatId && normalizedActorJid.includes('@');
    const botSelfJid = this.getSelfRecoveryJid(sock) ?? undefined;
    const sockLid = (sock.user as { lid?: string } | undefined)?.lid ?? undefined;
    const deletedByBotSelf =
      actorKnown && this.isSameIdentity(normalizedActorJid, actorAltJid, botSelfJid, sockLid);
    const deletedByDifferentActor =
      actorKnown &&
      !this.isSameIdentity(normalizedActorJid, actorAltJid, cached.senderJid, cached.senderAltJid);
    const deletedByOtherAdmin =
      cached.isGroup &&
      (cached.isBotRecovery
        ? isAdminRevoke || (actorKnown && !deletedByBotSelf)
        : deletedByDifferentActor || isAdminRevoke);
    const actorPhone = actorKnown ? this.pickDisplayPhone(normalizedActorJid, actorAltJid) : '';
    const senderDisplayPhone = this.resolveCachedDisplayPhone(cached);
    const senderDisplayName = this.resolveDisplayName(
      cached.senderJid,
      cached.senderAltJid,
      cached.senderName,
      senderDisplayPhone,
    );
    const senderMentionJid = this.resolveMentionJid(
      cached.senderJid,
      cached.senderAltJid,
      senderDisplayPhone,
    );
    const actorMentionJid = this.resolveMentionJid(normalizedActorJid, actorAltJid, actorPhone);

    // 1. Standard group/PC anti-delete (fires for others' messages, bot recoveries deleted by an admin up to 10x, OR own msg deleted by another admin)
    const shouldReplayInChat = cached.isBotRecovery
      ? Boolean(cached.isGroup && deletedByOtherAdmin && grp?.antidelete)
      : (!cached.fromMe && (cached.isGroup ? Boolean(grp?.antidelete) : rootState.antideletepc)) ||
        (cached.fromMe && cached.isGroup && deletedByOtherAdmin && Boolean(grp?.antidelete));

    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `[SPY:AntiDelete] Revoke hit (${this.namespace}): chat=${chatId} targetId=${targetId} cachedFromMe=${cached.fromMe} isBotRecovery=${Boolean(cached.isBotRecovery)} depth=${currentDepth} grpAntiDelete=${Boolean(grp?.antidelete)} selfBackup=${rootState.antideleteself} deletedByOtherAdmin=${deletedByOtherAdmin} replayInChat=${shouldReplayInChat}`,
      );
    }

    const revokeTasks: Array<Promise<void>> = [];

    if (shouldReplayInChat) {
      const nextDepth = currentDepth + 1;
      const includeActorMention =
        actorKnown && (deletedByDifferentActor || (cached.isBotRecovery && !deletedByBotSelf));
      const mentions = includeActorMention
        ? Array.from(new Set([senderMentionJid, actorMentionJid]))
        : [senderMentionJid];

      const deletedByLine =
        includeActorMention && actorPhone
          ? `• Dihapus oleh Admin: @${actorPhone}`
          : deletedByOtherAdmin || isAdminRevoke
            ? '• Dihapus oleh: Admin Grup'
            : '';

      const chainSuffix =
        nextDepth > 1 ? ` (#${nextDepth}/${MAX_RECOVERY_CHAIN_DEPTH})` : '';
      const header = spyCard({
        title: `ANTI-DELETE ${cached.isGroup ? 'GRUP' : 'CHAT PRIBADI'}${chainSuffix}`,
        sections: [
          {
            lines: [
              `• Pengirim: @${senderDisplayPhone} (${senderDisplayName})`,
              deletedByLine || null,
              cached.text ? `• Isi Pesan:\n${cached.text}` : null,
              `• Waktu Pulih: ${formatWibTime()}`,
            ],
          },
        ],
        footer: cached.mediaType
          ? `Lampiran ${cached.mediaType.toUpperCase()} ikut dipulihkan bersama kartu ini.`
          : 'Pesan terhapus otomatis dipulihkan oleh Anti-Delete.',
      });

      revokeTasks.push(
        this.sendRevokePayload(
          sock,
          chatId,
          header,
          mentions,
          cached,
          cached.isGroup ? nextDepth : undefined,
        ),
      );
    }

    // 2. Private self-delete backup to owner/self DM when antideleteself is active (skip duplicate backup for bot recovery msgs)
    if (cached.fromMe && !cached.isBotRecovery && rootState.antideleteself) {
      const selfTargetJid = this.getSelfRecoveryJid(sock);
      if (selfTargetJid) {
        revokeTasks.push(
          (async () => {
            let locationLabel = `Chat Pribadi (+${this.extractPhone(chatId)})`;
            if (cached.isGroup) {
              const subject = await this.getGroupSubject(sock, chatId);
              locationLabel = subject ? `Grup *${subject}*` : `Grup (${chatId})`;
            }

            const deletedByLine =
              deletedByDifferentActor && actorPhone
                ? `• Dihapus oleh Admin: +${actorPhone}`
                : isAdminRevoke
                  ? '• Dihapus oleh: Admin Grup'
                  : '';

            const selfHeader = spyCard({
              title: 'BACKUP SELF-DELETE',
              sections: [
                {
                  lines: [
                    `• Asal: ${locationLabel}`,
                    deletedByLine || null,
                    cached.text ? `• Isi Pesan:\n${cached.text}` : null,
                    `• Waktu: ${formatWibTime()}`,
                  ],
                },
              ],
              footer: 'Salinan cadangan pribadi saat pesan kamu ditarik.',
            });

            await this.sendRevokePayload(sock, selfTargetJid, selfHeader, [], cached);
          })(),
        );
      }
    }

    if (revokeTasks.length > 0) {
      await Promise.all(revokeTasks);
    }
  }

  private async handleGroupParticipantsUpdate(
    sock: WASocket,
    ev: {
      id: string;
      participants: Array<string | GroupParticipant>;
      action: string;
      author?: string;
      authorPn?: string;
    },
  ): Promise<void> {
    if (!this.automation) return;
    const groupId = ev.id;
    const rootState = await this.automation.getState(this.namespace);
    const grp = await this.automation.getGroupState(this.namespace, groupId);
    const meta = await sock.groupMetadata(groupId).catch(() => null);
    if (meta) this.ingestGroupMetadataBatch([meta]);
    const groupName = meta?.subject ?? 'Grup';

    for (const rawParticipant of ev.participants) {
      let pJid: string | undefined;
      let pAltJid: string | undefined;
      if (typeof rawParticipant === 'string') {
        pJid = nonEmptyJid(rawParticipant);
      } else if (rawParticipant && typeof rawParticipant === 'object') {
        this.ingestContactEntry(rawParticipant);
        pJid = nonEmptyJid(rawParticipant.phoneNumber, rawParticipant.id, rawParticipant.lid);
        pAltJid = nonEmptyJid(rawParticipant.phoneNumber, rawParticipant.lid);
      }
      if (!pJid) continue;
      if (isLidJid(pJid) && !this.lidToPhone.has(stripDeviceSuffix(pJid))) {
        await this.resolveLidViaSignal(sock, pJid);
      }
      const phone = this.pickDisplayPhone(pJid, pAltJid);

      if (ev.action === 'add') {
        if (rootState.blacklistGlobal.includes(phone) || grp.blacklist.includes(phone)) {
          await sock.groupParticipantsUpdate(groupId, [pJid], 'remove').catch(() => {});
          const sent = await sock.sendMessage(groupId, {
            text: spyCard({
              title: 'PENYUSUP DIBLOKIR',
              badge: 'BLACKLIST',
              sections: [
                {
                  lines: [
                    `• Nomor: @${phone}`,
                    '• Tindakan: Dikeluarkan otomatis dari grup.',
                  ],
                },
              ],
              footer: 'Nomor tercantum pada daftar blokir keamanan grup/global.',
            }),
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
          continue;
        }

        if (grp.antiluar && !phone.startsWith('62')) {
          await sock.groupParticipantsUpdate(groupId, [pJid], 'remove').catch(() => {});
          const sent = await sock.sendMessage(groupId, {
            text: spyCard({
              title: 'NOMOR ASING DITOLAK',
              badge: 'ANTI-LUAR',
              sections: [
                {
                  lines: [
                    `• Nomor: @${phone}`,
                    '• Kebijakan: Grup hanya menerima nomor Indonesia (+62).',
                  ],
                },
              ],
              footer: 'Filter Anti-Luar aktif menjaga komposisi anggota grup.',
            }),
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
          continue;
        }

        if (grp.captchaEnabled) {
          const cap = this.automation.setPendingCaptcha(this.namespace, groupId, pJid);
          const sent = await sock.sendMessage(groupId, {
            text: spyCard({
              title: 'VERIFIKASI ANGGOTA BARU',
              badge: 'CAPTCHA',
              sections: [
                {
                  lines: [
                    `Halo @${phone}! Balas grup ini dengan kode di bawah sebelum batas waktu berakhir:`,
                    `• Kode Verifikasi: \`${cap.code}\``,
                    '• Batas Waktu: *90 detik*',
                  ],
                },
              ],
              footer: 'Anggota yang melewati 90 detik tanpa verifikasi dikeluarkan otomatis.',
            }),
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
          const timeoutTimer = setTimeout(() => {
            const stillPending = this.automation?.getPendingCaptcha(this.namespace, groupId, pJid);
            if (stillPending) {
              this.automation?.clearPendingCaptcha(this.namespace, groupId, pJid);
              void sock.groupParticipantsUpdate(groupId, [pJid], 'remove').catch(() => {});
            }
          }, 90_000);
          timeoutTimer.unref();
        }

        if (grp.welcome) {
          const rendered = grp.welcomeMsg
            .replaceAll('@user', `@${phone}`)
            .replaceAll('@group', groupName);
          const sent = await sock.sendMessage(groupId, { text: rendered, mentions: [pJid] });
          this.trackSentId(sent?.key.id);
        }
      } else if (ev.action === 'remove' && grp.goodbye) {
        const rendered = grp.byeMsg
          .replaceAll('@user', `@${phone}`)
          .replaceAll('@group', groupName);
        const sent = await sock.sendMessage(groupId, { text: rendered, mentions: [pJid] });
        this.trackSentId(sent?.key.id);
      } else if (ev.action === 'promote' && grp.promotedetector) {
        const sent = await sock.sendMessage(groupId, {
          text: spyCard({
            title: 'PROMOTE DETECTOR',
            badge: 'ADMIN BARU',
            sections: [
              {
                lines: [
                  `• Anggota: @${phone}`,
                  '• Status: Diangkat menjadi *Admin Grup*',
                  `• Waktu: ${formatWibTime()}`,
                ],
              },
            ],
            footer: 'Pemantauan struktur admin grup aktif.',
          }),
          mentions: [pJid],
        });
        this.trackSentId(sent?.key.id);
      } else if (ev.action === 'demote') {
        if (grp.demotedetector) {
          const sent = await sock.sendMessage(groupId, {
            text: spyCard({
              title: 'DEMOTE DETECTOR',
              badge: 'ADMIN DICABUT',
              sections: [
                {
                  lines: [
                    `• Anggota: @${phone}`,
                    '• Status: Jabatan admin dicabut',
                    `• Waktu: ${formatWibTime()}`,
                  ],
                },
              ],
              footer: 'Pemantauan struktur admin grup aktif.',
            }),
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
        }
        if (grp.antikudeta && nonEmptyJid(ev.author, ev.authorPn)) {
          const authorJid = nonEmptyJid(ev.author, ev.authorPn)!;
          const actorPhone = this.pickDisplayPhone(authorJid, ev.authorPn);
          const botPhone = this.connectedUser?.id ? this.extractPhone(this.connectedUser.id) : '';
          if (
            actorPhone !== botPhone &&
            !this.isBotOwner(actorPhone) &&
            !grp.whitelistkudeta.includes(actorPhone)
          ) {
            const count = this.automation.recordAdminDemote(this.namespace, groupId, authorJid);
            if (count >= 2) {
              await sock.groupParticipantsUpdate(groupId, [authorJid], 'demote').catch(() => {});
              const sent = await sock.sendMessage(groupId, {
                text: spyCard({
                  title: 'ANTI-KUDETA TERPICU',
                  badge: 'PROTEKSI',
                  sections: [
                    {
                      lines: [
                        `• Pelaku: @${actorPhone}`,
                        `• Pelanggaran: Pencabutan admin massal (*${count}x*)`,
                        '• Tindakan: Jabatan admin pelaku diturunkan otomatis.',
                      ],
                    },
                  ],
                  footer: 'Whitelist admin dapat ditambahkan oleh Owner grup.',
                }),
                mentions: [authorJid],
              });
              this.trackSentId(sent?.key.id);
            }
          }
        }
      }
    }
  }

  private async sendTriggeredReply(
    sock: WASocket, chatJid: string, senderPhone: string, senderName: string,
    reply: string, privateGroupReplies: boolean,
  ): Promise<void> {
    const privateGroup = chatJid.endsWith('@g.us') && privateGroupReplies &&
      !this.isBotOwner(senderPhone);
    const namedReply = this.isBotOwner(senderPhone)
      ? `👑 Owner KING YU RUI ZHEN\n${reply}` : reply;
    const sent = await sock.sendMessage(privateGroup ? this.toJid(senderPhone) : chatJid, { text: namedReply });
    this.trackSentId(sent?.key.id);
    if (!privateGroup) return;
    for (const owner of new Set(this.ownerNumbers?.() ?? [])) {
      if (owner.replace(/\D/g, '') === senderPhone) continue;
      const ownerCopy = await sock.sendMessage(this.toJid(owner), {
        text: `Balasan bot untuk ${senderName} (${senderPhone}) di ${chatJid}:\n${reply}`,
      }).catch(() => undefined);
      this.trackSentId(ownerCopy?.key.id);
    }
  }

  private async handleUpsertMessage(
    sock: WASocket,
    msg: WAMessage,
    upsertType: string,
  ): Promise<void> {
    const remoteJid = msg.key.remoteJid;
    if (!remoteJid) return;
    if (msg.key.id && this.sentMessageIds.has(msg.key.id)) return;

    if (remoteJid === 'status@broadcast') {
      const statusRootState = this.automation ? await this.automation.getState(this.namespace) : null;
      if (statusRootState?.readsw && !msg.key.fromMe) {
        await sock.readMessages([msg.key]).catch(() => {});
      }
      return;
    }

    // 0. Detect stub-only revoke / admin revoke (even if msg.message is absent)
    const rawStub = msg.messageStubType;
    if (
      rawStub === WAMessageStubType.REVOKE ||
      rawStub === WAMessageStubType.ADMIN_REVOKE
    ) {
      const rawStubParams = Array.isArray(msg.messageStubParameters)
        ? (msg.messageStubParameters as unknown[])
        : [];
      const stringStubParams = rawStubParams.filter(
        (p): p is string => typeof p === 'string',
      );
      const protoKey =
        msg.message?.protocolMessage?.key ??
        unwrapWaMessageContent(msg.message)?.protocolMessage?.key;
      const matchedCachedId = stringStubParams.find((p) =>
        Boolean(this.automation?.getCachedMessage(this.namespace, remoteJid, p)),
      );
      const targetId = nonEmptyJid(protoKey?.id, matchedCachedId, msg.key.id);
      if (targetId) {
        const stubJid = rawStubParams.map(extractJidFromStubParam).find(Boolean);
        const actorJid =
          nonEmptyJid(msg.participant, msg.key.participant, stubJid, remoteJid) ?? remoteJid;
        await this.handleRevoke(
          sock,
          remoteJid,
          targetId,
          actorJid,
          rawStub === WAMessageStubType.ADMIN_REVOKE,
          nonEmptyJid(msg.key.participantAlt),
        );
      }
      return;
    }

    const rawMsgContent = msg.message;
    if (!rawMsgContent) {
      if (msg.key.isViewOnce && this.recordBoundedId(this.failedViewOnceIds, msg.key.id)) {
        if (process.env.NODE_ENV !== 'test') {
          console.info(
            `[SPY:AntiViewOnce] WhatsApp Companion Privacy stripped view-once payload (${remoteJid})`,
          );
        }
        if (remoteJid.endsWith('@g.us')) {
          const fallbackParticipant = msg.key.fromMe
            ? (this.getSelfRecoveryJid(sock) ?? remoteJid)
            : remoteJid;
          const rawSenderJid =
            nonEmptyJid(msg.key.participantAlt, msg.key.participant, fallbackParticipant) ??
            fallbackParticipant;
          const unavailableSender = this.pickDisplayPhone(rawSenderJid, msg.key.participantAlt);
          await this.notifyViewOnceFailure(
            sock,
            remoteJid,
            unavailableSender,
            'Server WhatsApp menahan payload View-Once dari perangkat tertaut (<unavailable type="view_once"> / view_once_unavailable_fanout).',
            rawSenderJid.includes('@') ? rawSenderJid : undefined,
          );
        }
      }
      return;
    }

    this.captureSenderFromMessage(msg);
    const unwrapped = unwrapWaMessageContent(rawMsgContent);

    // 1. Detect Revoke (protocolMessage.type === 0, directly or wrapped inside ephemeral/deviceSent)
    const protoMsg = rawMsgContent.protocolMessage ?? unwrapped?.protocolMessage;
    if (protoMsg && protoMsg.type === 0 && protoMsg.key?.id) {
      const actorJid =
        nonEmptyJid(protoMsg.invokerJid, msg.participant, msg.key.participant, remoteJid) ??
        remoteJid;
      const actorAltJid = nonEmptyJid(msg.key.participantAlt);
      const isAdminRevoke = Boolean(protoMsg.invokerJid);
      await this.handleRevoke(
        sock,
        remoteJid,
        protoMsg.key.id,
        actorJid,
        isAdminRevoke,
        actorAltJid,
      );
      return;
    }

    // 2. Detect Message Edit (protocolMessage.type === 14 or editedMessage, including inside ephemeral/deviceSent)
    const editEnv = extractEditEnvelope(rawMsgContent);
    const editedPayload = editEnv.payload;
    const editedTargetId = editEnv.targetId ?? msg.key.id;
    const isGroup = remoteJid.endsWith('@g.us');
    if (editedPayload && editedTargetId && this.automation) {
      await this.handleEdit(sock, remoteJid, editedTargetId, editedPayload);
      if (editEnv.isStandalone) return;
    }

    const shouldCacheRecentAppend = upsertType === 'append' && this.isRecentForSelfCache(msg);
    if (upsertType !== 'notify' && !shouldCacheRecentAppend) return;

    // 3. Extract metadata & cache text/metadata SYNCHRONOUSLY before any await or network download
    const built = this.buildCachedMessageFromWAMessage(sock, msg, remoteJid);
    const fallbackSelfJid = msg.key.fromMe
      ? (this.getSelfRecoveryJid(sock) ?? remoteJid)
      : remoteJid;
    const participantJid = built?.participantJid ?? (
      isGroup
        ? (nonEmptyJid(msg.key.participant, msg.participant) ?? fallbackSelfJid)
        : fallbackSelfJid
    );
    let participantAltJid = built?.participantAltJid;
    let senderPhone = built?.senderPhone ?? this.pickDisplayPhone(participantJid, participantAltJid);
    let senderName =
      built?.senderName ??
      (nonEmptyJid(msg.pushName) ??
        this.resolveKnownName(participantJid, participantAltJid) ??
        senderPhone);
    let isOwner = this.isBotOwner(senderPhone);

    const textBody = built?.textBody ?? extractTextFromWAMessage(rawMsgContent);
    const ctxInfo = getContextInfo(unwrapped);

    let mediaBase64: string | undefined;
    const baseCachedMsg: CachedWaMessage | null = built?.cached ?? null;
    if (this.automation && baseCachedMsg) {
      this.automation.cacheMessage(this.namespace, baseCachedMsg);
      this.flushPendingEarlyEvents(sock, baseCachedMsg.id);
    }

    if (isLidJid(participantJid) && !this.lidToPhone.has(stripDeviceSuffix(participantJid))) {
      const signalPn = await this.resolveLidViaSignal(sock, participantJid);
      if (signalPn) {
        participantAltJid = nonEmptyJid(participantAltJid, signalPn);
        senderPhone = this.pickDisplayPhone(participantJid, participantAltJid);
        senderName = this.resolveDisplayName(
          participantJid,
          participantAltJid,
          msg.pushName ?? undefined,
          senderPhone,
        );
        isOwner = this.isBotOwner(senderPhone);
        if (this.automation && baseCachedMsg) {
          const latest = this.automation.getCachedMessage(this.namespace, remoteJid, baseCachedMsg.id);
          this.automation.cacheMessage(this.namespace, {
            ...(latest ?? baseCachedMsg),
            senderAltJid: participantAltJid,
            senderPhone,
            senderName,
          });
        }
      }
    }

    const rootState = this.automation ? await this.automation.getState(this.namespace) : null;

    // 4. Auto-Read incoming messages (non-blocking so caching/anti-delete/anti-edit never stalls)
    if (upsertType === 'notify' && rootState?.autoread && !msg.key.fromMe) {
      void sock.readMessages([msg.key]).catch(() => {});
    }

    let mediaBuffer: Buffer | undefined;
    if (
      unwrapped?.imageMessage ||
      unwrapped?.stickerMessage ||
      unwrapped?.videoMessage ||
      unwrapped?.ptvMessage ||
      unwrapped?.audioMessage ||
      unwrapped?.documentMessage
    ) {
      mediaBuffer = this.mediaDownloader
        ? await this.mediaDownloader(msg, sock).catch(() => undefined)
        : await downloadWaMediaBuffer(msg, { sock, logger: this.logger });
      if (mediaBuffer && mediaBuffer.byteLength <= 16 * 1024 * 1024 &&
          (unwrapped.imageMessage || unwrapped.stickerMessage || unwrapped.audioMessage ||
            unwrapped.videoMessage || unwrapped.ptvMessage)) {
        mediaBase64 = mediaBuffer.toString('base64');
      }
      if (
        this.automation &&
        baseCachedMsg &&
        mediaBuffer &&
        mediaBuffer.byteLength <= MAX_CACHE_MEDIA_BYTES
      ) {
        const latest = this.automation.getCachedMessage(this.namespace, remoteJid, baseCachedMsg.id);
        this.automation.cacheMessage(this.namespace, {
          ...(latest ?? baseCachedMsg),
          text: latest?.text ?? baseCachedMsg.text,
          mediaBufferB64: mediaBuffer.toString('base64'),
        });
      }
    }

    // If current msg has no media but quotes a message with media, extract quoted media for command execution
    if (upsertType === 'notify' && !mediaBase64 && textBody.trim() && ctxInfo?.quotedMessage) {
      const qm = unwrapWaMessageContent(ctxInfo.quotedMessage);
      if (qm?.imageMessage || qm?.stickerMessage || qm?.videoMessage || qm?.audioMessage) {
        const fakeQuoted = {
          key: {
            remoteJid,
            id: ctxInfo.stanzaId ?? '',
            participant: ctxInfo.participant ?? participantJid,
          },
          message: ctxInfo.quotedMessage,
        } as WAMessage;
        const qbuf = this.mediaDownloader
          ? await this.mediaDownloader(fakeQuoted, sock).catch(() => undefined)
          : await downloadWaMediaBuffer(fakeQuoted, { sock, logger: this.logger });
        if (qbuf && (qm.imageMessage || qm.stickerMessage || qm.videoMessage || qm.audioMessage)) {
          mediaBase64 = qbuf.toString('base64');
        }
      }
    }

    // 5. (Cache already persisted pre-download and enriched with mediaBufferB64 above)

    // 5b. Group Anti View-Once (supports !fromMe and fromMe via notify or recent append, nested wrappers, image/video/audio)
    const isViewOnce = hasViewOnceWrapper(rawMsgContent);
    const allowViewOnceUpsert =
      upsertType === 'notify' ||
      (upsertType === 'append' &&
        Boolean(msg.key.fromMe && isViewOnce && this.isRecentForSelfCache(msg)));

    if (this.automation && isGroup && isViewOnce && allowViewOnceUpsert) {
      const grp = await this.automation.getGroupState(this.namespace, remoteJid);
      if (grp.antiviewonce) {
        if (!mediaBuffer) {
          if (this.recordBoundedId(this.failedViewOnceIds, msg.key.id)) {
            if (process.env.NODE_ENV !== 'test') {
              console.info(
                `[SPY:AntiViewOnce] View-Once detected but mediaBuffer missing (${this.namespace}): chat=${remoteJid} sender=${senderPhone}`,
              );
            }
            await this.notifyViewOnceFailure(
              sock,
              remoteJid,
              senderPhone,
              'Payload View-Once diterima tetapi unduhan/dekripsi media dari CDN WhatsApp gagal (mediaKey kedaluwarsa atau media kosong).',
              participantJid,
            );
          }
        } else if (this.recordBoundedId(this.processedViewOnceIds, msg.key.id)) {
          const baseCaption = spyCard({
            title: 'Anti View-Once',
            badge: 'TERPULIHKAN',
            sections: [
              {
                lines: [
                  `• Pengirim: @${senderPhone}`,
                  textBody ? `• Caption: ${textBody}` : null,
                  `• Waktu: ${formatWibTime()}`,
                ],
              },
            ],
            footer: 'Media sekali lihat otomatis disimpan ulang oleh proteksi grup.',
          });
          if (unwrapped?.imageMessage) {
            const sent = await sock.sendMessage(remoteJid, {
              image: mediaBuffer,
              caption: baseCaption,
              mentions: [participantJid],
            });
            this.trackSentId(sent?.key.id);
          } else if (unwrapped?.videoMessage || unwrapped?.ptvMessage) {
            const sent = await sock.sendMessage(remoteJid, {
              video: mediaBuffer,
              caption: baseCaption,
              mentions: [participantJid],
            });
            this.trackSentId(sent?.key.id);
          } else if (unwrapped?.audioMessage) {
            const s1 = await sock.sendMessage(remoteJid, {
              text: baseCaption,
              mentions: [participantJid],
            });
            this.trackSentId(s1?.key.id);
            const s2 = await sock.sendMessage(remoteJid, {
              audio: mediaBuffer,
              mimetype: unwrapped.audioMessage.mimetype ?? 'audio/mp4',
              ptt: Boolean(unwrapped.audioMessage.ptt),
            });
            this.trackSentId(s2?.key.id);
          }
          // Give owners a private copy when WhatsApp supplies decryptable media.
          const ownerTargets = [...new Set((this.ownerNumbers?.() ?? [])
            .map((phone) => phone.replace(/\D/g, ''))
            .filter(Boolean)
            .map((phone) => this.toJid(phone)))];
          await Promise.allSettled(ownerTargets.map(async (target) => {
            const media = unwrapped?.imageMessage
              ? { image: mediaBuffer, caption: baseCaption }
              : unwrapped?.videoMessage || unwrapped?.ptvMessage
                ? { video: mediaBuffer, caption: baseCaption }
                : unwrapped?.audioMessage
                  ? { audio: mediaBuffer, mimetype: unwrapped.audioMessage.mimetype ?? 'audio/ogg' }
                  : null;
            if (!media) return;
            const sent = await sock.sendMessage(target, media);
            this.trackSentId(sent?.key.id);
          }));
        }
      }
    }

    if (upsertType !== 'notify') return;

    // 6. Group real-time automations (captcha, moderation, stats, afk, auto-list)
    if (this.automation && isGroup && !msg.key.fromMe) {
      const grp = await this.automation.getGroupState(this.namespace, remoteJid);

      // Captcha verification check
      const pendingCap = this.automation.getPendingCaptcha(
        this.namespace,
        remoteJid,
        participantJid,
      );
      if (pendingCap) {
        if (textBody.trim().toUpperCase() === pendingCap.code) {
          this.automation.clearPendingCaptcha(this.namespace, remoteJid, participantJid);
          const sent = await sock.sendMessage(remoteJid, {
            text: spyCard({
              title: 'VERIFIKASI SELESAI',
              badge: 'TERKONFIRMASI',
              sections: [
                {
                  lines: [
                    `Selamat datang di grup, @${senderPhone}!`,
                    'Status anggota kamu kini terverifikasi penuh.',
                  ],
                },
              ],
              footer: 'Silakan ikuti aturan grup dan nikmati obrolan.',
            }),
            mentions: [participantJid],
          });
          this.trackSentId(sent?.key.id);
          return;
        }
      }

      // Track member message stats
      grp.memberLastActive[senderPhone] = Date.now();
      if (grp.totalpesanEnabled) {
        grp.memberMsgCounts[senderPhone] = (grp.memberMsgCounts[senderPhone] ?? 0) + 1;
      }
      const spamStreak = grp.antispam
        ? this.automation.recordSpamTick(this.namespace, remoteJid, senderPhone)
        : 0;

      // Moderation guards for non-owner members
      if (!isOwner) {
        const meta = await sock.groupMetadata(remoteJid).catch(() => null);
        const senderIsAdmin = this.isGroupAdmin(meta, participantJid, participantAltJid, senderPhone);

        if (!senderIsAdmin) {
          let violation: string | null = null;
          const lower = textBody.toLowerCase();
          const virtexHit = grp.antivirtex
            ? detectVirtexPayload(unwrapped, textBody, ctxInfo, mediaBuffer)
            : null;

          if (virtexHit?.detected) {
            violation = `Pesan Virtex terdeteksi (${virtexHit.reason})`;
          } else if (grp.antilinkchannel && /whatsapp\.com\/channel\//i.test(textBody)) {
            violation = 'Link Saluran WhatsApp dilarang (Anti-Link Channel)';
          } else if (grp.antiwame && /(wa\.me\/|api\.whatsapp\.com\/send)/i.test(textBody)) {
            violation = 'Link wa.me dilarang (Anti-WA.me)';
          } else if (
            grp.antilink &&
            containsExternalLink(textBody)
          ) {
            violation = 'Mengirim tautan dilarang (Anti-Link)';
          } else if (
            (grp.antitoxic || grp.antibadword) &&
            grp.badwords.some((w) => w && lower.includes(w.toLowerCase()))
          ) {
            violation = 'Menggunakan kata terlarang (Anti-Badword)';
          } else if (grp.antitagall && (ctxInfo?.mentionedJid?.length ?? 0) >= 8) {
            violation = 'Mention massal / hidetag dilarang (Anti-TagAll)';
          } else if (grp.antitagsw && rawMsgContent.groupStatusMentionMessage) {
            violation = 'Tag status grup dilarang (Anti-TagSW)';
          } else if (grp.antisticker && unwrapped?.stickerMessage) {
            violation = 'Stiker sedang dilarang di grup ini (Anti-Sticker)';
          } else if (
            grp.antispam &&
            spamStreak > 0 && spamStreak % 10 === 0
          ) {
            violation = 'Spam pesan beruntun (Anti-Spam)';
          } else if (
            grp.antibot &&
            msg.key.id &&
            (msg.key.id.startsWith('BAE5') || msg.key.id.startsWith('3EB0'))
          ) {
            violation = 'Terdeteksi memakai akun bot lain (Anti-Bot)';
          }

          if (violation) {
            const prevWarns = grp.warnings[senderPhone] ?? 0;
            const nextWarns = prevWarns + 1;
            const reachedMax = nextWarns >= grp.maxWarn;
            grp.warnings[senderPhone] = reachedMax ? 0 : nextWarns;

            const deleted = await sock.sendMessage(remoteJid, { delete: msg.key })
              .then(() => true).catch(() => false);
            await this.automation.persistState(this.namespace);
            if (reachedMax) {
              const kickResult = await this.tryRemoveGroupParticipant(
                sock,
                remoteJid,
                meta,
                participantJid,
                participantAltJid,
                senderPhone,
              );
              const sent = await sock.sendMessage(remoteJid, {
                text: kickResult.ok
                  ? spyCard({
                      title: 'MODERASI GRUP • KICK',
                      sections: [
                        {
                          lines: [
                            `• Target: @${senderPhone}`,
                            `• Pelanggaran: *${violation}*`,
                            !deleted ? '• Penghapusan pesan gagal; pastikan bot Admin Grup.' : null,
                            `• Akumulasi: Warn ${nextWarns}/${grp.maxWarn}`,
                            '• Tindakan: Anggota dikeluarkan dari grup.',
                          ],
                        },
                      ],
                      footer: 'Jaga ketertiban grup agar terhindar dari peringatan otomatis.',
                    })
                  : spyCard({
                      title: 'BATAS WARN TERCAPAI',
                      sections: [
                        {
                          lines: [
                            `• Target: @${senderPhone}`,
                            `• Pelanggaran: *${violation}*`,
                          !deleted ? '• Penghapusan pesan gagal; pastikan bot Admin Grup.' : null,
                            `• Status: Mencapai batas Warn ${nextWarns}/${grp.maxWarn}`,
                            `• Tindakan: gagal kick (${kickResult.reason})`,
                          ],
                        },
                      ],
                      footer: 'Jadikan bot sebagai Admin Grup agar penindakan otomatis berjalan.',
                    }),
                mentions: [participantJid],
              });
              this.trackSentId(sent?.key.id);
            } else {
              const sent = await sock.sendMessage(remoteJid, {
                text: spyCard({
                  title: 'PERINGATAN MODERASI',
                  badge: `WARN ${nextWarns}/${grp.maxWarn}`,
                  sections: [
                    {
                      lines: [
                        `• Pelaku: @${senderPhone}`,
                        `• Pelanggaran: *${violation}*`,
                        `• Akumulasi Warn: *${nextWarns}/${grp.maxWarn}*`,
                      ],
                    },
                  ],
                  footer: 'Mencapai batas maksimum akan mengeluarkan anggota otomatis.',
                }),
                mentions: [participantJid],
              });
              this.trackSentId(sent?.key.id);
            }
            return;
          }
        }
      }

      // Check group bot disable / mute rules
      if (grp.botDisabled && !isOwner) return;
      if (grp.mute && !isOwner) {
        const meta = await sock.groupMetadata(remoteJid).catch(() => null);
        if (!this.isGroupAdmin(meta, participantJid, participantAltJid, senderPhone)) return;
      }

      // Check AFK clear & mention notification
      const activeAfk = rootState?.afkUsers[senderPhone];
      if (activeAfk && rootState) {
        delete rootState.afkUsers[senderPhone];
        await this.automation.persistState(this.namespace);
        const mins = Math.max(1, Math.round((Date.now() - activeAfk.since) / 60_000));
        const sent = await sock.sendMessage(remoteJid, {
          text: `👋 @${senderPhone} kembali online setelah AFK ${mins} menit.`,
          mentions: [participantJid],
        });
        this.trackSentId(sent?.key.id);
      }
      if (ctxInfo?.mentionedJid?.length && rootState) {
        for (const mJid of ctxInfo.mentionedJid) {
          if (isLidJid(mJid)) {
            await this.resolveLidViaSignal(sock, mJid);
          }
          const mPhone = this.pickDisplayPhone(mJid);
          const afk = rootState.afkUsers[mPhone];
          if (afk && mPhone !== senderPhone) {
            const mins = Math.max(1, Math.round((Date.now() - afk.since) / 60_000));
            const sent = await sock.sendMessage(remoteJid, {
              text: `💤 @${mPhone} sedang AFK sejak ${mins} menit lalu (Alasan: ${afk.reason}).`,
              mentions: [mJid],
            });
            this.trackSentId(sent?.key.id);
          }
        }
      }

      // Check group exact auto-respon !list items
      const exactKey = textBody.trim().toLowerCase();
      if (exactKey && grp.listRespon[exactKey]) {
        await this.sendTriggeredReply(sock, remoteJid, senderPhone, senderName,
          grp.listRespon[exactKey]!, rootState?.privateGroupReplies ?? true);
        return;
      }
    }

    if (unwrapped?.stickerMessage && rootState) {
      const stickerKey = stickerReplyKey(rawMsgContent, mediaBuffer);
      const reply = (stickerKey && rootState.stickerReplies[stickerKey]) || rootState.stickerReplies['*'];
      if (reply) {
        await this.sendTriggeredReply(sock, remoteJid, senderPhone, senderName,
          reply, rootState.privateGroupReplies);
        return;
      }
    }

    if (msg.key.fromMe && !textBody.trim()) return;
    if (!textBody.trim()) return;

    // 7. Auto-typing UX indicator when enabled
    if (rootState?.autotyping) {
      await sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
    }

    try {
      await this.onMessage({
        senderPhone,
        senderName,
        replyJid: remoteJid,
        messageText: textBody,
        waMessageId: msg.key.id ?? undefined,
        mediaBase64,
        quotedText: ctxInfo?.quotedMessage ? extractTextFromWAMessage(ctxInfo.quotedMessage) : undefined,
        isGroup,
        rawMessage: msg,
      });
    } finally {
      if (rootState?.autotyping) {
        await sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
      }
    }
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    if (!this.sock) {
      await this.connect();
    }
    const cleanPhone = phoneNumber.replace(/\D/g, '');
    if (cleanPhone.length < 8) {
      throw new Error('Nomor HP tidak valid untuk pairing code.');
    }
    if (!this.sock) {
      throw new Error('Baileys socket belum siap.');
    }
    return this.sock.requestPairingCode(cleanPhone);
  }

  async logout(): Promise<void> {
    this.intentionallyClosed = true;
    this.reconnectAttempts = 0;
    this.connectionGeneration++;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      await this.sock?.logout();
    } catch {
      // ignore if already closed
    }
    this.cleanupSocket(this.sock);
    this.sock = null;
    this.clearSessionCaches();
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    await fs.rm(this.authDir, { recursive: true, force: true }).catch(() => {});
  }

  async disconnect(): Promise<void> {
    this.intentionallyClosed = true;
    this.reconnectAttempts = 0;
    this.connectionGeneration++;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupSocket(this.sock);
    this.sock = null;
    this.status = 'disconnected';
  }

  private requireSocket(): WASocket {
    if (!this.sock || this.status !== 'connected') {
      throw new Error('WhatsApp Baileys belum terhubung. Scan QR code terlebih dahulu.');
    }
    return this.sock;
  }

  async sendText(to: string, body: string): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await this.sendRawMessage(sock, this.toJid(to), { text: body });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendImageByUrl(to: string, imageUrl: string, caption?: string): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await this.sendRawMessage(sock, this.toJid(to), {
      image: { url: imageUrl },
      ...(caption ? { caption } : {}),
    });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async uploadMedia(
    buffer: Buffer,
    mimeType: string,
    _filename: string,
  ): Promise<MediaUploadResult> {
    const id = `baileys_media_${crypto.randomUUID()}`;
    this.mediaBufferCache.set(id, { buffer, mimeType });
    return {
      id,
      mimeType,
      sizeBytes: buffer.byteLength,
      dryRun: false,
    };
  }

  async sendSticker(to: string, mediaIdOrUrl: string, isUrl = false): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const cached = !isUrl ? this.mediaBufferCache.get(mediaIdOrUrl) : undefined;
    const sent = await this.sendRawMessage(sock, this.toJid(to), {
      sticker: cached ? cached.buffer : { url: mediaIdOrUrl },
    });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendImageBuffer(
    to: string,
    buffer: Buffer,
    _mimeType: string,
    caption?: string,
  ): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await this.sendRawMessage(sock, this.toJid(to), {
      image: buffer,
      ...(caption ? { caption } : {}),
    });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendStickerBuffer(to: string, webpBuffer: Buffer): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await this.sendRawMessage(sock, this.toJid(to), {
      sticker: webpBuffer,
    });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendDocumentBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    filename: string,
    caption?: string,
  ): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await this.sendRawMessage(sock, this.toJid(to), {
      document: buffer,
      mimetype: mimeType,
      fileName: filename,
      ...(caption ? { caption } : {}),
    });
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  private recordBoundedId(
    set: Set<string>,
    id?: string | null,
    max = DEFAULT_BOUNDED_ID_LIMIT,
  ): boolean {
    if (!id) return true;
    if (set.has(id)) return false;
    set.add(id);
    if (set.size > max) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
    return true;
  }

  private async handleRawMessageNode(sock: WASocket, node: BinaryNode): Promise<void> {
    if (!this.automation || !node || !Array.isArray(node.content)) return;
    const chatId = node.attrs?.from;
    if (!chatId || !chatId.endsWith('@g.us')) return;

    const children = node.content.filter(
      (c): c is BinaryNode => Boolean(c && typeof c === 'object' && 'tag' in c),
    );
    const unavailableNode = children.find(
      (c) =>
        c.tag === 'unavailable' &&
        (c.attrs?.type === 'view_once' || c.attrs?.type === 'view_once_unavailable_fanout'),
    );
    const hasEncryptedPayload = children.some((c) => c.tag === 'enc' || c.tag === 'plaintext');
    if (!unavailableNode || hasEncryptedPayload) return;

    const msgId = node.attrs?.id;
    if (!this.recordBoundedId(this.failedViewOnceIds, msgId)) return;

    const unavailableType = unavailableNode.attrs?.type ?? 'view_once';
    const rawSenderJid =
      node.attrs?.participant_pn ??
      node.attrs?.sender_pn ??
      node.attrs?.participant ??
      this.getSelfRecoveryJid(sock) ??
      chatId;
    const senderPhone = this.extractPhone(rawSenderJid);

    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `[SPY:AntiViewOnce] Raw CB:message unavailable (${unavailableType}): chat=${chatId} sender=${senderPhone} id=${msgId ?? 'unknown'}`,
      );
    }

    await this.notifyViewOnceFailure(
      sock,
      chatId,
      senderPhone,
      `Server WhatsApp menahan media View-Once untuk perangkat tertaut (<unavailable type="${unavailableType}"> / Phone-Only Privacy).`,
      rawSenderJid.includes('@') ? rawSenderJid : undefined,
    );
  }

  private async notifyViewOnceFailure(
    sock: WASocket,
    groupId: string,
    senderPhone: string,
    reason: string,
    senderJid?: string,
  ): Promise<void> {
    if (!this.automation) return;
    const grp = await this.automation.getGroupState(this.namespace, groupId);
    if (!grp.antiviewonce) return;

    const dmTargets = new Set<string>();
    const selfJid = this.getSelfRecoveryJid(sock);
    if (selfJid) dmTargets.add(selfJid);
    for (const ownerPhone of this.ownerNumbers?.() ?? []) {
      const digits = ownerPhone.replace(/\D/g, '');
      if (digits) dmTargets.add(this.toJid(digits));
    }

    const meta = await sock.groupMetadata(groupId).catch(() => null);
    const groupLabel = meta?.subject ? `${meta.subject} (${groupId})` : groupId;
    const dmText = spyCard({
      title: 'Anti View-Once • TERTAHAN',
      sections: [
        {
          lines: [
            `• Grup: *${groupLabel}*`,
            `• Pengirim: +${senderPhone}`,
            `• Alasan: ${reason}`,
            `• Waktu: ${formatWibTime()}`,
          ],
        },
      ],
      footer: 'Media hanya dapat dilihat langsung pada perangkat HP utama.',
    });

    const groupMentionJid = senderJid && senderPhone !== this.extractPhone(groupId) ? [senderJid] : [];
    const senderTag = groupMentionJid.length > 0 ? `@${senderPhone}` : 'anggota/perangkat lain';
    const groupNotice = spyCard({
      title: `Anti View-Once (${senderTag})`,
      sections: [
        {
          lines: [
            'Media View-Once terdeteksi tetapi tidak dapat dipulihkan oleh bot.',
            '• Kendala: *Phone-Only / view_once_unavailable_fanout*',
            '• Penjelasan: Server WhatsApp tidak mengirimkan kunci media ke perangkat tertaut.',
          ],
        },
      ],
      footer: 'Hanya HP utama yang berhak membuka media View-Once tersebut.',
    });

    const deliveries: Array<Promise<void>> = [
      sock
        .sendMessage(groupId, {
          text: groupNotice,
          ...(groupMentionJid.length > 0 ? { mentions: groupMentionJid } : {}),
        })
        .then((sent) => {
          this.trackSentId(sent?.key.id);
        })
        .catch(() => {}),
      ...Array.from(dmTargets).map((targetJid) =>
        sock
          .sendMessage(targetJid, { text: dmText })
          .then((sent) => {
            this.trackSentId(sent?.key.id);
          })
          .catch(() => {}),
      ),
    ];

    await Promise.all(deliveries);
  }

  private findGroupParticipant(
    meta: GroupMetadata | null,
    participantJid: string,
    participantAltJid?: string,
    senderPhone?: string,
  ): GroupParticipant | undefined {
    if (!meta?.participants?.length) return undefined;
    const phoneDigits = senderPhone?.replace(/\D/g, '');
    return meta.participants.find((p) => {
      const candidateJids = [p.id, p.phoneNumber, p.lid].filter((x): x is string =>
        Boolean(x?.includes('@')),
      );
      if (
        candidateJids.some((c) =>
          this.isSameIdentity(c, p.phoneNumber ?? p.lid, participantJid, participantAltJid),
        )
      ) {
        return true;
      }
      return Boolean(
        phoneDigits &&
          candidateJids.some((c) => this.extractPhone(c) === phoneDigits),
      );
    });
  }

  private isGroupAdmin(
    meta: GroupMetadata | null,
    participantJid: string,
    participantAltJid?: string,
    senderPhone?: string,
  ): boolean {
    const p = this.findGroupParticipant(meta, participantJid, participantAltJid, senderPhone);
    return Boolean(p?.admin || p?.isAdmin || p?.isSuperAdmin);
  }

  private async tryRemoveGroupParticipant(
    sock: WASocket,
    groupId: string,
    meta: GroupMetadata | null,
    participantJid: string,
    participantAltJid?: string,
    senderPhone?: string,
  ): Promise<{ ok: boolean; reason?: string }> {
    const matched = this.findGroupParticipant(meta, participantJid, participantAltJid, senderPhone);
    const digits = senderPhone?.replace(/\D/g, '');
    const candidates = Array.from(
      new Set(
        [
          matched?.id,
          participantJid,
          participantAltJid,
          matched?.lid,
          matched?.phoneNumber,
          digits ? `${digits}@s.whatsapp.net` : undefined,
        ].filter((j): j is string => Boolean(j?.includes('@'))),
      ),
    );

    let lastReason = 'target JID tidak ditemukan';
    for (const targetJid of candidates) {
      try {
        const res = await sock.groupParticipantsUpdate(groupId, [targetJid], 'remove');
        const firstStatus =
          Array.isArray(res) && res[0] && 'status' in res[0] && res[0].status
            ? String(res[0].status)
            : '200';
        if (firstStatus === '200') return { ok: true };
        if (firstStatus === '403' || firstStatus === '401') {
          return { ok: false, reason: `bot belum menjadi Admin Grup (${firstStatus})` };
        }
        lastReason = `status ${firstStatus}`;
      } catch (err) {
        lastReason = err instanceof Error ? err.message : 'gagal request ke WhatsApp';
      }
    }
    return { ok: false, reason: lastReason };
  }

  async markAsRead(messageId: string, remoteJid?: string, participant?: string): Promise<void> {
    if (!this.sock || this.status !== 'connected' || !remoteJid) return;
    await this.sock
      .readMessages([{ remoteJid, id: messageId, participant }])
      .catch(() => {});
  }
}
