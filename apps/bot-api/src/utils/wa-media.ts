import {
  type WAMessage,
  type WASocket,
  downloadContentFromMessage,
  downloadMediaMessage,
  type proto,
} from 'baileys';

const FUTURE_PROOF_WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'editedMessage',
  'deviceSentMessage',
  'documentWithCaptionMessage',
  'associatedChildMessage',
  'groupMentionedMessage',
  'botInvokeMessage',
  'lottieStickerMessage',
  'limitSharingMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'botForwardedMessage',
  'questionMessage',
  'questionReplyMessage',
] as const;

export function unwrapSingleWaWrapper(
  msg?: proto.IMessage | null,
  options?: { skipEdited?: boolean },
): proto.IMessage | null | undefined {
  if (!msg) return null;
  for (const key of FUTURE_PROOF_WRAPPER_KEYS) {
    if (options?.skipEdited && key === 'editedMessage') continue;
    const inner = msg[key]?.message;
    if (inner) return inner;
  }
  return null;
}

export function unwrapWaMessageContent(
  msg?: proto.IMessage | null,
  depth = 0,
): proto.IMessage | null | undefined {
  if (!msg || depth >= 8) return msg;
  const inner = unwrapSingleWaWrapper(msg);
  if (inner) {
    return unwrapWaMessageContent(inner, depth + 1);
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
    msg.audioMessage?.viewOnce ||
    msg.ptvMessage?.viewOnce
  ) {
    return true;
  }
  const inner = unwrapSingleWaWrapper(msg);
  return inner ? hasViewOnceWrapper(inner, depth + 1) : false;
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
  if (content.ptvMessage) return { kind: 'video', node: content.ptvMessage };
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
