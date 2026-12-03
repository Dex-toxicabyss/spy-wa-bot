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
const MAX_META_FIELD_LENGTH = 500;
const MAX_THUMBNAIL_BYTES = 100_000;
const MAX_STICKER_THUMB_BYTES = 200_000;
const MAX_STICKER_DIMENSION = 4096;
const MAX_STICKER_BYTES = 5_000_000;
const MAX_ORDER_ITEM_COUNT = 10_000;
const MAX_QUOTED_DEPTH = 2;
const MAX_STANZA_LEN = 128;

const INVISIBLE_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u034F\u061C]/g;
const COMBINING_MARK_RE = /\p{Mn}/gu;
const CONSECUTIVE_COMBINING_RE = /\p{Mn}{6,}/u;
const NEWLINE_RE = /\n/g;

function unwrapProtoMessage(msg?: proto.IMessage | null): proto.IMessage | null | undefined {
  if (!msg) return msg;
  if (msg.ephemeralMessage?.message) return unwrapProtoMessage(msg.ephemeralMessage.message);
  if (msg.viewOnceMessage?.message) return unwrapProtoMessage(msg.viewOnceMessage.message);
  if (msg.viewOnceMessageV2?.message) return unwrapProtoMessage(msg.viewOnceMessageV2.message);
  if (msg.viewOnceMessageV2Extension?.message) {
    return unwrapProtoMessage(msg.viewOnceMessageV2Extension.message);
  }
  if (msg.editedMessage?.message) return unwrapProtoMessage(msg.editedMessage.message);
  return msg;
}

function extractProtoText(msg?: proto.IMessage | null): string {
  const m = unwrapProtoMessage(msg);
  if (!m) return '';
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.documentMessage?.caption ??
    m.liveLocationMessage?.caption ??
    m.buttonsResponseMessage?.selectedButtonId ??
    m.listResponseMessage?.singleSelectReply?.selectedRowId ??
    m.templateButtonReplyMessage?.selectedId ??
    ''
  );
}

function extractProtoContextInfo(m?: proto.IMessage | null): proto.IContextInfo | undefined {
  if (!m) return undefined;
  return (
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.stickerMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.contactsArrayMessage?.contextInfo ??
    m.contactMessage?.contextInfo ??
    m.pollCreationMessage?.contextInfo ??
    m.pollCreationMessageV2?.contextInfo ??
    m.pollCreationMessageV3?.contextInfo ??
    m.buttonsMessage?.contextInfo ??
    m.listMessage?.contextInfo ??
    m.locationMessage?.contextInfo ??
    m.liveLocationMessage?.contextInfo ??
    m.productMessage?.contextInfo ??
    m.orderMessage?.contextInfo ??
    undefined
  );
}

function getPollMessage(msg: proto.IMessage) {
  return (
    msg.pollCreationMessage ?? msg.pollCreationMessageV2 ?? msg.pollCreationMessageV3 ?? null
  );
}

function toSafeNumber(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') return val;
  if (
    typeof val === 'object' &&
    'toNumber' in val &&
    typeof (val as { toNumber?: unknown }).toNumber === 'function'
  ) {
    return (val as { toNumber: () => number }).toNumber();
  }
  const n = Number(val);
  return Number.isNaN(n) ? Number.NaN : n;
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

function checkMetadataStrings(
  fields: Array<string | null | undefined>,
  maxLength: number,
  contextLabel: string,
): string | null {
  for (const value of fields) {
    if (!value) continue;
    if (value.length > maxLength) {
      return `metadata ${contextLabel} terlalu panjang (${value.length} karakter)`;
    }
    const textHit = checkTextVirtex(value);
    if (textHit) {
      return `${contextLabel} berisi Virtex (${textHit})`;
    }
  }
  return null;
}

function checkLocationVirtex(msg: proto.IMessage): string | null {
  const loc = msg.locationMessage ?? msg.liveLocationMessage;
  if (!loc) return null;

  const lat = toSafeNumber(loc.degreesLatitude);
  if (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) {
    return `koordinat lintang lokasi invalid (${lat})`;
  }

  const lng = toSafeNumber(loc.degreesLongitude);
  if (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180)) {
    return `koordinat bujur lokasi invalid (${lng})`;
  }

  if ((loc.jpegThumbnail?.byteLength ?? 0) > MAX_THUMBNAIL_BYTES) {
    return 'thumbnail pesan lokasi oversized (bug lokasi)';
  }

  const fields = msg.locationMessage
    ? [
        msg.locationMessage.name,
        msg.locationMessage.address,
        msg.locationMessage.url,
        msg.locationMessage.comment,
      ]
    : [msg.liveLocationMessage?.caption];

  return checkMetadataStrings(fields, MAX_META_FIELD_LENGTH, 'lokasi');
}

