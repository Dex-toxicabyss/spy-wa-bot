import { COMMAND_CATEGORIES, formatSpyMenu } from '@spy/shared';
import { describe, expect, it } from 'vitest';
import { COMMAND_CATALOG, COMMAND_COUNT } from '../core/registry.js';

describe('SPY Full Command Registry & Menu Format', () => {
  it('registers all unique commands cleanly across 15 categories', () => {
    expect(COMMAND_COUNT).toBe(470);
    const uniqueNames = new Set(COMMAND_CATALOG.map((c) => c.name));
    expect(uniqueNames.size).toBe(COMMAND_COUNT);

    const presentCategories = new Set(COMMAND_CATALOG.map((c) => c.category));
    expect(presentCategories.size).toBe(15);
    for (const cat of COMMAND_CATEGORIES) {
      expect(presentCategories.has(cat)).toBe(true);
    }
  });

  it('ensures aliases do not collide with any primary command name', () => {
    const primaryNames = new Set(COMMAND_CATALOG.map((c) => c.name));
    for (const cmd of COMMAND_CATALOG) {
      for (const alias of cmd.aliases) {
        expect(primaryNames.has(alias)).toBe(false);
      }
    }
  });

  it('separates Cloud API commands from Baileys-only commands strictly', () => {
    const groupCmds = COMMAND_CATALOG.filter((c) => c.category === 'GROUP');
    expect(groupCmds.length).toBeGreaterThan(0);
    for (const cmd of groupCmds) {
      expect(cmd.cloudApiSupported).toBe(false);
      expect(cmd.requiredAdapter).toBe('baileys');
      expect(cmd.unavailableReason).toBeTruthy();
    }
  });

  it('renders exact SPY box-styled !menu dynamically from active commands', () => {
    const output = formatSpyMenu({
      botName: 'SPY',
      senderName: 'Raffa',
      prefix: '!',
      commands: COMMAND_CATALOG,
    });
    expect(
      output.startsWith(
        `╭───「 SPY 」\n│ • Halo: Raffa\n│ • Prefix: !\n│ • Total: ${COMMAND_COUNT} Commands\n╰────────────────────`,
      ),
    ).toBe(true);
    expect(output).toContain('╭───「 STICKER 」\n│ • !sticker');
    expect(output.endsWith('Ketik !menu <command> untuk melihat panduan detail. 💡')).toBe(true);
  });
});
