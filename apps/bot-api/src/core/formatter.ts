export const SPY_DIVIDER = '──────────────────────' as const; // 22 chars for narrow mobile WA screens

export type SpyCardLine = string | false | null | undefined;

export interface SpyCardSection {
  heading?: string;
  lines: readonly SpyCardLine[];
}

export interface SpyCardOptions {
  title: string;
  badge?: string;
  sections: readonly SpyCardSection[];
  footer?: string;
}

export interface SpyUsageErrorOptions {
  command: string;
  prefix: string;
  reason: string;
  usage: string;
  examples: readonly string[];
}

export interface SpyCooldownErrorOptions {
  command: string;
  prefix: string;
  remainingSec: number;
  tierHint: string;
}

export interface SpyPaywallOptions {
  command: string;
  prefix: string;
  requiredTier: string;
  creditCost?: number;
  currentCredits: number;
  perkHighlight: string;
}

export interface SpyConfirmCardOptions {
  command: string;
  prefix: string;
  title?: string;
  impactSummary: string | readonly string[];
  exclusionNote?: string;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  confirmFlag?: string;
  ttlSec?: number;
  fullCommand?: string;
}

export interface SpyEmptyListOptions {
  title: string;
  description: string;
  nextCommand: string;
  badge?: string;
  footer?: string;
}

const CONFIRM_TTL_DEFAULT_SEC = 30;
const WIB_FORMATTER = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const NUMBER_FORMATTER = new Intl.NumberFormat('id-ID');

interface PendingConfirmationEntry {
  command: string;
  scopeKey: string;
  expiresAt: number;
}

const pendingConfirmations = new Map<string, PendingConfirmationEntry>();

/**
 * Strips unsupported Markdown like `**double asterisks**` so WhatsApp renders clean `*bold*`.
 */
export function sanitizeWaMarkdown(text: string): string {
  return text.replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
}

function normalizeBoxLine(raw: string): string {
  const sanitized = sanitizeWaMarkdown(raw);
  if (sanitized.startsWith('│')) return sanitized;
  return `│ ${sanitized}`;
}

function normalizeItalicFooter(footer: string): string {
  const cleaned = sanitizeWaMarkdown(footer).trim().replace(/^_+/, '').replace(/_+$/, '').trim();
  return cleaned ? `_${cleaned}_` : '';
}

function normalizeCommandToken(text: string, prefix: string): string {
  return text.replaceAll('{prefix}', prefix).trim();
}

export function formatNumber(value: number | bigint): string {
  if (typeof value === 'bigint') {
    return NUMBER_FORMATTER.format(value);
  }
  const safe = Number.isFinite(value) ? value : 0;
  return NUMBER_FORMATTER.format(safe);
}

export function progressBar(current: number, max: number, length = 10): string {
  const safeLen = Math.max(4, Math.min(20, Math.floor(length)));
  const pct = max <= 0 ? 0 : Math.min(100, Math.max(0, Math.round((current / max) * 100)));
  const filled = Math.round((pct / 100) * safeLen);
  const empty = Math.max(0, safeLen - filled);
  return `${'█'.repeat(filled)}${'░'.repeat(empty)} ${pct}%`;
}

export function formatWibTime(
  input: Date | number | string = new Date(),
  mode: 'time' | 'datetime' | { includeDate?: boolean } = 'time',
): string {
  const date = input instanceof Date ? input : new Date(input);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const parts = WIB_FORMATTER.formatToParts(safeDate);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';

  const rawHour = get('hour');
  const hour = rawHour === '24' ? '00' : rawHour.padStart(2, '0');
  const minute = get('minute').padStart(2, '0');
  const second = get('second').padStart(2, '0');
  const includeDate = typeof mode === 'string' ? mode === 'datetime' : Boolean(mode.includeDate);

  if (includeDate) {
    const day = get('day').padStart(2, '0');
    const month = get('month');
    const year = get('year');
    return `${day} ${month} ${year}, ${hour}:${minute} WIB`;
  }
  return `${hour}:${minute}:${second} WIB`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return phone;
  return `${digits.slice(0, 5)}xxxx${digits.slice(-3)}`;
}

export function formatDurationId(totalSec: number): string {
  const safe = Math.max(1, Math.ceil(totalSec));
  if (safe < 60) return `${safe} detik`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins} menit ${secs} detik` : `${mins} menit`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} jam ${remMins} menit` : `${hours} jam`;
}

/**
 * Wraps plain prose cleanly across mobile-safe width while keeping explicit newlines intact.
 */
