import type { WASocket } from '@whiskeysockets/baileys';
import { describe, expect, it, vi } from 'vitest';
import { BaileysAdapter } from '../adapters/baileys.js';
import { SimulatorAdapter } from '../adapters/simulator.js';
import { loadEnv } from '../config/env.js';
import { CommandDispatcher } from '../core/dispatcher.js';
import { COMMAND_CATALOG } from '../core/registry.js';
import { AnonymousChatService } from '../services/anonymous-chat.js';
import { BaileysAutomationService } from '../services/baileys-automation-service.js';
import { DuelService } from '../services/duel-service.js';
import { GameEngine } from '../services/game-engine.js';
import { MemoryBotStore } from '../store/memory-store.js';
import { detectVirtexPayload } from '../utils/virtex-detector.js';
import { createDispatchQueue } from '../workers/media-worker.js';

function createMockSocket() {
  const sendMessage = vi.fn().mockResolvedValue({ key: { id: 'mock_sent_id' } });
  const groupMetadata = vi.fn().mockResolvedValue({
    id: '120363000111@g.us',
    subject: 'Test Group SPY',
    desc: 'Grup Test',
    participants: [
      { id: '6281234567890@s.whatsapp.net', admin: 'superadmin' },
      { id: '6285711223344@s.whatsapp.net', admin: null },
    ],
  });
  const groupSettingUpdate = vi.fn().mockResolvedValue(undefined);
  const groupParticipantsUpdate = vi.fn().mockResolvedValue([]);
  const updateBlockStatus = vi.fn().mockResolvedValue(undefined);
  const updatePresence = vi.fn().mockResolvedValue(undefined);
  const rejectCall = vi.fn().mockResolvedValue(undefined);

  const socket = {
    user: { id: '6281234567890:1@s.whatsapp.net', name: 'SPY Bot' },
    sendMessage,
    groupMetadata,
    groupSettingUpdate,
    groupParticipantsUpdate,
    updateBlockStatus,
    sendPresenceUpdate: updatePresence,
    rejectCall,
    fetchBlocklist: vi.fn().mockResolvedValue(['6289999888877@s.whatsapp.net']),
    groupInviteCode: vi.fn().mockResolvedValue('ABCDEF123456'),
    groupRequestParticipantsList: vi.fn().mockResolvedValue([]),
  } as unknown as WASocket;

  return { socket, sendMessage, groupSettingUpdate, groupParticipantsUpdate, updateBlockStatus };
}

function buildTestHarness() {
  const store = new MemoryBotStore();
  const sim = new SimulatorAdapter();
  const env = { ...loadEnv(), BOT_OWNER_NUMBERS: ['6281234567890'] };
  const automation = new BaileysAutomationService(null);
  const gameEngine = new GameEngine(store, null);
  const anonService = new AnonymousChatService(store, null);
  const queue = createDispatchQueue(null, async () => {}, sim);
  const dispatcher = new CommandDispatcher(store, sim, gameEngine, anonService, queue, env, {
    automation,
    duelService: new DuelService(null),
  });
  return { store, sim, env, automation, dispatcher };
}

