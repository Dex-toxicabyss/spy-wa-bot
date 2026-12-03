import {
  type WAMessage,
  type WASocket,
  downloadContentFromMessage,
  downloadMediaMessage,
  type proto,
} from '@whiskeysockets/baileys';

export function unwrapWaMessageContent(
  msg?: proto.IMessage | null,
  depth = 0,
): proto.IMessage | null | undefined {
  if (!msg || depth >= 8) return msg;
  if (msg.ephemeralMessage?.message) {
    return unwrapWaMessageContent(msg.ephemeralMessage.message, depth + 1);
  }
  if (msg.viewOnceMessage?.message) {
    return unwrapWaMessageContent(msg.viewOnceMessage.message, depth + 1);
  }
  if (msg.viewOnceMessageV2?.message) {
    return unwrapWaMessageContent(msg.viewOnceMessageV2.message, depth + 1);
  }
  if (msg.viewOnceMessageV2Extension?.message) {
    return unwrapWaMessageContent(msg.viewOnceMessageV2Extension.message, depth + 1);
  }
  if (msg.editedMessage?.message) {
    return unwrapWaMessageContent(msg.editedMessage.message, depth + 1);
  }
  if (msg.deviceSentMessage?.message) {
    return unwrapWaMessageContent(msg.deviceSentMessage.message, depth + 1);
  }
  if (msg.documentWithCaptionMessage?.message) {
    return unwrapWaMessageContent(msg.documentWithCaptionMessage.message, depth + 1);
  }
  return msg;
}

export function hasViewOnceWrapper(msg?: proto.IMessage | null, depth = 0): boolean {
  if (!msg || depth >= 8) return false;
  if (
    msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message ||
    msg.viewOnceMessageV2Extension?.message
  ) {
    return true;
  }
  if (
    msg.imageMessage?.viewOnce ||
    msg.videoMessage?.viewOnce ||
    msg.audioMessage?.viewOnce
  ) {
    return true;
  }
  if (msg.ephemeralMessage?.message) {
    return hasViewOnceWrapper(msg.ephemeralMessage.message, depth + 1);
  }
  if (msg.deviceSentMessage?.message) {
    return hasViewOnceWrapper(msg.deviceSentMessage.message, depth + 1);
  }
  if (msg.editedMessage?.message) {
    return hasViewOnceWrapper(msg.editedMessage.message, depth + 1);
  }
  if (msg.documentWithCaptionMessage?.message) {
    return hasViewOnceWrapper(msg.documentWithCaptionMessage.message, depth + 1);
  }
  return false;
}

type MediaSlot =
  | { kind: 'image'; node: proto.Message.IImageMessage }
  | { kind: 'video'; node: proto.Message.IVideoMessage }
  | { kind: 'sticker'; node: proto.Message.IStickerMessage }
  | { kind: 'audio'; node: proto.Message.IAudioMessage }
  | { kind: 'document'; node: proto.Message.IDocumentMessage };

function extractMediaSlot(content?: proto.IMessage | null): MediaSlot | null {
  if (!content) return null;
  if (content.imageMessage) return { kind: 'image', node: content.imageMessage };
  if (content.videoMessage) return { kind: 'video', node: content.videoMessage };
  if (content.stickerMessage) return { kind: 'sticker', node: content.stickerMessage };
  if (content.audioMessage) return { kind: 'audio', node: content.audioMessage };
  if (content.documentMessage) return { kind: 'document', node: content.documentMessage };
  return null;
}

export async function downloadWaMediaBuffer(
  msg: WAMessage,
  opts?: { sock?: WASocket | null; logger?: unknown },
): Promise<Buffer | undefined> {
  const ctx =
    opts?.sock && typeof opts.sock.updateMediaMessage === 'function'
      ? ({
          reuploadRequest: opts.sock.updateMediaMessage,
          logger: opts.logger as NonNullable<Parameters<typeof downloadMediaMessage>[3]>['logger'],
        } as NonNullable<Parameters<typeof downloadMediaMessage>[3]>)
      : undefined;

  try {
    const buf = await downloadMediaMessage(msg, 'buffer', {}, ctx);
    if (Buffer.isBuffer(buf) && buf.byteLength > 0) return buf;
  } catch {
    // Fallback below handles deep wrappers or directPath-only viewOnce payloads
  }

  const unwrapped = unwrapWaMessageContent(msg.message);
  if (!unwrapped) return undefined;

  if (unwrapped !== msg.message) {
    try {
      const normalizedMsg = { ...msg, message: unwrapped } as WAMessage;
      const buf = await downloadMediaMessage(normalizedMsg, 'buffer', {}, ctx);
      if (Buffer.isBuffer(buf) && buf.byteLength > 0) return buf;
    } catch {
      // Try direct downloadContentFromMessage below
    }
  }

  const slot = extractMediaSlot(unwrapped);
  if (!slot) return undefined;
  const { mediaKey, directPath, url } = slot.node;
  if (!mediaKey || (!directPath && !url)) return undefined;

  try {
    const stream = await downloadContentFromMessage(
      {
        mediaKey,
        directPath: directPath ?? undefined,
        url: url ?? undefined,
      },
      slot.kind,
    );
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const result = Buffer.concat(chunks);
    return result.byteLength > 0 ? result : undefined;
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[SPY:WaMedia] Download fallback failed (${slot.kind}):`, err);
    }
    return undefined;
  }
}
