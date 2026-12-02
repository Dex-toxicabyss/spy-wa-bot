import { COMMAND_CATEGORIES, type CommandCategory } from './categories.js';
import type { CommandMetadata } from './commands.js';

export interface FormatMenuOptions {
  botName?: string;
  senderName: string;
  prefix: string;
  commands: readonly CommandMetadata[];
  filterCategory?: CommandCategory;
  onlyEnabled?: boolean;
  onlyCloudApi?: boolean;
}

/**
 * Formats the exact SPY box-styled !menu output dynamically from active registry entries.
 */
export function formatSpyMenu(options: FormatMenuOptions): string {
  const botName = options.botName?.trim() || 'SPY';
  const senderName = options.senderName.trim() || 'User';
  const prefix = options.prefix || '!';
  const onlyEnabled = options.onlyEnabled ?? true;
  const onlyCloudApi = options.onlyCloudApi ?? false;

  const filtered = options.commands.filter((cmd) => {
    if (onlyEnabled && !cmd.enabled) return false;
    if (onlyCloudApi && !cmd.cloudApiSupported) return false;
    if (options.filterCategory && cmd.category !== options.filterCategory) return false;
    return true;
  });

  const activeCount = filtered.length;

  const blocks: string[] = [
    [
      `╭───「 ${botName} 」`,
      `│ • Halo: ${senderName}`,
      `│ • Prefix: ${prefix}`,
      `│ • Total: ${activeCount} Commands`,
      '╰────────────────────',
    ].join('\n'),
  ];

  const grouped = new Map<CommandCategory, CommandMetadata[]>();
  for (const cat of COMMAND_CATEGORIES) {
    grouped.set(cat, []);
  }
  for (const cmd of filtered) {
    grouped.get(cmd.category)?.push(cmd);
  }

  for (const cat of COMMAND_CATEGORIES) {
    const items = grouped.get(cat);
    if (!items || items.length === 0) continue;
    const lines = [
      `╭───「 ${cat} 」`,
      ...items.map((cmd) => `│ • ${prefix}${cmd.name}`),
      '╰────────────────────',
    ];
    blocks.push(lines.join('\n'));
  }

  blocks.push(`Ketik ${prefix}menu <command> untuk melihat panduan detail. 💡`);

  return blocks.join('\n\n');
}

export function formatCommandDetail(
  cmd: CommandMetadata,
  prefix: string,
  botName = 'SPY',
): string {
  const aliasesText = cmd.aliases.length > 0 ? cmd.aliases.map((a) => `${prefix}${a}`).join(', ') : '-';
  const adapterLabel = cmd.cloudApiSupported
    ? 'Meta Cloud API v21.0 (Supported)'
    : `Baileys Adapter Required (${cmd.unavailableReason ?? 'Unsupported on Official Cloud API'})`;

  return [
    `╭───「 ${botName} • DETAIL 」`,
    `│ • Command: ${prefix}${cmd.name}`,
    `│ • Kategori: ${cmd.category}`,
    `│ • Status: ${cmd.enabled ? 'Aktif' : 'Nonaktif'}`,
    `│ • Adapter: ${adapterLabel}`,
    `│ • Alias: ${aliasesText}`,
    `│ • Cooldown: ${cmd.cooldownSeconds}s | Limit: ${cmd.limitCost}`,
    '╰────────────────────',
    '',
    `Deskripsi: ${cmd.description}`,
    `Penggunaan: ${cmd.usage.replaceAll('{prefix}', prefix)}`,
    `Contoh: ${cmd.example.replaceAll('{prefix}', prefix)}`,
  ].join('\n');
}