describe('Full 469 Commands & Baileys Real-Time Automation Engine', () => {
  it('activates antidelete & antideletepc state and caches/replays revoked DM and Group messages', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);

    const { socket, sendMessage } = createMockSocket();
    const baileysMockAdapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    // Simulate connected socket directly in test harness via Baileys event methods
    Object.assign(baileysMockAdapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const groupJid = '120363000111@g.us';

    // Enable !antidelete in group and !antideletepc in DM
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: groupJid,
      messageText: '!antidelete on',
      adapterOverride: baileysMockAdapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: '6285711223344@s.whatsapp.net',
      messageText: '!antideletepc on',
      adapterOverride: baileysMockAdapter,
      baileysSocket: socket,
    });

    const rootState = await automation.getState('main');
    const grpState = await automation.getGroupState('main', groupJid);
    expect(rootState.antideletepc).toBe(true);
    expect(grpState.antidelete).toBe(true);

    // Simulate incoming DM message then REVOKE protocolMessage via private helper
    const internalAdapter = baileysMockAdapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
    };
    const dmJid = '6285711223344@s.whatsapp.net';

    await internalAdapter.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: dmJid, id: 'msg_dm_1', fromMe: false },
        pushName: 'Nadia',
        message: { conversation: 'Rahasia yang akan dihapus' },
      },
      'notify',
    );
    await internalAdapter.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: dmJid, id: 'revoke_ev_1', fromMe: false },
        message: {
          protocolMessage: {
            key: { remoteJid: dmJid, id: 'msg_dm_1', fromMe: false },
            type: 0,
          },
        },
      },
      'notify',
    );

    const antideleteSent = sendMessage.mock.calls.some(
      (call) =>
        call[0] === dmJid &&
        typeof call[1]?.text === 'string' &&
        call[1].text.includes('ANTI-DELETE CHAT PRIBADI') &&
        call[1].text.includes('Rahasia yang akan dihapus'),
    );
    expect(antideleteSent).toBe(true);
  });

  it('executes Group moderation, absen, vote, transactions, and savekontak VCF', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const baileysAdapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      onMessage: async () => {},
    });
    Object.assign(baileysAdapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const gid = '120363000111@g.us';
    await store.updateUser(owner, { premium: true, vipTier: 'ULTIMATE' });

    const runGrp = (cmd: string) =>
      dispatcher.dispatchMessage({
        senderPhone: owner,
        senderName: 'Owner',
        replyJid: gid,
        messageText: cmd,
        adapterOverride: baileysAdapter,
        baileysSocket: socket,
      });

    await runGrp('!mulaiabsen Meeting Pagi');
    await runGrp('!absen');
    await runGrp('!vote Liburan ke Bali');
    await runGrp('!upvote');
    await runGrp('!proses Desain Banner VIP');
    await runGrp('!done Desain Banner VIP');
    await runGrp('!rekap');
    await runGrp('!savekontak');

    const grp = await automation.getGroupState('main', gid);
    expect(grp.absenTitle).toBe('Meeting Pagi');
    expect(grp.absenUsers).toContain(owner);
    expect(grp.voteState?.yes).toContain(owner);
    expect(grp.transactions.length).toBe(2);

    const sentVcf = sendMessage.mock.calls.some(
      (c) => c[0] === gid && c[1]?.mimetype === 'text/vcard',
    );
    expect(sentVcf).toBe(true);
  });

  it('runs AI, memory, alarms, reminders, removebg/snobg, and ziptelestick ZIP archive', async () => {
    const { store, sim, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const userPhone = '6285511223344';
    await store.getOrCreateUser(userPhone, 'ProTester');
    await store.updateUser(userPhone, { premium: true, vipTier: 'PRO', points: 5000 });

    const sendCmd = (text: string) =>
      dispatcher.dispatchMessage({
        senderPhone: userPhone,
        senderName: 'ProTester',
        messageText: text,
      });

    await sendCmd('!ai bagaimana cara confess?');
    expect(sim.outbound.at(-1)?.text).toContain('AI');

    await sendCmd('!memori');
    expect(sim.outbound.at(-1)?.text).toContain('bagaimana cara confess');

    await sendCmd('!alarm Sahur|04:15');
    await sendCmd('!reminder Minum|10|Jangan lupa minum air');
    await sendCmd('!listjadwal');
    expect(sim.outbound.at(-1)?.text).toContain('Sahur');
    expect(sim.outbound.at(-1)?.text).toContain('Minum');

    await sendCmd('!removebg');
    expect(sim.outbound.at(-1)?.type).toBe('image');

    await sendCmd('!ziptelestick AnimePack');
    const lastDoc = sim.outbound.at(-1);
    expect(lastDoc?.type).toBe('document');
    expect(lastDoc?.filename).toContain('.zip');
    expect(lastDoc?.dataUrl).toMatch(/^data:application\/zip;base64,/);
  });

  it('runs all 8 Max interactive games (suit, tictactoe, akinator, sambungkata, ulartangga, uno, undercover, werewolf)', async () => {
    const { store, sim, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const maxUser = '6287700011223';
    await store.getOrCreateUser(maxUser, 'MaxGamer');
    await store.updateUser(maxUser, { premium: true, vipTier: 'ULTIMATE' });

    const play = (text: string) =>
      dispatcher.dispatchMessage({
        senderPhone: maxUser,
        senderName: 'MaxGamer',
        messageText: text,
      });

    await play('!suit batu');
    expect(sim.outbound.at(-1)?.text).toContain('Kamu: *batu*');

    await play('!tictactoe');
    await play('!ttt 5');
    expect(sim.outbound.at(-1)?.text).toContain('❌');

    await play('!akinator');
    await play('!aki ya');
    expect(sim.outbound.at(-1)?.text).toContain('Pertanyaan #2');

    await play('!sambungkata');
    expect(sim.outbound.at(-1)?.text).toContain('Sambung Kata');

    await play('!ulartangga roll');
    expect(sim.outbound.at(-1)?.text).toContain('Dadu:');

    await play('!uno');
    expect(sim.outbound.at(-1)?.text).toContain('Kartu Atas:');

    await play('!undercover start');
    expect(sim.outbound.at(-1)?.text).toContain('Undercover Dimulai');

    await play('!werewolf start');
    expect(sim.outbound.at(-1)?.text).toContain('Werewolf Tiba');
  });

  it('detects all Virtex attack vectors without false positives and enforces !antivirtex in Baileys groups', async () => {
    // 1. Safe normal Indonesian chat with accents/emojis -> must NOT trigger
    expect(
      detectVirtexPayload(
        { conversation: 'Halo guys! Apa kabar? 🎉🔥 Café hari ini seru banget yaa 😊' },
        'Halo guys! Apa kabar? 🎉🔥 Café hari ini seru banget yaa 😊',
        null,
      ).detected,
    ).toBe(false);

    // 2. Text > 3500 chars
    expect(detectVirtexPayload(null, 'A'.repeat(3501), null)).toMatchObject({
      detected: true,
    });

    // 3. UTF-8 byte bomb > 12KB even if under 3500 chars (3200 x 4-byte emoji = 12800 bytes)
    expect(detectVirtexPayload(null, '🔥'.repeat(3200), null)).toMatchObject({
      detected: true,
    });

    // 4. Invisible / Zero-Width / BiDi flood (>= 45)
    expect(detectVirtexPayload(null, `\u200B\u202E`.repeat(25), null)).toMatchObject({
      detected: true,
    });

    // 5. Zalgo / Combining marks (>= 6 consecutive or >= 80 total)
    expect(detectVirtexPayload(null, `h${'\u0301\u0302\u0303'.repeat(3)}alo`, null)).toMatchObject({
      detected: true,
    });

    // 6. Blank newline flood (>= 120 lines)
    expect(detectVirtexPayload(null, '\n'.repeat(125), null)).toMatchObject({
      detected: true,
    });

    // 7. Massive mentions (>= 50)
    const manyMentions = Array.from({ length: 50 }, (_, i) => `628111000${i}@s.whatsapp.net`);
    expect(
      detectVirtexPayload(null, 'cek', { mentionedJid: manyMentions }),
    ).toMatchObject({ detected: true });

    // 8. Non-text structural bombs: vCard array, oversized doc filename, oversized poll, oversized interactive
    const contacts = Array.from({ length: 12 }, (_, i) => ({ vcard: `BEGIN:VCARD\nN:${i}` }));
    expect(detectVirtexPayload({ contactsArrayMessage: { contacts } }, '', null)).toMatchObject({
      detected: true,
    });
    expect(
      detectVirtexPayload({ contactMessage: { vcard: 'X'.repeat(4001) } }, '', null),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload({ documentMessage: { fileName: `${'x'.repeat(265)}.pdf` } }, '', null),
    ).toMatchObject({ detected: true });
    const pollOptions = Array.from({ length: 16 }, (_, i) => ({ optionName: `Opt ${i}` }));
    expect(
      detectVirtexPayload(
        { pollCreationMessage: { name: 'Vote', options: pollOptions } },
        '',
        null,
      ),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        { listMessage: { title: 'Big', description: 'D'.repeat(26000) } },
        '',
        null,
      ),
    ).toMatchObject({ detected: true });

    // 9. End-to-end BaileysAdapter enforcement when !antivirtex on
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const baileysAdapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    Object.assign(baileysAdapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antivirtex on',
      adapterOverride: baileysAdapter,
      baileysSocket: socket,
    });

    const internalAdapter = baileysAdapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
    };

    // Member sends invisible BiDi flood in group -> deleted + warned
    await internalAdapter.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'virtex_msg_1',
          fromMe: false,
          participant: '6285711223344@s.whatsapp.net',
        },
        pushName: 'Attacker',
        message: { conversation: `\u200B\u202E`.repeat(30) },
      },
      'notify',
    );

    const deletedCall = sendMessage.mock.calls.some(
      (c) => c[0] === gid && Boolean((c[1] as { delete?: unknown })?.delete),
    );
    const warnedCall = sendMessage.mock.calls.some(
      (c) =>
        c[0] === gid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Pesan Virtex terdeteksi'),
    );
    expect(deletedCall).toBe(true);
    expect(warnedCall).toBe(true);
  });
});
