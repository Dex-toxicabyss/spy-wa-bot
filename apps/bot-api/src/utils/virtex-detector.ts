import type { proto } from '@whiskeysockets/baileys';

export interface VirtexDetectionResult {
  detected: boolean;
  reason?: string;
}

const MAX_TEXT_CHARS = 3500;
const MAX_TEXT_BYTES = 12000;
const MAX_INVISIBLE_CHARS = 45;
const MAX_COMBINING_MARKS = 80;
const MAX_CONSECUTIVE_COMBINING = 6;
const MAX_NEWLINES = 120;
const MAX_MENTIONS = 50;
const MAX_VCARD_CONTACTS = 12;
const MAX_VCARD_LENGTH = 4000;
const MAX_DOC_NAME_LENGTH = 260;
const MAX_POLL_OPTIONS = 15;
const MAX_POLL_NAME_LENGTH = 500;
const MAX_INTERACTIVE_BYTES = 25000;

const INVISIBLE_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u034F\u061C]/g;
const COMBINING_MARK_RE = /\p{Mn}/gu;
const CONSECUTIVE_COMBINING_RE = /\p{Mn}{6,}/u;
const NEWLINE_RE = /\n/g;

function getPollMessage(msg: proto.IMessage) {
  return (
    msg.pollCreationMessage ?? msg.pollCreationMessageV2 ?? msg.pollCreationMessageV3 ?? null
  );
}

function getPayloadJsonBytes(payload: unknown): number {
  if (!payload || typeof payload !== 'object') return 0;
  try {
    return Buffer.byteLength(JSON.stringify(payload), 'utf8');
  } catch {
    return 0;
  }
}

function checkTextVirtex(textBody: string): string | null {
  if (!textBody) return null;

  if (textBody.length > MAX_TEXT_CHARS) {
    return `teks terlalu panjang (${textBody.length} karakter)`;
  }

  const byteLen = Buffer.byteLength(textBody, 'utf8');
  if (byteLen > MAX_TEXT_BYTES) {
    return `ukuran payload teks melebihi batas (${byteLen} byte)`;
  }

  const invisibleCount = textBody.match(INVISIBLE_BIDI_RE)?.length ?? 0;
  if (invisibleCount >= MAX_INVISIBLE_CHARS) {
    return `flood karakter tak terlihat / BiDi (${invisibleCount} karakter)`;
  }

  if (CONSECUTIVE_COMBINING_RE.test(textBody)) {
    return `karakter Zalgo / combining beruntun (>=${MAX_CONSECUTIVE_COMBINING})`;
  }

  const combiningCount = textBody.match(COMBINING_MARK_RE)?.length ?? 0;
  if (combiningCount >= MAX_COMBINING_MARKS) {
    return `spam karakter Zalgo / diakritik (${combiningCount} markah)`;
  }

  const newlineCount = textBody.match(NEWLINE_RE)?.length ?? 0;
  if (newlineCount >= MAX_NEWLINES) {
    return `flood baris kosong (${newlineCount} baris)`;
  }

  return null;
}

function checkStructuralVirtex(msg: proto.IMessage | null | undefined): string | null {
  if (!msg) return null;

  const contactsArray = msg.contactsArrayMessage?.contacts ?? [];
  if (contactsArray.length >= MAX_VCARD_CONTACTS) {
    return `bom kontak massal (${contactsArray.length} vCard)`;
  }
  if (contactsArray.some((c) => (c.vcard?.length ?? 0) > MAX_VCARD_LENGTH)) {
    return 'bom vCard oversized di dalam array kontak';
  }
  if ((msg.contactMessage?.vcard?.length ?? 0) > MAX_VCARD_LENGTH) {
    return `bom vCard terlalu besar (${msg.contactMessage?.vcard?.length} karakter)`;
  }

  const doc = msg.documentMessage;
  if (
    (doc?.fileName?.length ?? 0) > MAX_DOC_NAME_LENGTH ||
    (doc?.title?.length ?? 0) > MAX_DOC_NAME_LENGTH
  ) {
    return 'nama atau judul dokumen terlalu panjang (potensi bug crash)';
  }

  const poll = getPollMessage(msg);
  if (poll) {
    if ((poll.options?.length ?? 0) > MAX_POLL_OPTIONS) {
      return `opsi polling berlebihan (${poll.options?.length} opsi)`;
    }
    if ((poll.name?.length ?? 0) > MAX_POLL_NAME_LENGTH) {
      return `judul polling terlalu panjang (${poll.name?.length} karakter)`;
    }
  }

  const interactiveCandidates: Array<[string, unknown]> = [
    ['listMessage', msg.listMessage],
    ['buttonsMessage', msg.buttonsMessage],
    ['interactiveMessage', msg.interactiveMessage],
  ];
  for (const [label, payload] of interactiveCandidates) {
    const bytes = getPayloadJsonBytes(payload);
    if (bytes > MAX_INTERACTIVE_BYTES) {
      return `payload ${label} oversized (${bytes} byte)`;
    }
  }

  return null;
}

export function detectVirtexPayload(
  msg: proto.IMessage | null | undefined,
  textBody: string,
  ctxInfo?: { mentionedJid?: string[] | null } | null,
): VirtexDetectionResult {
  const mentionCount = ctxInfo?.mentionedJid?.length ?? 0;
  if (mentionCount >= MAX_MENTIONS) {
    return { detected: true, reason: `bom mention massal (${mentionCount} tag)` };
  }

  const textReason = checkTextVirtex(textBody);
  if (textReason) {
    return { detected: true, reason: textReason };
  }

  const structuralReason = checkStructuralVirtex(msg);
  if (structuralReason) {
    return { detected: true, reason: structuralReason };
  }

  return { detected: false };
}
