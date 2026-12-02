import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMAND_CATEGORIES } from './categories.js';
import type { CommandMetadata } from './commands.js';
import { formatCommandDetail, formatSpyMenu } from './menu-formatter.js';

test('COMMAND_CATEGORIES has exactly 15 categories', () => {
  assert.equal(COMMAND_CATEGORIES.length, 15);
});

test('formatSpyMenu renders exact SPY box style dynamically from active commands', () => {
  const sampleCommands: CommandMetadata[] = [
    {
      name: 'menu',
      aliases: ['help'],
      category: 'MAIN',
      description: 'Menampilkan menu bot',
      usage: '{prefix}menu [command]',
      example: '{prefix}menu sticker',
      cloudApiSupported: true,
      requiredAdapter: 'whatsapp-cloud',
      enabled: true,
      cooldownSeconds: 2,
      limitCost: 0,
      coinCost: 0,
      accessLevel: 'public',
      requiresMedia: false,
      usageCount: 10,
    },
    {
      name: 'daily',
      aliases: [],
      category: 'USER',
      description: 'Klaim hadiah harian',
      usage: '{prefix}daily',
      example: '{prefix}daily',
      cloudApiSupported: true,
      requiredAdapter: 'whatsapp-cloud',
      enabled: true,
      cooldownSeconds: 86400,
      limitCost: 0,
      coinCost: 0,
      accessLevel: 'public',
      requiresMedia: false,
      usageCount: 5,
    },
    {
      name: 'disabledcmd',
      aliases: [],
      category: 'MAIN',
      description: 'Should not appear when disabled',
      usage: '{prefix}disabledcmd',
      example: '{prefix}disabledcmd',
      cloudApiSupported: true,
      requiredAdapter: 'whatsapp-cloud',
      enabled: false,
      cooldownSeconds: 0,
      limitCost: 0,
      coinCost: 0,
      accessLevel: 'public',
      requiresMedia: false,
      usageCount: 0,
    },
  ];

  const output = formatSpyMenu({
    botName: 'SPY',
    senderName: 'Raffa',
    prefix: '!',
    commands: sampleCommands,
  });

  const expected = [
    '╭───「 SPY 」',
    '│ • Halo: Raffa',
    '│ • Prefix: !',
    '│ • Total: 2 Commands',
    '╰────────────────────',
    '',
    '╭───「 MAIN 」',
    '│ • !menu',
    '╰────────────────────',
    '',
    '╭───「 USER 」',
    '│ • !daily',
    '╰────────────────────',
    '',
    'Ketik !menu <command> untuk melihat panduan detail. 💡',
  ].join('\n');

  assert.equal(output, expected);
});

test('formatCommandDetail formats adapter details clearly', () => {
  const cmd: CommandMetadata = {
    name: 'kick',
    aliases: [],
    category: 'GROUP',
    description: 'Keluarkan anggota dari grup',
    usage: '{prefix}kick @user',
    example: '{prefix}kick @6281234',
    cloudApiSupported: false,
    requiredAdapter: 'baileys',
    unavailableReason: 'Meta Cloud API does not provide group participant kick endpoints.',
    enabled: true,
    cooldownSeconds: 5,
    limitCost: 1,
    coinCost: 0,
    accessLevel: 'public',
    requiresMedia: false,
    usageCount: 0,
  };

  const detail = formatCommandDetail(cmd, '!');
  assert.match(detail, /╭───「 SPY • DETAIL 」/);
  assert.match(detail, /Baileys Adapter Required/);
});
