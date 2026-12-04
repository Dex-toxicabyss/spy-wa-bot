import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BaileysStatusDto } from '@spy/shared';
import makeWASocket, {
  type BinaryNode,
  Browsers,
  DisconnectReason,
  type GroupMetadata,
  type GroupParticipant,
  type WASocket,
  type WAMessage,
  WAMessageStubType,
  type proto,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import type {
  BaileysAutomationService,
  CachedWaMessage,
} from '../services/baileys-automation-service.js';
import { detectVirtexPayload } from '../utils/virtex-detector.js';
import {
  downloadWaMediaBuffer,
  hasViewOnceWrapper,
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
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.protocolMessage?.type === 14) {
      return {
        payload: cur.protocolMessage.editedMessage ?? null,
        targetId: cur.protocolMessage.key?.id ?? null,
        isStandalone: true,
      };
    }
    if (cur.editedMessage?.message) {
      const inner = cur.editedMessage.message;
      const innerProto = inner.protocolMessage;
      return {
        payload: innerProto?.type === 14 ? (innerProto.editedMessage ?? inner) : inner,
        targetId: innerProto?.key?.id ?? null,
        isStandalone: true,
      };
    }
    if (cur.ephemeralMessage?.message) {
      cur = cur.ephemeralMessage.message;
      continue;
    }
    if (cur.deviceSentMessage?.message) {
      cur = cur.deviceSentMessage.message;
      continue;
    }
    if (cur.viewOnceMessage?.message) {
      cur = cur.viewOnceMessage.message;
      continue;
    }
    if (cur.viewOnceMessageV2?.message) {
      cur = cur.viewOnceMessageV2.message;
      continue;
    }
    if (cur.viewOnceMessageV2Extension?.message) {
      cur = cur.viewOnceMessageV2Extension.message;
      continue;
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
    m.videoMessage?.caption ??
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
  private readonly failedViewOnceIds = new Set<string>();
  private readonly pendingEarlyEvents = new Map<string, PendingEarlyEvent>();
  private readonly groupSubjectCache = new Map<string, { subject: string; expiresAt: number }>();
  private readonly mediaBufferCache = new Map<string, { buffer: Buffer; mimeType: string }>();

  private sock: WASocket | null = null;
  private connectionGeneration = 0;
  private unlinkedQrCount = 0;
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
        const waWeb = await fetchLatestWaWebVersion({});
        version = waWeb.version;
      } catch {
        const fallback = await fetchLatestBaileysVersion();
        version = fallback.version;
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
      sock.ev.on('creds.update', saveCreds);

      const wsListener = (node: BinaryNode) => {
        if (this.connectionGeneration !== generation) return;
        void this.handleRawMessageNode(sock, node).catch(() => {});
      };
      this.wsMessageListener = wsListener;
      (sock as unknown as { ws?: { on?: (ev: string, fn: (n: BinaryNode) => void) => void } })
        .ws?.on?.('CB:message', wsListener);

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
          this.status = 'connected';
          this.qrDataUrl = null;
          this.lastError = null;
          this.connectedUser = sock.user
            ? { id: sock.user.id, name: sock.user.name }
            : { id: 'linked' };
          console.log(
            `[SPY WA • Baileys] Terhubung sebagai ${this.connectedUser.name ?? this.connectedUser.id}`,
          );

          if (this.automation) {
            const rootState = await this.automation.getState(this.namespace);
            await sock
              .sendPresenceUpdate(rootState.markonline ? 'available' : 'unavailable')
              .catch(() => {});

            this.automation.registerSender(this.namespace, async (chatId, text) => {
              const sent = await sock.sendMessage(this.toJid(chatId), { text });
              this.trackSentId(sent?.key.id);
            });

            this.automation.registerGroupController(
              this.namespace,
              async (groupId, open, announcementText) => {
                await sock.groupSettingUpdate(
                  groupId,
                  open ? 'not_announcement' : 'announcement',
                );
                if (announcementText) {
                  const sent = await sock.sendMessage(groupId, { text: announcementText });
                  this.trackSentId(sent?.key.id);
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
            this.status = 'disconnected';
            this.qrDataUrl = null;
            this.lastError =
              'Sesi WhatsApp keluar (logged out). Klik Connect & Generate QR untuk tautkan ulang.';
            await fs.rm(this.authDir, { recursive: true, force: true }).catch(() => {});
            return;
          }

          this.status = 'connecting';
          this.lastError = `Koneksi terputus (${statusCode ?? 'unknown'}), menyambung ulang...`;
          this.reconnectTimer = setTimeout(() => {
            if (this.connectionGeneration === generation && !this.intentionallyClosed) {
              void this.connect();
            }
          }, 1500);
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
            const chatId = u.key.remoteJid;
            const targetMsgId = u.key.id;
            if (!chatId || !targetMsgId) return;

            const editEnv = extractEditEnvelope(u.update.message);
            if (editEnv.payload) {
              const editTargetId = editEnv.targetId ?? targetMsgId;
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
              const stubJid = stubParams.find(
                (p): p is string => typeof p === 'string' && p.includes('@'),
              );
              const actorJid =
                u.update.participant ??
                u.update.key?.participant ??
                u.key.participant ??
                stubJid ??
                chatId;
              const actorAltJid = u.update.key?.participantAlt ?? u.key.participantAlt;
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
        const rootState = await this.automation.getState(this.namespace);
        if (!rootState.anticall) return;
        for (const call of calls) {
          if (call.status === 'offer') {
            await sock.rejectCall(call.id, call.from).catch(() => {});
            const sent = await sock
              .sendMessage(call.from, {
                text: '📵 Panggilan suara/video otomatis ditolak karena fitur *Anti-Call* aktif.',
              })
              .catch(() => undefined);
            this.trackSentId(sent?.key.id);
          }
        }
      });
    } catch (err) {
      if (this.connectionGeneration !== generation) return;
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : 'Gagal inisialisasi Baileys socket';
    }
  }

  private getSelfRecoveryJid(sock: WASocket): string | null {
    const sockPhone = sock.user?.id ? this.extractPhone(sock.user.id) : '';
    if (sockPhone) return `${sockPhone}@s.whatsapp.net`;
    const ownerPhone = this.ownerNumbers?.()[0];
    return ownerPhone ? this.toJid(ownerPhone) : null;
  }

  private isRecentForSelfCache(msg: WAMessage): boolean {
    const rawTs = msg.messageTimestamp;
    if (rawTs == null) return true;
    const sec =
      typeof rawTs === 'number'
        ? rawTs
        : typeof rawTs === 'object' && 'toNumber' in rawTs
          ? rawTs.toNumber()
          : Number(rawTs);
    if (!Number.isFinite(sec) || sec <= 0) return true;
    return Math.floor(Date.now() / 1000) - sec <= 900;
  }

  private isSameIdentity(
    aJid: string | undefined,
    aAltJid: string | undefined,
    bJid: string | undefined,
    bAltJid: string | undefined,
  ): boolean {
    const aPhones = [aJid, aAltJid]
      .filter((x): x is string => Boolean(x?.includes('@')))
      .map((x) => this.extractPhone(x));
    const bPhones = new Set(
      [bJid, bAltJid]
        .filter((x): x is string => Boolean(x?.includes('@')))
        .map((x) => this.extractPhone(x)),
    );
    return aPhones.some((p) => bPhones.has(p));
  }

  private pickDisplayPhone(primaryJid: string, altJid?: string): string {
    const preferred =
      altJid && (altJid.endsWith('@s.whatsapp.net') || altJid.endsWith('@c.us'))
        ? altJid
        : primaryJid;
    return this.extractPhone(preferred);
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

  private async sendRevokePayload(
    sock: WASocket,
    destJid: string,
    header: string,
    mentions: string[],
    cached: CachedWaMessage,
    nextRecoveryDepth?: number,
  ): Promise<void> {
    if (cached.mediaBufferB64 && cached.mediaType) {
      const buf = Buffer.from(cached.mediaBufferB64, 'base64');
      if (cached.mediaType === 'image') {
        const sent = await sock.sendMessage(destJid, {
          image: buf,
          caption: header,
          mentions,
        });
        this.trackRecoverySentMessage(sock, destJid, sent?.key.id, cached, nextRecoveryDepth);
        return;
      }
      if (cached.mediaType === 'video') {
        const sent = await sock.sendMessage(destJid, {
          video: buf,
          caption: header,
          mentions,
        });
        this.trackRecoverySentMessage(sock, destJid, sent?.key.id, cached, nextRecoveryDepth);
        return;
      }
      if (cached.mediaType === 'sticker') {
        const s1 = await sock.sendMessage(destJid, { text: header, mentions });
        this.trackRecoverySentMessage(sock, destJid, s1?.key.id, cached, nextRecoveryDepth);
        const s2 = await sock.sendMessage(destJid, { sticker: buf });
        this.trackRecoverySentMessage(sock, destJid, s2?.key.id, cached, nextRecoveryDepth);
        return;
      }
      if (cached.mediaType === 'audio') {
        const s1 = await sock.sendMessage(destJid, { text: header, mentions });
        this.trackRecoverySentMessage(sock, destJid, s1?.key.id, cached, nextRecoveryDepth);
        const s2 = await sock.sendMessage(destJid, {
          audio: buf,
          mimetype: cached.mimeType ?? 'audio/mp4',
        });
        this.trackRecoverySentMessage(sock, destJid, s2?.key.id, cached, nextRecoveryDepth);
        return;
      }
      const sDoc = await sock.sendMessage(destJid, {
        document: buf,
        mimetype: cached.mimeType ?? 'application/octet-stream',
        fileName: cached.fileName ?? 'deleted-file',
        caption: header,
        mentions,
      });
      this.trackRecoverySentMessage(sock, destJid, sDoc?.key.id, cached, nextRecoveryDepth);
      return;
    }

    const sendWithFallback = async (
      content: Parameters<WASocket['sendMessage']>[1],
      retryWithoutMentions?: Parameters<WASocket['sendMessage']>[1],
    ) => {
      try {
        const sent = await sock.sendMessage(destJid, content);
        this.trackRecoverySentMessage(sock, destJid, sent?.key.id, cached, nextRecoveryDepth);
      } catch (err) {
        if (retryWithoutMentions) {
          const sent = await sock.sendMessage(destJid, retryWithoutMentions);
          this.trackRecoverySentMessage(sock, destJid, sent?.key.id, cached, nextRecoveryDepth);
          return;
        }
        throw err;
      }
    };

    const textMsg = header || `🗑️ *ANTI-DELETE*: Pesan ditarik oleh @${cached.senderPhone}.`;
    await sendWithFallback(
      { text: textMsg, mentions },
      mentions.length ? { text: textMsg } : undefined,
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
      if (!grp.antiedit) return;
    } else {
      const rootState = await this.automation.getState(this.namespace);
      const pcEditEnabled = rootState.antieditpc ?? rootState.antideletepc;
      if (!pcEditEnabled) return;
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
      const senderLabel = isGroup
        ? `@${oldCached.senderPhone}`
        : `@${oldCached.senderPhone} (${oldCached.senderName})`;
      const sent = await sock.sendMessage(chatId, {
        text: `✏️ *ANTI-EDIT ${isGroup ? 'GRUP' : 'CHAT PRIBADI'}*\n• Pengirim: ${senderLabel}\n• Pesan Asli: "${prevText || '(tanpa teks/caption)'}"\n• Diedit Menjadi: "${newText || '(kosong / caption dihapus)'}"`,
        mentions: [oldCached.senderJid],
      });
      const recoverySnapshot: CachedWaMessage = {
        ...oldCached,
        text: `Catatan Anti-Edit:\n• Pesan Asli: "${prevText || '(tanpa teks/caption)'}"\n• Diedit Menjadi: "${newText || '(kosong / caption dihapus)'}"`,
      };
      this.trackRecoverySentMessage(
        sock,
        chatId,
        sent?.key.id,
        recoverySnapshot,
        isGroup ? 1 : undefined,
      );
      this.automation.cacheMessage(this.namespace, { ...oldCached, text: newText });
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

    const actorKnown = actorJid !== chatId && actorJid.includes('@');
    const botSelfJid = this.getSelfRecoveryJid(sock) ?? undefined;
    const sockLid = (sock.user as { lid?: string } | undefined)?.lid ?? undefined;
    const deletedByBotSelf =
      actorKnown && this.isSameIdentity(actorJid, actorAltJid, botSelfJid, sockLid);
    const deletedByDifferentActor =
      actorKnown &&
      !this.isSameIdentity(actorJid, actorAltJid, cached.senderJid, cached.senderAltJid);
    const deletedByOtherAdmin =
      cached.isGroup &&
      (cached.isBotRecovery
        ? isAdminRevoke || (actorKnown && !deletedByBotSelf)
        : deletedByDifferentActor || isAdminRevoke);
    const actorPhone = actorKnown ? this.pickDisplayPhone(actorJid, actorAltJid) : '';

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
        ? Array.from(new Set([cached.senderJid, actorJid]))
        : [cached.senderJid];

      const deletedByLine =
        includeActorMention && actorPhone
          ? `• Dihapus oleh Admin: @${actorPhone}`
          : deletedByOtherAdmin || isAdminRevoke
            ? '• Dihapus oleh: Admin Grup'
            : '';

      const chainBadge =
        nextDepth > 1 ? ` (#${nextDepth}/${MAX_RECOVERY_CHAIN_DEPTH})` : '';
      const header = [
        `🗑️ *ANTI-DELETE ${cached.isGroup ? 'GRUP' : 'CHAT PRIBADI'}${chainBadge}*`,
        `• Pengirim: @${cached.senderPhone} (${cached.senderName})`,
        deletedByLine,
        cached.text ? `• Isi Pesan:\n${cached.text}` : '',
      ]
        .filter(Boolean)
        .join('\n');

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

            const selfHeader = [
              '🗂️ *BACKUP SELF-DELETE*',
              `• Asal: ${locationLabel}`,
              deletedByLine,
              cached.text ? `• Isi Pesan:\n${cached.text}` : '',
            ]
              .filter(Boolean)
              .join('\n');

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
    ev: { id: string; participants: Array<string | { id: string }>; action: string; author?: string },
  ): Promise<void> {
    if (!this.automation) return;
    const groupId = ev.id;
    const rootState = await this.automation.getState(this.namespace);
    const grp = await this.automation.getGroupState(this.namespace, groupId);
    const meta = await sock.groupMetadata(groupId).catch(() => null);
    const groupName = meta?.subject ?? 'Grup';

    for (const rawParticipant of ev.participants) {
      const pJid =
        typeof rawParticipant === 'string'
          ? rawParticipant
          : (rawParticipant as { id: string }).id;
      const phone = this.extractPhone(pJid);

      if (ev.action === 'add') {
        if (rootState.blacklistGlobal.includes(phone) || grp.blacklist.includes(phone)) {
          await sock.groupParticipantsUpdate(groupId, [pJid], 'remove').catch(() => {});
          const sent = await sock.sendMessage(groupId, {
            text: `⛔ @${phone} otomatis dikeluarkan karena berada dalam daftar blacklist.`,
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
          continue;
        }

        if (grp.antiluar && !phone.startsWith('62')) {
          await sock.groupParticipantsUpdate(groupId, [pJid], 'remove').catch(() => {});
          const sent = await sock.sendMessage(groupId, {
            text: `🌏 @${phone} ditolak oleh *Anti-Luar* (hanya menerima nomor Indonesia +62).`,
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
          continue;
        }

        if (grp.captchaEnabled) {
          const cap = this.automation.setPendingCaptcha(this.namespace, groupId, pJid);
          const sent = await sock.sendMessage(groupId, {
            text: `🔐 *Verifikasi Anggota Baru*\nHalo @${phone}! Ketik kode \`${cap.code}\` dalam 90 detik agar tidak dikeluarkan otomatis.`,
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
          text: `⬆️ *Promote Detector:* @${phone} diangkat menjadi admin grup!`,
          mentions: [pJid],
        });
        this.trackSentId(sent?.key.id);
      } else if (ev.action === 'demote') {
        if (grp.demotedetector) {
          const sent = await sock.sendMessage(groupId, {
            text: `⬇️ *Demote Detector:* Jabatan admin @${phone} telah dicabut.`,
            mentions: [pJid],
          });
          this.trackSentId(sent?.key.id);
        }
        if (grp.antikudeta && ev.author) {
          const actorPhone = this.extractPhone(ev.author);
          const botPhone = this.connectedUser?.id ? this.extractPhone(this.connectedUser.id) : '';
          if (
            actorPhone !== botPhone &&
            !this.isBotOwner(actorPhone) &&
            !grp.whitelistkudeta.includes(actorPhone)
          ) {
            const count = this.automation.recordAdminDemote(this.namespace, groupId, ev.author);
            if (count >= 2) {
              await sock.groupParticipantsUpdate(groupId, [ev.author], 'demote').catch(() => {});
              const sent = await sock.sendMessage(groupId, {
                text: `🛡️ *Anti-Kudeta:* Admin @${actorPhone} diturunkan karena mencabut admin lain secara beruntun!`,
                mentions: [ev.author],
              });
              this.trackSentId(sent?.key.id);
            }
          }
        }
      }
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
      const stubParams = Array.isArray(msg.messageStubParameters)
        ? (msg.messageStubParameters as unknown[]).filter(
            (p): p is string => typeof p === 'string',
          )
        : [];
      const protoKey =
        msg.message?.protocolMessage?.key ??
        unwrapWaMessageContent(msg.message)?.protocolMessage?.key;
      const matchedCachedId = stubParams.find((p) =>
        Boolean(this.automation?.getCachedMessage(this.namespace, remoteJid, p)),
      );
      const targetId = protoKey?.id ?? matchedCachedId ?? msg.key.id;
      if (targetId) {
        const stubJid = stubParams.find((p) => p.includes('@'));
        const actorJid = msg.participant ?? msg.key.participant ?? stubJid ?? remoteJid;
        await this.handleRevoke(
          sock,
          remoteJid,
          targetId,
          actorJid,
          rawStub === WAMessageStubType.ADMIN_REVOKE,
          msg.key.participantAlt,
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
            msg.key.participantAlt ?? msg.key.participant ?? fallbackParticipant;
          const unavailableSender = this.extractPhone(rawSenderJid);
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

    const unwrapped = unwrapWaMessageContent(rawMsgContent);

    // 1. Detect Revoke (protocolMessage.type === 0, directly or wrapped inside ephemeral/deviceSent)
    const protoMsg = rawMsgContent.protocolMessage ?? unwrapped?.protocolMessage;
    if (protoMsg && protoMsg.type === 0 && protoMsg.key?.id) {
      const actorJid =
        protoMsg.invokerJid ?? msg.participant ?? msg.key.participant ?? remoteJid;
      const actorAltJid = msg.key.participantAlt;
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

    const fallbackSelfJid = msg.key.fromMe
      ? (this.getSelfRecoveryJid(sock) ?? remoteJid)
      : remoteJid;
    const participantJid = isGroup
      ? (msg.key.participant ?? fallbackSelfJid)
      : fallbackSelfJid;
    const sockLid = msg.key.fromMe
      ? ((sock.user as { lid?: string } | undefined)?.lid ?? undefined)
      : undefined;
    const participantAltJid =
      (isGroup ? msg.key.participantAlt : msg.key.remoteJidAlt) ?? sockLid;
    const senderPhone = this.pickDisplayPhone(participantJid, participantAltJid);
    const senderName = msg.pushName || senderPhone;
    const isOwner = this.isBotOwner(senderPhone);

    // 3. Extract metadata & cache text/metadata SYNCHRONOUSLY before any await or network download
    const textBody = extractTextFromWAMessage(rawMsgContent);
    const ctxInfo = getContextInfo(unwrapped);

    let mediaBase64: string | undefined;
    let cachedMediaType: CachedWaMessage['mediaType'];
    let cachedMime: string | undefined;
    let cachedFileName: string | undefined;

    if (unwrapped?.imageMessage) {
      cachedMediaType = 'image';
      cachedMime = unwrapped.imageMessage.mimetype ?? 'image/jpeg';
    } else if (unwrapped?.videoMessage) {
      cachedMediaType = 'video';
      cachedMime = unwrapped.videoMessage.mimetype ?? 'video/mp4';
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

    const baseCachedMsg: CachedWaMessage | null =
      this.automation && msg.key.id
        ? {
            id: msg.key.id,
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
          }
        : null;
    if (this.automation && baseCachedMsg) {
      this.automation.cacheMessage(this.namespace, baseCachedMsg);
      this.flushPendingEarlyEvents(sock, baseCachedMsg.id);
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
      unwrapped?.audioMessage ||
      unwrapped?.documentMessage
    ) {
      mediaBuffer = this.mediaDownloader
        ? await this.mediaDownloader(msg, sock).catch(() => undefined)
        : await downloadWaMediaBuffer(msg, { sock, logger: this.logger });
      if (mediaBuffer && (unwrapped.imageMessage || unwrapped.stickerMessage)) {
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
          ...baseCachedMsg,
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
        if (qbuf && (qm.imageMessage || qm.stickerMessage)) {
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
          const baseCaption = `👁️ *Anti View-Once* (dari @${senderPhone})${textBody ? `\n${textBody}` : ''}`;
          if (unwrapped?.imageMessage) {
            const sent = await sock.sendMessage(remoteJid, {
              image: mediaBuffer,
              caption: baseCaption,
              mentions: [participantJid],
            });
            this.trackSentId(sent?.key.id);
          } else if (unwrapped?.videoMessage) {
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
            text: `✅ Verifikasi berhasil! Selamat datang di grup, @${senderPhone}.`,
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
            /(chat\.whatsapp\.com\/|https?:\/\/)/i.test(textBody)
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
            this.automation.recordSpamTick(this.namespace, remoteJid, senderPhone) >= 6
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

            await sock.sendMessage(remoteJid, { delete: msg.key }).catch(() => {});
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
                  ? `🚫 *@${senderPhone}* dikeluarkan karena melanggar *${violation}* (Warn ${nextWarns}/${grp.maxWarn}).`
                  : `⚠️ *@${senderPhone}* mencapai batas Warn (${nextWarns}/${grp.maxWarn}) karena *${violation}*, namun gagal kick (${kickResult.reason}).`,
                mentions: [participantJid],
              });
              this.trackSentId(sent?.key.id);
            } else {
              const sent = await sock.sendMessage(remoteJid, {
                text: `⚠️ @${senderPhone}: *${violation}* (Warn ${nextWarns}/${grp.maxWarn}).`,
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
      if (rootState?.afkUsers[senderPhone]) {
        const afk = rootState.afkUsers[senderPhone];
        delete rootState.afkUsers[senderPhone];
        await this.automation.persistState(this.namespace);
        const mins = Math.max(1, Math.round((Date.now() - afk.since) / 60_000));
        const sent = await sock.sendMessage(remoteJid, {
          text: `👋 @${senderPhone} kembali online setelah AFK ${mins} menit.`,
          mentions: [participantJid],
        });
        this.trackSentId(sent?.key.id);
      }
      if (ctxInfo?.mentionedJid?.length && rootState) {
        for (const mJid of ctxInfo.mentionedJid) {
          const mPhone = this.extractPhone(mJid);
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
        const sent = await sock.sendMessage(remoteJid, { text: grp.listRespon[exactKey]! });
        this.trackSentId(sent?.key.id);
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
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    await fs.rm(this.authDir, { recursive: true, force: true }).catch(() => {});
  }

  async disconnect(): Promise<void> {
    this.intentionallyClosed = true;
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
    const sent = await sock.sendMessage(this.toJid(to), { text: body });
    this.trackSentId(sent?.key.id);
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendImageByUrl(to: string, imageUrl: string, caption?: string): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await sock.sendMessage(this.toJid(to), {
      image: { url: imageUrl },
      ...(caption ? { caption } : {}),
    });
    this.trackSentId(sent?.key.id);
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
    const sent = await sock.sendMessage(this.toJid(to), {
      sticker: cached ? cached.buffer : { url: mediaIdOrUrl },
    });
    this.trackSentId(sent?.key.id);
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
    const sent = await sock.sendMessage(this.toJid(to), {
      image: buffer,
      ...(caption ? { caption } : {}),
    });
    this.trackSentId(sent?.key.id);
    return {
      messageId: sent?.key.id ?? `baileys.${crypto.randomUUID()}`,
      provider: 'baileys',
      dryRun: false,
    };
  }

  async sendStickerBuffer(to: string, webpBuffer: Buffer): Promise<AdapterSendResult> {
    const sock = this.requireSocket();
    const sent = await sock.sendMessage(this.toJid(to), {
      sticker: webpBuffer,
    });
    this.trackSentId(sent?.key.id);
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
    const sent = await sock.sendMessage(this.toJid(to), {
      document: buffer,
      mimetype: mimeType,
      fileName: filename,
      ...(caption ? { caption } : {}),
    });
    this.trackSentId(sent?.key.id);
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
    const dmText = [
      `👁️ *[Anti View-Once]* Media View-Once terdeteksi di *${groupLabel}* (pengirim: +${senderPhone}), tetapi tidak dapat dibuka/dikirim ulang.`,
      `📌 *Alasan:* ${reason}`,
    ].join('\n');

    const groupMentionJid = senderJid && senderPhone !== this.extractPhone(groupId) ? [senderJid] : [];
    const senderTag = groupMentionJid.length > 0 ? `@${senderPhone}` : 'anggota/perangkat lain';
    const groupNotice = [
      `👁️ *Anti View-Once (${senderTag})*`,
      `⚠️ Media View-Once ini ditahan oleh server WhatsApp (*Phone-Only / view_once_unavailable_fanout*), sehingga gambar/video hanya dikirim ke HP utama dan tidak dapat diakses oleh bot / WhatsApp Web.`,
    ].join('\n');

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