function checkCommerceAndPaymentVirtex(msg: proto.IMessage, depth: number): string | null {
  if (msg.orderMessage) {
    const order = msg.orderMessage;
    const itemCount = toSafeNumber(order.itemCount);
    if (
      itemCount !== null &&
      (!Number.isFinite(itemCount) || itemCount < 0 || itemCount > MAX_ORDER_ITEM_COUNT)
    ) {
      return `jumlah item order invalid (${itemCount})`;
    }
    if ((order.thumbnail?.byteLength ?? 0) > MAX_THUMBNAIL_BYTES) {
      return 'thumbnail order oversized (bug order)';
    }
    const strIssue = checkMetadataStrings(
      [order.orderTitle, order.message, order.token, order.orderId],
      MAX_META_FIELD_LENGTH,
      'order',
    );
    if (strIssue) return strIssue;
  }

  if (msg.productMessage) {
    const prod = msg.productMessage;
    const strIssue = checkMetadataStrings(
      [
        prod.body,
        prod.footer,
        prod.product?.title,
        prod.product?.description,
        prod.product?.url,
        prod.catalog?.title,
        prod.catalog?.description,
      ],
      1500,
      'katalog/produk',
    );
    if (strIssue) return strIssue;
  }

  if (msg.requestPaymentMessage?.noteMessage) {
    const noteUnwrapped = unwrapProtoMessage(msg.requestPaymentMessage.noteMessage);
    const noteText = extractProtoText(noteUnwrapped);
    const noteCtx = extractProtoContextInfo(noteUnwrapped);
    const nested = detectVirtexPayload(noteUnwrapped, noteText, noteCtx, null, depth + 1);
    if (nested.detected) {
      return `bug requestPayment (${nested.reason})`;
    }
  }

  return null;
}

function parseWebpDimensions(buf: Buffer): { valid: boolean; width?: number; height?: number } {
  if (buf.length < 16) return { valid: false };
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF') return { valid: false };
  if (buf.subarray(8, 12).toString('ascii') !== 'WEBP') return { valid: false };

  const fourcc = buf.subarray(12, 16).toString('ascii');
  if (fourcc === 'VP8X') {
    if (buf.length < 30 || buf.readUInt32LE(16) < 10) return { valid: false };
    const width = buf.readUIntLE(24, 3) + 1;
    const height = buf.readUIntLE(27, 3) + 1;
    return { valid: true, width, height };
  }

  if (fourcc === 'VP8L') {
    if (buf.length < 25 || buf[20] !== 0x2f) return { valid: false };
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { valid: true, width, height };
  }

  if (fourcc === 'VP8 ') {
    if (buf.length < 30 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
      return { valid: false };
    }
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { valid: true, width, height };
  }

  return { valid: true };
}

function checkStickerVirtex(
  msg: proto.IMessage,
  mediaBuffer?: Buffer | null,
): string | null {
  const sticker = msg.stickerMessage;
  if (!sticker) return null;

  const width = toSafeNumber(sticker.width);
  const height = toSafeNumber(sticker.height);
  if (
    (width !== null && (!Number.isFinite(width) || width < 0 || width > MAX_STICKER_DIMENSION)) ||
    (height !== null && (!Number.isFinite(height) || height < 0 || height > MAX_STICKER_DIMENSION))
  ) {
    return 'dimensi metadata stiker invalid (bug stiker)';
  }

  const fileLength = toSafeNumber(sticker.fileLength);
  if (fileLength !== null && (!Number.isFinite(fileLength) || fileLength > 10_000_000)) {
    return 'ukuran file stiker berlebihan (bug stiker)';
  }

  const firstFrameLen = toSafeNumber(sticker.firstFrameLength);
  if (firstFrameLen !== null && (!Number.isFinite(firstFrameLen) || firstFrameLen > 2_000_000)) {
    return 'frame pertama stiker oversized (bug stiker)';
  }

  if ((sticker.pngThumbnail?.byteLength ?? 0) > MAX_STICKER_THUMB_BYTES) {
    return 'thumbnail PNG stiker oversized';
  }

  const labelIssue = checkMetadataStrings(
    [sticker.accessibilityLabel],
    MAX_META_FIELD_LENGTH,
    'stiker',
  );
  if (labelIssue) return labelIssue;

  const isWebpSticker =
    !sticker.isLottie && (!sticker.mimetype || sticker.mimetype.toLowerCase().includes('webp'));

  if (mediaBuffer && isWebpSticker) {
    if (mediaBuffer.byteLength > MAX_STICKER_BYTES) {
      return `ukuran biner stiker WebP melebihi 5MB (${mediaBuffer.byteLength} byte)`;
    }
    const parsed = parseWebpDimensions(mediaBuffer);
    if (!parsed.valid) {
      return 'header stiker WebP rusak / corrupt (bug stiker)';
    }
    if (
      parsed.width !== undefined &&
      parsed.height !== undefined &&
      (parsed.width === 0 ||
        parsed.height === 0 ||
        parsed.width > MAX_STICKER_DIMENSION ||
        parsed.height > MAX_STICKER_DIMENSION)
    ) {
      return `dimensi kanvas WebP stiker ekstrem (${parsed.width}x${parsed.height})`;
    }
  }

  return null;
}

