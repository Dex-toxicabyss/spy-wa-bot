import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BaileysStatusDto } from '@spy/shared';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  type WASocket,
  type WAMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import type { AdapterSendResult, MediaUploadResult, MessagingAdapter } from './types.js';

export interface BaileysInboundEvent {
  senderPhone: string;
  senderName: string;
  replyJid: string;
  messageText: string;
  waMessageId?: string;
  mediaBase64?: string;
  isGroup: boolean;
  rawMessage: WAMessage;
}

export interface BaileysAdapterOptions {
  authDir: string;
  adapterMode: 'cloud' | 'baileys' | 'both';
  maxUnlinkedQrCycles?: number;
  onMessage: (event: BaileysInboundEvent) => Promise<void>;
}

export class BaileysAdapter implements MessagingAdapter {
  readonly channel = 'baileys' as const;
  readonly supportsCloudApi = false;

  private readonly authDir: string;
  private readonly adapterMode: 'cloud' | 'baileys' | 'both';
  private readonly maxUnlinkedQrCycles?: number;
  private readonly onMessage: (event: BaileysInboundEvent) => Promise<void>;
  private readonly logger = pino({ level: 'silent' });
  private readonly sentMessageIds = new Set<string>();
  private readonly mediaBufferCache = new Map<string, { buffer: Buffer; mimeType: string }>();

  private sock: WASocket | null = null;
  private connectionGeneration = 0;
  private unlinkedQrCount = 0;
  private status: BaileysStatusDto['connectionStatus'] = 'disconnected';
  private qrDataUrl: string | null = null;
  private connectedUser: BaileysStatusDto['connectedUser'] = null;
  private lastError: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private intentionallyClosed = false;

  constructor(options: BaileysAdapterOptions) {
    this.authDir = path.resolve(options.authDir);
    this.adapterMode = options.adapterMode;
    this.maxUnlinkedQrCycles = options.maxUnlinkedQrCycles;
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

  private trackSentId(id?: string | null): void {
    if (!id) return;
    this.sentMessageIds.add(id);
    if (this.sentMessageIds.size > 500) {
      const first = this.sentMessageIds.values().next().value;
      if (first) this.sentMessageIds.delete(first);
    }
  }

  private cleanupSocket(sock: WASocket | null): void {
    if (!sock) return;
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.ev.removeAllListeners('messages.upsert');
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
        syncFullHistory: false,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        if (this.connectionGeneration !== generation) return;

        if (update.qr) {
          this.unlinkedQrCount += 1;
          if (this.maxUnlinkedQrCycles && this.unlinkedQrCount > this.maxUnlinkedQrCycles) {
            this.intentionallyClosed = true;
            this.status = 'disconnected';
            this.qrDataUrl = null;
            this.lastError = 'QR kedaluwarsa karena belum di-scan. Klik Connect & Generate QR untuk membuat QR baru.';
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
        }

        if (update.connection === 'close') {
          const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } })
            ?.output?.statusCode;
          this.connectedUser = null;

          if (this.intentionallyClosed) {
            this.status = 'disconnected';
            return;
          }

          if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
            this.status = 'disconnected';
            this.qrDataUrl = null;
            this.lastError = 'Sesi WhatsApp keluar (logged out). Klik Connect & Generate QR untuk tautkan ulang.';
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
        if (this.connectionGeneration !== generation || type !== 'notify') return;
        for (const msg of messages) {
          await this.handleUpsertMessage(msg);
        }
      });
    } catch (err) {
      if (this.connectionGeneration !== generation) return;
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : 'Gagal inisialisasi Baileys socket';
    }
  }

  private async handleUpsertMessage(msg: WAMessage): Promise<void> {
    const remoteJid = msg.key.remoteJid;
    if (!remoteJid || remoteJid === 'status@broadcast') return;
    if (msg.key.id && this.sentMessageIds.has(msg.key.id)) return;
    if (!msg.message) return;

    const m = msg.message;
    const textBody =
      m.conversation ??
      m.extendedTextMessage?.text ??
      m.imageMessage?.caption ??
      m.videoMessage?.caption ??
      m.buttonsResponseMessage?.selectedButtonId ??
      m.listResponseMessage?.singleSelectReply?.selectedRowId ??
      '';

    if (msg.key.fromMe && !textBody.trim()) return;
    if (!textBody.trim()) return;

    const isGroup = remoteJid.endsWith('@g.us');
    const participantJid = isGroup ? (msg.key.participant ?? remoteJid) : remoteJid;
    const senderPhone = this.extractPhone(participantJid);
    const senderName = msg.pushName || senderPhone;

    let mediaBase64: string | undefined;
    if (m.imageMessage || m.stickerMessage) {
      try {
        const buffer = await downloadMediaMessage(msg, 'buffer', {});
        if (Buffer.isBuffer(buffer)) {
          mediaBase64 = buffer.toString('base64');
        }
      } catch {
        // ignore media download error cleanly
      }
    }

    await this.onMessage({
      senderPhone,
      senderName,
      replyJid: remoteJid,
      messageText: textBody,
      waMessageId: msg.key.id ?? undefined,
      mediaBase64,
      isGroup,
      rawMessage: msg,
    });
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
    const code = await this.sock.requestPairingCode(cleanPhone);
    return code;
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

  async markAsRead(): Promise<void> {
    // Handled cleanly via socket when message key is present
  }
}
