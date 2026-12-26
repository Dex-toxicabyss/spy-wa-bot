import type { proto } from 'baileys';
import { unwrapWaMessageContent } from './wa-media.js';

export function stickerReplyKey(message?: proto.IMessage | null): string | null {
  const hash = unwrapWaMessageContent(message)?.stickerMessage?.fileSha256;
  return hash?.length ? Buffer.from(hash).toString('hex') : null;
}
