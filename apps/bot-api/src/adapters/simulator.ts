import crypto from 'node:crypto';
import type { SimulatorOutboundMessage } from '@spy/shared';
import type { AdapterSendResult, MediaUploadResult, MessagingAdapter } from './types.js';

export class SimulatorAdapter implements MessagingAdapter {
  readonly channel = 'simulator' as const;
  readonly supportsCloudApi = true;

  readonly outbound: SimulatorOutboundMessage[] = [];
  private readonly mediaCache = new Map<string, { dataUrl: string }>();

  async sendText(to: string, body: string): Promise<AdapterSendResult> {
    this.outbound.push({
      type: 'text',
      to,
      text: body,
      timestamp: new Date().toISOString(),
    });
    return {
      messageId: `sim.${crypto.randomUUID()}`,
      provider: 'simulator',
      dryRun: true,
    };
  }

  async sendImageByUrl(to: string, imageUrl: string, caption?: string): Promise<AdapterSendResult> {
    this.outbound.push({
      type: 'image',
      to,
      caption,
      dataUrl: imageUrl,
      timestamp: new Date().toISOString(),
    });
    return {
      messageId: `sim.${crypto.randomUUID()}`,
      provider: 'simulator',
      dryRun: true,
    };
  }

  async uploadMedia(
    buffer: Buffer,
    mimeType: string,
    _filename: string,
  ): Promise<MediaUploadResult> {
    const id = `sim_media_${crypto.randomUUID()}`;
    const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
    this.mediaCache.set(id, { dataUrl });
    return {
      id,
      mimeType,
      sizeBytes: buffer.byteLength,
      dryRun: true,
    };
  }

  async sendSticker(to: string, mediaIdOrUrl: string, isUrl = false): Promise<AdapterSendResult> {
    const cached = !isUrl ? this.mediaCache.get(mediaIdOrUrl) : undefined;
    this.outbound.push({
      type: 'sticker',
      to,
      mediaId: isUrl ? undefined : mediaIdOrUrl,
      dataUrl: isUrl ? mediaIdOrUrl : cached?.dataUrl,
      timestamp: new Date().toISOString(),
    });
    return {
      messageId: `sim.${crypto.randomUUID()}`,
      provider: 'simulator',
      dryRun: true,
    };
  }

  async sendImageBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    caption?: string,
    filename = 'image.png',
  ): Promise<AdapterSendResult> {
    const uploaded = await this.uploadMedia(buffer, mimeType, filename);
    const cached = this.mediaCache.get(uploaded.id);
    this.outbound.push({
      type: 'image',
      to,
      caption,
      mediaId: uploaded.id,
      dataUrl: cached?.dataUrl,
      timestamp: new Date().toISOString(),
    });
    return {
      messageId: `sim.${crypto.randomUUID()}`,
      provider: 'simulator',
      dryRun: true,
    };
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
    const cached = this.mediaCache.get(uploaded.id);
    this.outbound.push({
      type: 'document',
      to,
      caption,
      filename,
      mediaId: uploaded.id,
      dataUrl: cached?.dataUrl,
      timestamp: new Date().toISOString(),
    });
    return {
      messageId: `sim.${crypto.randomUUID()}`,
      provider: 'simulator',
      dryRun: true,
    };
  }

  async markAsRead(): Promise<void> {
    // no-op for simulator
  }
}