export function wrapMobileLines(text: string, maxWidth = 38): string[] {
  const out: string[] = [];
  for (const para of sanitizeWaMarkdown(text).split('\n')) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxWidth || trimmed.startsWith('•')) {
      out.push(trimmed);
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (`${current} ${word}`.length <= maxWidth) {
        current = `${current} ${word}`;
      } else {
        out.push(current);
        current = word;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

export function spyCard(options: SpyCardOptions): string {
  const cleanTitle = sanitizeWaMarkdown(options.title).trim().replace(/^\*+|\*+$/g, '');
  const cleanBadge = options.badge
    ? sanitizeWaMarkdown(options.badge).trim().replace(/^\*+|\*+$/g, '')
    : '';
  const headerLabel = cleanBadge ? `${cleanTitle} • ${cleanBadge}` : cleanTitle;

  const renderedSections: string[][] = [];
  for (const section of options.sections) {
    const bodyLines: string[] = [];
    if (section.heading) {
      const cleanHeading = sanitizeWaMarkdown(section.heading).trim().replace(/^\*+|\*+$/g, '');
      if (cleanHeading) {
        bodyLines.push(`│ *${cleanHeading}*`);
      }
    }
    for (const rawEntry of section.lines) {
      if (typeof rawEntry !== 'string' || !rawEntry.trim()) continue;
      for (const subline of rawEntry.split('\n')) {
        if (!subline.trim()) continue;
        bodyLines.push(normalizeBoxLine(subline));
      }
    }
    if (bodyLines.length > 0) {
      renderedSections.push(bodyLines);
    }
  }

  const output: string[] = [`╭───「 *${headerLabel}* 」`];
  renderedSections.forEach((secLines, idx) => {
    if (idx > 0) {
      output.push(`├${SPY_DIVIDER}`);
    }
    output.push(...secLines);
  });
  output.push(`╰${SPY_DIVIDER}`);

  if (options.footer) {
    const footerLine = normalizeItalicFooter(options.footer);
    if (footerLine) {
      output.push(footerLine);
    }
  }

  return output.join('\n');
}

export function spyUsageError(options: SpyUsageErrorOptions): string {
  const prefix = options.prefix || '!';
  const cmdName = options.command.replace(/^[!./#]/, '');
  const usageText = normalizeCommandToken(options.usage, prefix);
  const exampleLines = (options.examples.length > 0 ? options.examples : [usageText])
    .slice(0, 3)
    .map((ex) => `• \`${normalizeCommandToken(ex, prefix)}\``);

  return spyCard({
    title: 'FORMAT KURANG TEPAT',
    badge: `${prefix}${cmdName}`,
    sections: [
      { lines: wrapMobileLines(options.reason) },
      {
        heading: 'Cara Pakai',
        lines: [`\`${usageText}\``],
      },
      {
        heading: 'Contoh Valid',
        lines: exampleLines,
      },
    ],
    footer: `Ketik ${prefix}menu ${cmdName} untuk panduan lengkap.`,
  });
}

export function spyCooldownError(options: SpyCooldownErrorOptions): string {
  const prefix = options.prefix || '!';
  const cmdName = options.command.replace(/^[!./#]/, '');
  const durationLabel = formatDurationId(options.remainingSec);

  return spyCard({
    title: 'JEDA PENGGUNAAN',
    badge: `${prefix}${cmdName}`,
    sections: [
      {
        lines: [
          `• Tunggu: *${durationLabel}* lagi`,
          `• Waktu Cek: ${formatWibTime()}`,
        ],
      },
      {
        heading: 'Info Paket & Tips',
        lines: wrapMobileLines(options.tierHint),
      },
    ],
    footer: `Ketik ${prefix}profile untuk cek kuota atau ${prefix}upgrade untuk jeda lebih singkat.`,
  });
}

export function spyPaywall(options: SpyPaywallOptions): string {
  const prefix = options.prefix || '!';
  const cmdName = options.command.replace(/^[!./#]/, '');
  const tierLabel = options.requiredTier.toUpperCase();

  const detailLines: SpyCardLine[] = [
    `• Perintah: \`${prefix}${cmdName}\``,
    `• Paket Wajib: *${tierLabel}*`,
    options.creditCost !== undefined
      ? `• Biaya Kredit: *${formatNumber(options.creditCost)} Points*`
      : null,
    `• Saldo Kamu: *${formatNumber(options.currentCredits)} Points*`,
  ];

  return spyCard({
    title: 'AKSES TERBATAS',
    badge: tierLabel,
    sections: [
      { lines: detailLines },
      {
        heading: `Keunggulan ${tierLabel}`,
        lines: wrapMobileLines(options.perkHighlight),
      },
    ],
    footer: `Ketik ${prefix}upgrade untuk membuka akses ${tierLabel}.`,
  });
}

export function spyConfirmCard(options: SpyConfirmCardOptions): string {
  const prefix = options.prefix || '!';
  const cmdName = options.command.replace(/^[!./#]/, '');
  const flag = options.confirmFlag || '--confirm';
  const ttl = options.ttlSec ?? CONFIRM_TTL_DEFAULT_SEC;
  const invokeText = options.fullCommand
    ? normalizeCommandToken(options.fullCommand, prefix)
    : `${prefix}${cmdName}`;
  const confirmCmd = `${invokeText} ${flag}`.trim();

  const rawImpacts = Array.isArray(options.impactSummary)
    ? options.impactSummary
    : [options.impactSummary];

  const firstSectionLines: SpyCardLine[] = [`• Perintah: \`${invokeText}\``];
  rawImpacts.forEach((impact, idx) => {
    const wrapped = wrapMobileLines(impact, 34);
    wrapped.forEach((wLine, lineIdx) => {
      if (idx === 0 && lineIdx === 0) {
        firstSectionLines.push(`• Dampak: ${wLine}`);
      } else {
        firstSectionLines.push(`  ${wLine}`);
      }
    });
  });

  if (options.exclusionNote) {
    firstSectionLines.push(`• Pengecualian: ${options.exclusionNote}`);
  }
  if (options.riskLevel) {
    const riskLabel =
      options.riskLevel === 'CRITICAL'
        ? 'KRITIS (Destruktif)'
        : options.riskLevel === 'HIGH'
          ? 'TINGGI (Rawan Ban / Permanen)'
          : options.riskLevel === 'MEDIUM'
            ? 'SEDANG'
            : 'RENDAH';
    firstSectionLines.push(`• Risiko: *${riskLabel}*`);
  }

  return spyCard({
    title: options.title || 'KONFIRMASI EKSEKUSI',
    sections: [
      { lines: firstSectionLines },
      {
        heading: 'Lanjutkan Eksekusi',
        lines: [
          `Ketik \`${confirmCmd}\` dalam`,
          `*${ttl} detik* untuk memproses.`,
        ],
      },
    ],
    footer: 'Aksi ini dicatat ke Audit Log Dashboard.',
  });
}

export function spyEmptyList(options: SpyEmptyListOptions): string {
  return spyCard({
    title: options.title,
    badge: options.badge ?? 'KOSONG',
    sections: [
      { lines: wrapMobileLines(options.description) },
      {
        heading: 'Langkah Berikutnya',
        lines: [`\`${options.nextCommand}\``],
      },
    ],
    footer: options.footer ?? `Ketik ${options.nextCommand} untuk memulai.`,
  });
}

export interface TwoStepConfirmInput {
  scopeKey: string;
  command: string;
  prefix: string;
  args: readonly string[];
  confirmFlag?: string;
  ttlSec?: number;
  title?: string;
  impactSummary: string | readonly string[];
  exclusionNote?: string;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  fullCommandWithoutFlag?: string;
}

export interface TwoStepConfirmOutcome {
  confirmed: boolean;
  cleanArgs: string[];
  cleanRawArgs: string;
  promptCard?: string;
}

/**
 * Enforces a two-step confirmation flow with a TTL window (default 30s) before executing
 * destructive, mass-mutation, or high ban-risk commands.
 */
export function checkTwoStepConfirmation(input: TwoStepConfirmInput): TwoStepConfirmOutcome {
  const flag = input.confirmFlag ?? '--confirm';
  const ttlSec = input.ttlSec ?? CONFIRM_TTL_DEFAULT_SEC;
  const flagLower = flag.toLowerCase();
  const hasFlag = input.args.some((a) => a.toLowerCase() === flagLower);
  const cleanArgs = input.args.filter((a) => a.toLowerCase() !== flagLower);
  const cleanRawArgs = cleanArgs.join(' ').trim();
  const storeKey = `${input.scopeKey}::${input.command.toLowerCase()}`;
  const now = Date.now();

  for (const [k, entry] of pendingConfirmations) {
    if (entry.expiresAt <= now) {
      pendingConfirmations.delete(k);
    }
  }

  const existing = pendingConfirmations.get(storeKey);
  const signature = cleanRawArgs.toLowerCase();

  if (hasFlag && existing && existing.expiresAt > now && existing.scopeKey === signature) {
    pendingConfirmations.delete(storeKey);
    return { confirmed: true, cleanArgs, cleanRawArgs };
  }

  pendingConfirmations.set(storeKey, {
    command: input.command,
    scopeKey: signature,
    expiresAt: now + ttlSec * 1000,
  });

  const fullCommand =
    input.fullCommandWithoutFlag ||
    (cleanRawArgs ? `${input.prefix}${input.command} ${cleanRawArgs}` : `${input.prefix}${input.command}`);

  const promptCard = spyConfirmCard({
    command: input.command,
    prefix: input.prefix,
    title: input.title,
    impactSummary: input.impactSummary,
    exclusionNote: input.exclusionNote,
    riskLevel: input.riskLevel,
    confirmFlag: flag,
    ttlSec,
    fullCommand,
  });

  return {
    confirmed: false,
    cleanArgs,
    cleanRawArgs,
    promptCard,
  };
}

export function clearPendingConfirmations(): void {
  pendingConfirmations.clear();
}