function checkStructuralVirtex(
  msg: proto.IMessage | null | undefined,
  mediaBuffer: Buffer | null | undefined,
  depth: number,
): string | null {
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

  const locIssue = checkLocationVirtex(msg);
  if (locIssue) return locIssue;

  const commerceIssue = checkCommerceAndPaymentVirtex(msg, depth);
  if (commerceIssue) return commerceIssue;

  const stickerIssue = checkStickerVirtex(msg, mediaBuffer);
  if (stickerIssue) return stickerIssue;

  const payloadCandidates: Array<[string, unknown]> = [
    ['listMessage', msg.listMessage],
    ['buttonsMessage', msg.buttonsMessage],
    ['interactiveMessage', msg.interactiveMessage],
    ['templateMessage', msg.templateMessage],
    ['productMessage', msg.productMessage],
    ['orderMessage', msg.orderMessage],
    ['paymentInviteMessage', msg.paymentInviteMessage],
    ['requestPaymentMessage', msg.requestPaymentMessage],
  ];
  for (const [label, payload] of payloadCandidates) {
    const bytes = getPayloadJsonBytes(payload);
    if (bytes > MAX_INTERACTIVE_BYTES) {
      return `payload ${label} oversized (${bytes} byte)`;
    }
  }

  return null;
}

function checkQuotedVirtex(
  ctxInfo: proto.IContextInfo | null | undefined,
  depth: number,
): string | null {
  if (!ctxInfo) return null;

  if (
    (ctxInfo.stanzaId?.length ?? 0) > MAX_STANZA_LEN ||
    (ctxInfo.participant?.length ?? 0) > MAX_STANZA_LEN
  ) {
    return 'stanzaId atau participant fake reply terlalu panjang (bug quoted)';
  }

  if (ctxInfo.externalAdReply) {
    const ad = ctxInfo.externalAdReply;
    if ((ad.thumbnail?.byteLength ?? 0) > MAX_THUMBNAIL_BYTES) {
      return 'thumbnail externalAdReply oversized (bug reply)';
    }
    const adIssue = checkMetadataStrings(
      [ad.title, ad.body, ad.sourceUrl, ad.thumbnailUrl],
      MAX_META_FIELD_LENGTH,
      'externalAdReply',
    );
    if (adIssue) return adIssue;
  }

  if (ctxInfo.quotedMessage) {
    if (depth >= MAX_QUOTED_DEPTH) {
      return 'rantai quotedMessage bersarang berlebihan (bug fake reply)';
    }
    const qUnwrapped = unwrapProtoMessage(ctxInfo.quotedMessage);
    const qText = extractProtoText(qUnwrapped);
    const qCtx = extractProtoContextInfo(qUnwrapped);
    const nested = detectVirtexPayload(qUnwrapped, qText, qCtx, null, depth + 1);
    if (nested.detected) {
      return `bug quoted / fake reply (${nested.reason})`;
    }
  }

  return null;
}

export function detectVirtexPayload(
  msg: proto.IMessage | null | undefined,
  textBody: string,
  ctxInfo?: proto.IContextInfo | null,
  mediaBuffer?: Buffer | null,
  depth = 0,
): VirtexDetectionResult {
  const effectiveCtx = ctxInfo ?? extractProtoContextInfo(msg);

  const mentionCount = effectiveCtx?.mentionedJid?.length ?? 0;
  if (mentionCount >= MAX_MENTIONS) {
    return { detected: true, reason: `bom mention massal (${mentionCount} tag)` };
  }

  const textReason = checkTextVirtex(textBody);
  if (textReason) {
    return { detected: true, reason: textReason };
  }

  const structuralReason = checkStructuralVirtex(msg, mediaBuffer, depth);
  if (structuralReason) {
    return { detected: true, reason: structuralReason };
  }

  const quotedReason = checkQuotedVirtex(effectiveCtx, depth);
  if (quotedReason) {
    return { detected: true, reason: quotedReason };
  }

  return { detected: false };
}
