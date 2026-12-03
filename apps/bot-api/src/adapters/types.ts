export type AdapterChannelName = 'whatsapp-cloud' | 'baileys' | 'simulator';

export interface AdapterSendResult {
  messageId: string;
  provider: AdapterChannelName;
  dryRun: boolean;
  payload?: unknown;
}

export interface MediaUploadResult {
  id: string;
  mimeType: string;
  sizeBytes: number;
  dryRun: boolean;
}

export interface MessagingAdapter {
  readonly channel: AdapterChannelName;
  readonly supportsCloudApi: boolean;

  sendText(to: string, body: string, replyToMessageId?: string): Promise<AdapterSendResult>;
  sendImageByUrl(to: string, imageUrl: string, caption?: string): Promise<AdapterSendResult>;
  uploadMedia(buffer: Buffer, mimeType: string, filename: string): Promise<MediaUploadResult>;
  sendSticker(to: string, mediaIdOrUrl: string, isUrl?: boolean): Promise<AdapterSendResult>;
  sendImageBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    caption?: string,
    filename?: string,
  ): Promise<AdapterSendResult>;
  sendStickerBuffer(to: string, webpBuffer: Buffer, filename?: string): Promise<AdapterSendResult>;
  sendDocumentBuffer(
    to: string,
    buffer: Buffer,
    mimeType: string,
    filename: string,
    caption?: string,
  ): Promise<AdapterSendResult>;
  downloadMedia?(mediaId: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
  markAsRead(messageId: string, remoteJid?: string, participant?: string): Promise<void>;
}

export class AdapterCapabilityError extends Error {
  readonly requiredAdapter: 'baileys';
  readonly commandName: string;

  constructor(commandName: string, reason: string) {
    super(reason);
    this.name = 'AdapterCapabilityError';
    this.requiredAdapter = 'baileys';
    this.commandName = commandName;
  }
}
