import type { proto } from 'baileys';
import { createHash } from 'node:crypto';
import { unwrapWaMessageContent } from './wa-media.js';

export function stickerReplyKey(message?: proto.IMessage | null, media?: Buffer): string | null {
  const hash = unwrapWaMessageContent(message)?.stickerMessage?.fileSha256;
  if (hash?.length) return Buffer.from(hash).toString('hex');
  return media?.length ? createHash('sha256').update(media).digest('hex') : null;
}
