import crypto from 'node:crypto';
import type { AdapterSendResult, MediaUploadResult, MessagingAdapter } from './types.js';

export interface WhatsAppCloudAdapterOptions {
  graphVersion: string;
  phoneNumberId: string;
  accessToken: string;
  appSecret?: string;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
}

const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

export class WhatsAppCloudAdapter implements MessagingAdapter {
  readonly channel = 'whatsapp-cloud' as const;
  readonly supportsCloudApi = true;

  private readonly graphVersion: string;
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly appSecret: string;
  private readonly dryRun: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly mediaUrlStore = new Map<string, { buffer: Buffer; mimeType: string }>();

  constructor(options: WhatsAppCloudAdapterOptions) {
    this.graphVersion = options.graphVersion || 'v21.0';
    this.phoneNumberId = options.phoneNumberId;
    this.accessToken = options.accessToken;
    this.appSecret = options.appSecret ?? '';
    this.dryRun = options.dryRun || !options.accessToken;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private get baseUrl(): string {
    return `https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}`;
  }

  private get graphRoot(): string {
    return `https://graph.facebook.com/${this.graphVersion}`;
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!this.appSecret) {
      return true;
    }
    if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
      return false;
    }
    const providedHex = signatureHeader.slice('sha256='.length).trim();
    const expectedHex = crypto
      .createHmac('sha256', this.appSecret)
      .update(rawBody)
      .digest('hex');

    const providedBuf = Buffer.from(providedHex, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  }

  async sendText(to: string, body: string, replyToMessageId?: string): Promise<AdapterSendResult> {
    const payload: Record<string, unknown> = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: false,
        body,
      },
    };
    if (replyToMessageId) {
      payload.context = { message_id: replyToMessageId };
    }
    return this.postMessage(payload);
  }

  async sendImageByUrl(to: string, imageUrl: string, caption?: string): Promise<AdapterSendResult> {
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'image',
      image: {
        link: imageUrl,
        ...(caption ? { caption } : {}),
      },
    };
    return this.postMessage(payload);
  }

  async uploadMedia(
    buffer: Buffer,
    mimeType: string,
    filename: string,
  ): Promise<MediaUploadResult> {
    if (buffer.byteLength > MAX_MEDIA_BYTES) {
      throw new Error(`Ukuran media melebihi batas 16MB (${buffer.byteLength} bytes).`);
    }

    if (this.dryRun) {
      const id = `dry_media_${crypto.randomUUID()}`;
      this.mediaUrlStore.set(id, { buffer, mimeType });
      return {
        id,
        mimeType,
        sizeBytes: buffer.byteLength,
        dryRun: true,
      };
    }

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    const bytes = Uint8Array.from(buffer);
    form.append('file', new Blob([bytes], { type: mimeType }), filename);

    const response = await this.fetchImpl(`${this.baseUrl}/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
      },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Meta Graph API media upload failed (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as { id?: string };
    if (!data.id) {
      throw new Error('Meta Graph API media upload response missing media id');
    }

    return {
      id: data.id,
      mimeType,
      sizeBytes: buffer.byteLength,
      dryRun: false,
    };
  }

  async downloadMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const cached = this.mediaUrlStore.get(mediaId);
    if (cached) return cached;
    if (this.dryRun) return null;

    const metaRes = await this.fetchImpl(`${this.graphRoot}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!metaRes.ok) return null;

    const meta = (await metaRes.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!meta.url) return null;
    if (meta.file_size && meta.file_size > MAX_MEDIA_BYTES) {
      throw new Error('Berkas media melebihi batas maksimal 16MB.');
    }

    const binRes = await this.fetchImpl(meta.url, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!binRes.ok) return null;

    const arrayBuf = await binRes.arrayBuffer();
    if (arrayBuf.byteLength > MAX_MEDIA_BYTES) {
      throw new Error('Berkas media melebihi batas maksimal 16MB.');
    }

    return {
      buffer: Buffer.from(arrayBuf),
      mimeType: meta.mime_type ?? 'application/octet-stream',
    };
  }

  async sendSticker(to: string, mediaIdOrUrl: string, isUrl = false): Promise<AdapterSendResult> {
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'sticker',
      sticker: isUrl ? { link: mediaIdOrUrl } : { id: mediaIdOrUrl },
    };
    return this.postMessage(payload);
  }

  async sendImageBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    caption?: string,
    filename = 'image.png',
  ): Promise<AdapterSendResult> {
    const uploaded = await this.uploadMedia(buffer, mimeType, filename);
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'image',
      image: {
        id: uploaded.id,
        ...(caption ? { caption } : {}),
      },
    };
    return this.postMessage(payload);
  }

  async sendStickerBuffer(
    to: string,
    webpBuffer: Buffer,
    filename = 'sticker.webp',
  ): Promise<AdapterSendResult> {
    const uploaded = await this.uploadMedia(webpBuffer, 'image/webp', filename);
    return this.sendSticker(to, uploaded.id, false);
  }

  async sendDocumentBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    filename: string,
    caption?: string,
  ): Promise<AdapterSendResult> {
    const uploaded = await this.uploadMedia(buffer, mimeType, filename);
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'document',
      document: {
        id: uploaded.id,
        filename,
        ...(caption ? { caption } : {}),
      },
    };
    return this.postMessage(payload);
  }

  async markAsRead(messageId: string): Promise<void> {
    if (this.dryRun) {
      return;
    }
    const response = await this.fetchImpl(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Meta Graph API markAsRead failed (${response.status}): ${detail}`);
    }
  }

  private async postMessage(payload: Record<string, unknown>): Promise<AdapterSendResult> {
    if (this.dryRun) {
      return {
        messageId: `wamid.dry.${crypto.randomUUID()}`,
        provider: 'whatsapp-cloud',
        dryRun: true,
        payload,
      };
    }

    const response = await this.fetchImpl(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Meta Graph API send failed (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as {
      messages?: Array<{ id?: string }>;
    };

    return {
      messageId: data.messages?.[0]?.id ?? `wamid.${crypto.randomUUID()}`,
      provider: 'whatsapp-cloud',
      dryRun: false,
      payload,
    };
  }
}
