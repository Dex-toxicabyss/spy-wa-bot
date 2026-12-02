import type { AdapterSendResult, MediaUploadResult, MessagingAdapter } from './types.js';

export class BaileysAdapterPlaceholder implements MessagingAdapter {
  readonly channel = 'baileys' as const;
  readonly supportsCloudApi = false;

  getStatus() {
    return {
      connected: false,
      adapter: 'baileys',
      note: 'Baileys WebSocket adapter is decoupled and ready for future multi-device plug-in.',
      unlockedCategories: ['GROUP', 'STATUS_SELF_BOT'],
    };
  }

  async sendText(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async sendImageByUrl(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async uploadMedia(): Promise<MediaUploadResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async sendSticker(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async sendImageBuffer(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async sendStickerBuffer(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async sendDocumentBuffer(): Promise<AdapterSendResult> {
    throw new Error('Baileys adapter is not attached in Cloud API runtime.');
  }
  async markAsRead(): Promise<void> {}
}
