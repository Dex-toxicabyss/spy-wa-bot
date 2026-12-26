import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import bwipjs from 'bwip-js';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);

export const MAX_MEDIA_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_DOCUMENT_FILE_BYTES = 100 * 1024 * 1024;

function escapeXml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines = 6): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['SPY WA BOT'];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.slice(0, maxCharsPerLine);
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export type StickerVariant =
  | 'sticker'
  | 'swm'
  | 'scircle'
  | 'smeme'
  | 'brat'
  | 'brat2'
  | 'qc'
  | 'qcwa'
  | 'ttp'
  | 'attp'
  | 'emojimix'
  | 'trigger';

export async function renderTextStickerWebp(
  text: string,
  variant: StickerVariant,
  senderName = 'User',
  mediaBase64?: string,
  watermark?: { pack: string; author: string },
): Promise<Buffer> {
  if (mediaBase64) {
    const cleanB64 = mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    const raw = Buffer.from(cleanB64, 'base64');
    if (raw.byteLength > MAX_MEDIA_FILE_BYTES) {
      throw new Error('Media melebihi batas ukuran 16MB.');
    }
    if (variant === 'scircle') {
      const mask = Buffer.from(
        `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><circle cx="256" cy="256" r="248" fill="white"/></svg>`,
      );
      return sharp(raw)
        .resize(512, 512, { fit: 'cover' })
        .composite([{ input: mask, blend: 'dest-in' }])
        .webp({ quality: 88 })
        .toBuffer();
    }
    return sharp(raw)
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 88 })
      .toBuffer();
  }

  const lines = wrapLines(text || 'SPY WA BOT', variant === 'brat' || variant === 'brat2' ? 10 : 16, 6);
  const safeSender = escapeXml(senderName.slice(0, 24));
  const packLabel = escapeXml((watermark?.pack || 'SPY WA STICKER').slice(0, 28));

  let svg = '';
  if (variant === 'brat' || variant === 'brat2') {
    const bg = variant === 'brat' ? '#8ACE00' : '#FFFFFF';
    const fg = '#0A0A0A';
    const longest = Math.max(...lines.map((l) => l.length), 1);
    const fontSize = longest <= 6 ? 68 : longest <= 9 ? 54 : 44;
    const startY = 256 - ((lines.length - 1) * fontSize * 1.15) / 2;
    const tspans = lines
      .map(
        (line, i) =>
          `<text x="40" y="${Math.round(startY + i * fontSize * 1.18)}" font-family="sans-serif" font-weight="800" font-size="${fontSize}" fill="${fg}">${escapeXml(line.toLowerCase())}</text>`,
      )
      .join('');
    svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
      <rect width="512" height="512" rx="44" fill="${bg}"/>
      ${tspans}
    </svg>`;
  } else if (variant === 'qc' || variant === 'qcwa') {
    const isDark = variant === 'qcwa';
    const bubbleBg = isDark ? '#0B141A' : '#FFFFFF';
    const bubbleStroke = isDark ? '#1F2C34' : '#E5E7EB';
    const bodyColor = isDark ? '#E9EDEF' : '#1F2937';
    const nameColor = isDark ? '#34D399' : '#0F766E';
    const tspans = lines
      .map(
        (line, i) =>
          `<text x="116" y="${238 + i * 38}" font-family="sans-serif" font-size="28" fill="${bodyColor}">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
      <rect width="512" height="512" fill="transparent"/>
      <circle cx="56" cy="214" r="34" fill="#0D9488"/>
      <text x="56" y="226" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="28" fill="#FFFFFF">${escapeXml(senderName.slice(0, 1).toUpperCase() || 'S')}</text>
      <rect x="98" y="146" width="388" height="${Math.max(150, 96 + lines.length * 40)}" rx="26" fill="${bubbleBg}" stroke="${bubbleStroke}" stroke-width="3"/>
      <text x="116" y="190" font-family="sans-serif" font-weight="700" font-size="24" fill="${nameColor}">${safeSender}</text>
      ${tspans}
    </svg>`;
  } else if (variant === 'scircle') {
    const fontSize = lines.length <= 2 ? 52 : 38;
    const startY = 256 - ((lines.length - 1) * fontSize * 1.15) / 2;
    const tspans = lines
      .map(
        (line, i) =>
          `<text x="256" y="${Math.round(startY + i * fontSize * 1.2)}" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="${fontSize}" fill="#FFFFFF">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
      <circle cx="256" cy="256" r="240" fill="#065F46" stroke="#10B981" stroke-width="10"/>
      ${tspans}
    </svg>`;
  } else {
    const bgColor =
      variant === 'attp'
        ? '#064E3B'
        : variant === 'trigger'
          ? '#991B1B'
          : variant === 'smeme'
            ? '#1E293B'
            : '#0F766E';
    const accent = variant === 'attp' ? '#34D399' : '#FFFFFF';
    const fontSize = lines.length <= 2 ? 58 : 42;
    const startY = 256 - ((lines.length - 1) * fontSize * 1.15) / 2;
    const tspans = lines
      .map(
        (line, i) =>
          `<text x="256" y="${Math.round(startY + i * fontSize * 1.2)}" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="${fontSize}" fill="${accent}" stroke="#022C22" stroke-width="4" paint-order="stroke">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
      <rect x="16" y="16" width="480" height="480" rx="64" fill="${bgColor}" stroke="#10B981" stroke-width="8"/>
      ${tspans}
      <text x="256" y="464" text-anchor="middle" font-family="monospace" font-size="18" fill="#A7F3D0">${packLabel}</text>
    </svg>`;
  }

  return sharp(Buffer.from(svg)).resize(512, 512).webp({ quality: 90 }).toBuffer();
}

export async function renderQrCodePng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: 'png',
    width: 512,
    margin: 2,
    color: {
      dark: '#064E3B',
      light: '#FFFFFF',
    },
  });
}

export async function renderBarcodePng(text: string): Promise<Buffer> {
  const clean = text.trim() || 'SPY-2026';
  return bwipjs.toBuffer({
    bcid: 'code128',
    text: clean.slice(0, 64),
    scale: 3,
    height: 14,
    includetext: true,
    textxalign: 'center',
    backgroundcolor: 'FFFFFF',
    barcolor: '064E3B',
  });
}

export async function renderPdfBuffer(title: string, body: string, author: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(20).fillColor('#065F46').text(title.trim() || 'Dokumen SPY WA Bot');
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#64748B').text(`Dibuat oleh: ${author} • ${new Date().toISOString()}`);
    doc.moveDown(1);
    doc.fontSize(12).fillColor('#0F172A').text(body.trim() || 'Tidak ada konten tambahan.', {
      lineGap: 5,
    });
    doc.end();
  });
}

export async function renderMakerImagePng(
  kind: string,
  text: string,
  author: string,
  mediaBase64?: string,
): Promise<Buffer> {
  const cleanText = text.trim() || 'SPY WhatsApp Cloud API v21.0';
  const lines = wrapLines(cleanText, 38, 7);
  const safeAuthor = escapeXml(author.slice(0, 32));
  const handle = escapeXml(author.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'spyuser');

  let basePipeline: sharp.Sharp | null = null;
  if (mediaBase64) {
    const cleanB64 = mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    if (cleanB64.length > 24) {
      basePipeline = sharp(Buffer.from(cleanB64, 'base64')).resize(900, 560, { fit: 'cover' });
    }
  }

  let svg = '';
  if (kind === 'carbon') {
    const codeLines = lines
      .map(
        (line, i) =>
          `<text x="72" y="${178 + i * 36}" font-family="monospace" font-size="24" fill="#A7F3D0">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="900" height="520" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="520" fill="#10B981"/>
      <rect x="44" y="44" width="812" height="432" rx="18" fill="#0F172A"/>
      <circle cx="80" cy="82" r="9" fill="#EF4444"/>
      <circle cx="108" cy="82" r="9" fill="#F59E0B"/>
      <circle cx="136" cy="82" r="9" fill="#22C55E"/>
      <text x="450" y="88" text-anchor="middle" font-family="monospace" font-size="18" fill="#94A3B8">spy-snippet.ts</text>
      ${codeLines}
    </svg>`;
  } else if (kind === 'tweet') {
    const tweetLines = lines
      .map(
        (line, i) =>
          `<text x="76" y="${210 + i * 38}" font-family="sans-serif" font-size="28" fill="#0F172A">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="900" height="500" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="500" fill="#F1F5F9"/>
      <rect x="48" y="48" width="804" height="404" rx="24" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
      <circle cx="108" cy="112" r="32" fill="#047857"/>
      <text x="108" y="122" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="26" fill="#FFFFFF">${escapeXml(safeAuthor.slice(0, 2).toUpperCase())}</text>
      <text x="156" y="106" font-family="sans-serif" font-weight="700" font-size="24" fill="#0F172A">${safeAuthor} ✓</text>
      <text x="156" y="134" font-family="monospace" font-size="18" fill="#64748B">@${handle} • X Studio</text>
      ${tweetLines}
      <line x1="76" y1="382" x2="824" y2="382" stroke="#E2E8F0" stroke-width="1.5"/>
      <text x="76" y="420" font-family="monospace" font-size="18" fill="#475569">💬 42   🔁 128   ❤️ 1.4K   📊 18.2K</text>
    </svg>`;
  } else if (
    kind === 'fakechat' ||
    kind === 'iqc' ||
    kind === 'iqcpink' ||
    kind === 'tiktokqc' ||
    kind === 'fakech' ||
    kind === 'fakeml' ||
    kind === 'fakestoryig'
  ) {
    const isDark = kind === 'iqc' || kind === 'tiktokqc' || kind === 'fakeml';
    const bg = kind === 'iqcpink' ? '#FDF2F8' : isDark ? '#0F172A' : '#ECE5DD';
    const bubble = kind === 'iqcpink' ? '#FBCFE8' : isDark ? '#1E293B' : '#FFFFFF';
    const textFill = isDark ? '#F8FAFC' : '#0F172A';
    const chatLines = lines
      .map(
        (line, i) =>
          `<text x="96" y="${214 + i * 36}" font-family="sans-serif" font-size="26" fill="${textFill}">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="900" height="460" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="460" fill="${bg}"/>
      <rect x="64" y="88" width="772" height="292" rx="24" fill="${bubble}" stroke="#CBD5E1" stroke-width="2"/>
      <text x="96" y="148" font-family="sans-serif" font-weight="700" font-size="24" fill="#059669">${safeAuthor} • ${escapeXml(kind.toUpperCase())}</text>
      ${chatLines}
      <text x="710" y="348" font-family="monospace" font-size="17" fill="#64748B">✓✓ Terkirim</text>
    </svg>`;
  } else if (kind === 'avatar' || kind === 'logo' || kind === 'iqcimage') {
    const initials = escapeXml(cleanText.slice(0, 2).toUpperCase());
    svg = `<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg">
      <rect width="640" height="640" fill="#064E3B"/>
      <circle cx="320" cy="300" r="190" fill="#10B981" stroke="#A7F3D0" stroke-width="10"/>
      <text x="320" y="335" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="136" fill="#FFFFFF">${initials}</text>
      <text x="320" y="575" text-anchor="middle" font-family="monospace" font-size="28" fill="#A7F3D0">${escapeXml(cleanText.slice(0, 24))}</text>
    </svg>`;
  } else if (kind === 'quoteimg') {
    const quoteLines = lines
      .map(
        (line, i) =>
          `<text x="450" y="${210 + i * 42}" text-anchor="middle" font-family="serif" font-size="34" fill="#F8FAFC">"${escapeXml(line)}"</text>`,
      )
      .join('');
    svg = `<svg width="900" height="540" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="540" fill="#064E3B"/>
      <rect x="36" y="36" width="828" height="468" rx="20" fill="none" stroke="#6EE7B7" stroke-width="3"/>
      ${quoteLines}
      <text x="450" y="455" text-anchor="middle" font-family="monospace" font-size="20" fill="#A7F3D0">— ${safeAuthor} • SPY Quote Studio</text>
    </svg>`;
  } else if (kind === 'wanted') {
    svg = `<svg width="900" height="560" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="560" fill="${basePipeline ? 'none' : '#FEF3C7'}"/>
      <rect x="28" y="28" width="844" height="504" fill="none" stroke="#78350F" stroke-width="12"/>
      <text x="450" y="110" text-anchor="middle" font-family="serif" font-weight="800" font-size="68" fill="#78350F">WANTED</text>
      <text x="450" y="295" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="46" fill="#451A03">${escapeXml(cleanText.slice(0, 26).toUpperCase())}</text>
      <text x="450" y="470" text-anchor="middle" font-family="serif" font-weight="700" font-size="38" fill="#92400E">BOUNTY: $1,000,000 POINTS</text>
    </svg>`;
  } else if (kind === 'triggered') {
    svg = `<svg width="900" height="560" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="560" fill="${basePipeline ? 'rgba(220,38,38,0.22)' : '#18181B'}"/>
      <text x="450" y="250" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="40" fill="#FFFFFF">${escapeXml(cleanText.slice(0, 30))}</text>
      <rect x="0" y="430" width="900" height="130" fill="#DC2626"/>
      <text x="450" y="514" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="64" fill="#FFFFFF">TRIGGERED</text>
    </svg>`;
  } else if (kind === 'nulis' || kind === 'folio') {
    const ruleLines = Array.from({ length: 10 }, (_, idx) => {
      const y = 140 + idx * 42;
      return `<line x1="88" y1="${y}" x2="840" y2="${y}" stroke="#CBD5E1" stroke-width="1.5"/>`;
    }).join('');
    const noteLines = lines
      .map(
        (line, i) =>
          `<text x="108" y="${132 + i * 42}" font-family="sans-serif" font-size="24" fill="#1E293B">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="600" fill="#FEFCE8"/>
      <line x1="88" y1="0" x2="88" y2="600" stroke="#F87171" stroke-width="2.5"/>
      <text x="108" y="64" font-family="monospace" font-size="18" fill="#0F766E">Kertas ${escapeXml(kind.toUpperCase())} • ${safeAuthor}</text>
      ${ruleLines}
      ${noteLines}
    </svg>`;
  } else if (kind === 'fakereply') {
    const [targetName = 'Partner', quoted = 'Halo!', reply = 'Siap, diproses!'] =
      cleanText.split('|');
    svg = `<svg width="900" height="420" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="420" fill="#ECE5DD"/>
      <rect x="64" y="68" width="772" height="284" rx="24" fill="#D9FDD3" stroke="#BBF7D0" stroke-width="2"/>
      <rect x="92" y="96" width="716" height="96" rx="12" fill="#F0FDF4"/>
      <rect x="92" y="96" width="8" height="96" rx="4" fill="#059669"/>
      <text x="118" y="132" font-family="sans-serif" font-weight="700" font-size="22" fill="#047857">${escapeXml(targetName.trim())}</text>
      <text x="118" y="168" font-family="sans-serif" font-size="22" fill="#334155">${escapeXml(quoted.trim())}</text>
      <text x="96" y="256" font-family="sans-serif" font-size="30" fill="#0F172A">${escapeXml(reply.trim())}</text>
      <text x="720" y="324" font-family="monospace" font-size="18" fill="#047857">✓✓ Cloud API</text>
    </svg>`;
  } else if (kind === 'sertifikat') {
    svg = `<svg width="900" height="560" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="560" fill="#FFFDF7"/>
      <rect x="24" y="24" width="852" height="512" fill="none" stroke="#047857" stroke-width="10"/>
      <rect x="40" y="40" width="820" height="480" fill="none" stroke="#D97706" stroke-width="3"/>
      <text x="450" y="130" text-anchor="middle" font-family="serif" font-weight="700" font-size="42" fill="#064E3B">SERTIFIKAT PENGHARGAAN</text>
      <text x="450" y="185" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#475569">Diberikan secara resmi kepada:</text>
      <text x="450" y="275" text-anchor="middle" font-family="serif" font-weight="700" font-size="52" fill="#0F172A">${escapeXml(cleanText.slice(0, 28))}</text>
      <line x1="200" y1="300" x2="700" y2="300" stroke="#D97706" stroke-width="2"/>
      <text x="450" y="365" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#334155">Atas kontribusi aktif dalam ekosistem SPY WA Bot</text>
      <text x="450" y="460" text-anchor="middle" font-family="monospace" font-size="18" fill="#047857">Diverifikasi oleh ${safeAuthor} • Cloud API v21.0</text>
    </svg>`;
  } else if (kind === 'hartatahta') {
    svg = `<svg width="900" height="560" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="560" fill="#09090B"/>
      <text x="450" y="190" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="78" fill="#FDE047">HARTA</text>
      <text x="450" y="295" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="78" fill="#34D399">TAHTA</text>
      <text x="450" y="405" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="72" fill="#F472B6">${escapeXml(cleanText.slice(0, 16).toUpperCase())}</text>
    </svg>`;
  } else if (kind === 'ephoto') {
    svg = `<svg width="900" height="500" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#091223"/><stop offset="1" stop-color="#142f53"/></linearGradient>
      <linearGradient id="text"><stop stop-color="#22d3ee"/><stop offset="0.5" stop-color="#f0abfc"/><stop offset="1" stop-color="#fbbf24"/></linearGradient></defs>
      <rect width="900" height="500" fill="url(#bg)"/>
      <circle cx="450" cy="245" r="215" fill="none" stroke="#22d3ee" stroke-width="2" opacity="0.55"/>
      <circle cx="450" cy="245" r="175" fill="none" stroke="#a855f7" stroke-width="5" opacity="0.5"/>
      <text x="450" y="267" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="72" fill="url(#text)" stroke="#ffffff" stroke-width="1">${escapeXml(cleanText.slice(0, 18).toUpperCase())}</text>
      <text x="450" y="432" text-anchor="middle" font-family="monospace" font-size="20" fill="#67e8f9">SPY • GRADIENT TEXT STUDIO</text>
    </svg>`;
  } else if (kind === 'textpro') {
    svg = `<svg width="900" height="500" xmlns="http://www.w3.org/2000/svg">
      <defs><filter id="glow"><feGaussianBlur stdDeviation="12" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
      <rect width="900" height="500" fill="#080312"/>
      <path d="M0 395 H900 M0 425 H900 M0 455 H900" stroke="#7c3aed" stroke-width="2" opacity="0.5"/>
      <text x="450" y="260" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="76" fill="#f0abfc" stroke="#a21caf" stroke-width="2" filter="url(#glow)">${escapeXml(cleanText.slice(0, 16).toUpperCase())}</text>
      <text x="450" y="95" text-anchor="middle" font-family="monospace" font-size="20" fill="#67e8f9">SPY • NEON TYPOGRAPHY</text>
    </svg>`;
  } else {
    const bodyText = lines
      .map(
        (line, i) =>
          `<text x="64" y="${210 + i * 38}" font-family="sans-serif" font-size="28" fill="#0F172A">${escapeXml(line)}</text>`,
      )
      .join('');
    svg = `<svg width="900" height="500" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="500" fill="#ECFDF5"/>
      <rect x="32" y="32" width="836" height="436" rx="24" fill="#FFFFFF" stroke="#A7F3D0" stroke-width="4"/>
      <rect x="32" y="32" width="836" height="92" rx="24" fill="#047857"/>
      <text x="64" y="88" font-family="sans-serif" font-weight="700" font-size="30" fill="#FFFFFF">SPY ${escapeXml(kind.toUpperCase())} • ${safeAuthor}</text>
      ${bodyText}
      <text x="64" y="438" font-family="monospace" font-size="18" fill="#059669">Generated by SPY WA Bot Studio</text>
    </svg>`;
  }

  let pipeline: sharp.Sharp;
  if (
    basePipeline &&
    (kind === 'grayscale' ||
      kind === 'invert' ||
      kind === 'pixel' ||
      kind === 'sepia' ||
      kind === 'blur' ||
      kind === 'hd' ||
      kind === 'swhd')
  ) {
    pipeline = basePipeline;
  } else if (basePipeline && (kind === 'wanted' || kind === 'triggered')) {
    pipeline = basePipeline.composite([{ input: Buffer.from(svg), gravity: 'center' }]);
  } else {
    pipeline = sharp(Buffer.from(svg));
  }

  if (kind === 'blur') pipeline = pipeline.blur(3);
  if (kind === 'hd' || kind === 'swhd') pipeline = pipeline.sharpen();
  if (kind === 'grayscale') pipeline = pipeline.grayscale();
  if (kind === 'invert') pipeline = pipeline.negate({ alpha: false });
  if (kind === 'sepia' || kind === 'wanted') {
    pipeline = pipeline.recomb([
      [0.393, 0.769, 0.189],
      [0.349, 0.686, 0.168],
      [0.272, 0.534, 0.131],
    ]);
  }
  if (kind === 'pixel') {
    const tiny = await pipeline.resize(56, 32, { kernel: 'nearest' }).png().toBuffer();
    pipeline = sharp(tiny).resize(900, 500, { kernel: 'nearest' });
  }
  return pipeline.png().toBuffer();
}

export async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function runWithTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spy-media-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
