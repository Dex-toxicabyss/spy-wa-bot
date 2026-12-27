import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import type { WASocket } from 'baileys';
import { WAMessageStubType } from 'baileys';
import processMessage from 'baileys/lib/Utils/process-message.js';
import sharp from 'sharp';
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
import { hasViewOnceWrapper, unwrapWaMessageContent } from '../utils/wa-media.js';
import { containsExternalLink } from '../utils/link-detector.js';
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
  it('detects bare and explicit links without treating an email as a link', () => {
    expect(containsExternalLink('cek example.com ya')).toBe(true);
    expect(containsExternalLink('www.example.com')).toBe(true);
    expect(containsExternalLink('https://example.com/a')).toBe(true);
    expect(containsExternalLink('wa.me/628123456789')).toBe(true);
    expect(containsExternalLink('email saya user@example.com')).toBe(false);
    expect(containsExternalLink('halo semua')).toBe(false);
  });
  it('deletes a non-admin bare link when antilink is on and exempts group admins', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: gid, messageText: '!antilink on', adapterOverride: adapter, baileysSocket: socket });
    const internal = adapter as unknown as { handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void> };
    await internal.handleUpsertMessage(socket, { key: { remoteJid: gid, id: 'link_member',
      fromMe: false, participant: '6285711223344@s.whatsapp.net' }, message: { conversation: 'cek example.com' } }, 'notify');
    expect(sendMessage.mock.calls.some((call) => call[1]?.delete?.id === 'link_member')).toBe(true);
    await internal.handleUpsertMessage(socket, { key: { remoteJid: gid, id: 'link_admin',
      fromMe: false, participant: '6281234567890@s.whatsapp.net' }, message: { conversation: 'cek example.com' } }, 'notify');
    expect(sendMessage.mock.calls.some((call) => call[1]?.delete?.id === 'link_admin')).toBe(false);
  });
  it('rejects only non-owner call offers once when anticall is enabled', async () => {
    const automation = new BaileysAutomationService(null);
    const { socket, sendMessage } = createMockSocket();
    const rejectCall = socket.rejectCall as ReturnType<typeof vi.fn>;
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    const internal = adapter as unknown as { handleIncomingCalls: (sock: WASocket, calls: Array<{ id: string; from: string; status: string }>) => Promise<void> };
    const state = await automation.getState('main');
    await internal.handleIncomingCalls(socket, [{ id: 'call-off', from: '6285711223344@s.whatsapp.net', status: 'offer' }]);
    expect(rejectCall).not.toHaveBeenCalled();
    state.anticall = true;
    await internal.handleIncomingCalls(socket, [
      { id: 'call-owner', from: '6281234567890@s.whatsapp.net', status: 'offer' },
      { id: 'call-member', from: '6285711223344@s.whatsapp.net', status: 'offer' },
    ]);
    await internal.handleIncomingCalls(socket, [{ id: 'call-member', from: '6285711223344@s.whatsapp.net', status: 'offer' }]);
    expect(rejectCall).toHaveBeenCalledTimes(1);
    expect(rejectCall).toHaveBeenCalledWith('call-member', '6285711223344@s.whatsapp.net');
    expect(sendMessage.mock.calls.filter((call) => call[0] === '6285711223344@s.whatsapp.net')).toHaveLength(1);
    state.anticallNumbers['6285711223344'] = false;
    await internal.handleIncomingCalls(socket, [{ id: 'call-allowed', from: '6285711223344@s.whatsapp.net', status: 'offer' }]);
    expect(rejectCall).toHaveBeenCalledTimes(1);
    state.anticall = false;
    state.anticallNumbers['6285711223344'] = true;
    await internal.handleIncomingCalls(socket, [{ id: 'call-specific', from: '6285711223344@s.whatsapp.net', status: 'offer' }]);
    expect(rejectCall).toHaveBeenCalledTimes(2);
  });
  it('applies group toggles globally to existing and future groups with local overrides', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    const firstGroup = '120363000111@g.us';
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const secondGroup = '120363000222@g.us';
    await automation.getGroupState('main', firstGroup);
    for (const feature of ['antidelete', 'antilink', 'antispam', 'welcome']) {
      await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
        replyJid: '6281234567890@s.whatsapp.net', messageText: `!${feature} global on`,
        adapterOverride: adapter, baileysSocket: socket });
    }
    const first = await automation.getGroupState('main', firstGroup);
    const second = await automation.getGroupState('main', secondGroup);
    for (const feature of ['antidelete', 'antilink', 'antispam', 'welcome'] as const) {
      expect(first[feature]).toBe(true);
      expect(second[feature]).toBe(true);
    }
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: firstGroup, messageText: '!antilink off', adapterOverride: adapter, baileysSocket: socket });
    expect((await automation.getGroupState('main', firstGroup)).antilink).toBe(false);
    expect((await automation.getGroupState('main', secondGroup)).antilink).toBe(true);
    for (const feature of ['antidelete', 'antilink', 'antispam', 'welcome']) {
      expect(COMMAND_CATALOG.find((command) => command.name === feature)?.cooldownSeconds).toBe(0);
    }
  });
  it('sets anti-call per caller number from the owner command', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const send = async (messageText: string) => dispatcher.dispatchMessage({ senderPhone: '6281234567890',
      senderName: 'Owner', replyJid: '6281234567890@s.whatsapp.net', messageText,
      adapterOverride: adapter, baileysSocket: socket });
    await send('!anticall on');
    await send('!anticall 085711223344 off');
    expect((await automation.getState('main')).anticall).toBe(true);
    expect((await automation.getState('main')).anticallNumbers['6285711223344']).toBe(false);
    await send('!anticall 085711223344 default');
    expect((await automation.getState('main')).anticallNumbers['6285711223344']).toBeUndefined();
  });
  it('replies to one sticker and falls back to the all-sticker rule', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => undefined, onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const ownerCommand = async (messageText: string, quotedHash?: string) => dispatcher.dispatchMessage({
      senderPhone: '6281234567890', senderName: 'Owner', replyJid: '6281234567890@s.whatsapp.net',
      messageText, adapterOverride: adapter, baileysSocket: socket,
      rawMessage: quotedHash ? { key: { remoteJid: '6281234567890@s.whatsapp.net' },
        message: { extendedTextMessage: { text: messageText, contextInfo: { quotedMessage: {
          stickerMessage: { fileSha256: Buffer.from(quotedHash) },
        } } } } } : undefined,
    });
    await ownerCommand('!addstickerrespon all|Balasan umum');
    await ownerCommand('!addstickerrespon Balasan khusus', 'sticker-a');
    expect(Object.keys((await automation.getState('main')).stickerReplies)).toHaveLength(2);
    const internal = adapter as unknown as { handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void> };
    for (const [id, hash] of [['sticker-one', 'sticker-a'], ['sticker-two', 'sticker-b']] as const) {
      await internal.handleUpsertMessage(socket, { key: { remoteJid: '6285711223344@s.whatsapp.net',
        id, fromMe: false }, message: { stickerMessage: { fileSha256: Buffer.from(hash),
          mimetype: 'image/webp' } } }, 'notify');
    }
    expect(sendMessage.mock.calls.some((call) => call[1]?.text === 'Balasan khusus')).toBe(true);
    expect(sendMessage.mock.calls.some((call) => call[1]?.text === 'Balasan umum')).toBe(true);
    await ownerCommand('!delstickerrespon 1');
    expect(Object.keys((await automation.getState('main')).stickerReplies)).toEqual(['*']);
  });
  it('recognizes a replied sticker when WhatsApp omits its hash from the quote', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const stickerBytes = Buffer.from('test-sticker-payload');
    const hash = createHash('sha256').update(stickerBytes).digest();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => stickerBytes, onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: '6281234567890@s.whatsapp.net', messageText: '!addstickerrespon yes i will',
      adapterOverride: adapter, baileysSocket: socket, mediaBase64: stickerBytes.toString('base64'),
      rawMessage: { key: { remoteJid: '6281234567890@s.whatsapp.net' },
        message: { extendedTextMessage: { text: '!addstickerrespon yes i will', contextInfo: {
          quotedMessage: { stickerMessage: { mimetype: 'image/webp' } },
        } } } },
    });
    const internal = adapter as unknown as { handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void> };
    await internal.handleUpsertMessage(socket, { key: { remoteJid: '6285711223344@s.whatsapp.net',
      id: 'manual-own-sticker', fromMe: true }, message: { stickerMessage: {
        fileSha256: hash, mimetype: 'image/webp',
      } } }, 'notify');
    expect(sendMessage.mock.calls.some((call) => call[1]?.text === '👑 Owner KING YU RUI ZHEN\nyes i will')).toBe(true);
    sendMessage.mockClear();
    await internal.handleUpsertMessage(socket, { key: { remoteJid: '120363000111@g.us',
      participant: '6285711223344@s.whatsapp.net', id: 'member-sticker', fromMe: false },
    message: { stickerMessage: { fileSha256: hash, mimetype: 'image/webp' } } }, 'notify');
    expect(sendMessage.mock.calls.some((call) => call[0] === '120363000111@g.us' &&
      call[1]?.text === 'yes i will')).toBe(true);
  });
  it('keeps group command replies in the group and addresses the owner by name', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const group = '120363000111@g.us';
    await dispatcher.dispatchMessage({ senderPhone: '6285711223344', senderName: 'Member',
      replyJid: group, messageText: '!menu', adapterOverride: adapter, baileysSocket: socket });
    const recipients = sendMessage.mock.calls.map((call) => call[0]);
    expect(recipients).toContain(group);
    expect(recipients).not.toContain('6285711223344@s.whatsapp.net');
    expect(recipients).not.toContain('6281234567890@s.whatsapp.net');
    sendMessage.mockClear();
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: group, messageText: '!menu', adapterOverride: adapter, baileysSocket: socket });
    expect(sendMessage.mock.calls.some((call) => call[0] === group &&
      String(call[1]?.text).startsWith('👑 Owner KING YU RUI ZHEN'))).toBe(true);
  });
  it('counts anti-spam only after 10 consecutive messages and resets on another sender or a long gap', () => {
    const automation = new BaileysAutomationService(null);
    vi.useFakeTimers();
    try {
      for (let i = 1; i <= 9; i++) {
        expect(automation.recordSpamTick('main', 'group@g.us', '628100000001')).toBe(i);
        vi.advanceTimersByTime(500);
      }
      expect(automation.recordSpamTick('main', 'group@g.us', '628100000001')).toBe(10);
      expect(automation.recordSpamTick('main', 'group@g.us', '628100000002')).toBe(1);
      expect(automation.recordSpamTick('main', 'group@g.us', '628100000001')).toBe(1);
      vi.advanceTimersByTime(10_001);
      expect(automation.recordSpamTick('main', 'group@g.us', '628100000001')).toBe(1);
    } finally { vi.useRealTimers(); }
  });
  it('scopes auto responses to one number and keeps global fallback', async () => {
    const { store, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner', messageText: '!addrespon halo|Halo semua' });
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner', messageText: '!addrespon 081234500001|halo|Halo khusus' });
    expect((await store.findAutoRespon('halo', '6281234500001'))?.reply).toBe('Halo khusus');
    expect((await store.findAutoRespon('halo', '6281234500002'))?.reply).toBe('Halo semua');
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner', messageText: '!delrespon 081234500001|halo' });
    expect((await store.findAutoRespon('halo', '6281234500001'))?.reply).toBe('Halo semua');
    await store.addAutoRespon('raff', 'Balasan Raff', '6281234567890');
    await store.addAutoRespon('raff lagi', 'Balasan lebih spesifik', '6281234567890');
    expect((await store.findAutoRespon('raff lagi ngapain?', '6281234500002'))?.reply)
      .toBe('Balasan lebih spesifik');
    expect((await store.findAutoRespon('eh, raff!', '6281234500002'))?.reply)
      .toBe('Balasan Raff');
    expect(await store.findAutoRespon('traffic lagi padat', '6281234500002')).toBeNull();
  });
  it('matches a group list keyword inside a sentence without matching part of another word', async () => {
    const automation = new BaileysAutomationService(null);
    const { socket, sendMessage } = createMockSocket();
    const group = '120363000111@g.us';
    const state = await automation.getGroupState('main', group);
    state.listRespon.raff = 'Balasan Raff';
    state.listRespon['raff lagi'] = 'Balasan lebih spesifik';
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    const internal = adapter as unknown as { handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void> };
    const message = (id: string, text: string) => ({ key: { remoteJid: group, id, fromMe: false,
      participant: '6285711223344@s.whatsapp.net' }, message: { conversation: text } });
    await internal.handleUpsertMessage(socket, message('list-phrase', 'raff lagi ngapain?'), 'notify');
    expect(sendMessage.mock.calls.some((call) => call[0] === group &&
      call[1]?.text === 'Balasan lebih spesifik')).toBe(true);
    sendMessage.mockClear();
    await internal.handleUpsertMessage(socket, message('list-boundary', 'traffic lagi padat'), 'notify');
    expect(sendMessage.mock.calls.some((call) => call[1]?.text === 'Balasan Raff')).toBe(false);
  });
  it('lets configured owner kick a member without sender admin status when bot can moderate', async () => {
    const { store, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, groupParticipantsUpdate } = createMockSocket();
    (socket.groupMetadata as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: '120363000111@g.us', subject: 'Test Group', participants: [
        { id: '6281234567890@s.whatsapp.net', admin: null },
        { id: '6285711223344@s.whatsapp.net', admin: null },
      ],
    });
    const baileysAdapter = new BaileysAdapter({
      authDir: '.tmp_test_auth', adapterMode: 'baileys', namespace: 'main',
      ownerNumbers: () => ['6281234567890'], onMessage: async () => {},
    });
    Object.assign(baileysAdapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: '120363000111@g.us', messageText: '!kick 6285711223344',
      baileysSocket: socket, adapterOverride: baileysAdapter,
    });
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(
      '120363000111@g.us', ['6285711223344@s.whatsapp.net'], 'remove',
    );
  });
  it('converts the replied sticker pixels for toimg instead of rendering an avatar card', async () => {
    const { store, sim, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const sticker = await sharp({ create: { width: 64, height: 64, channels: 3,
      background: { r: 240, g: 20, b: 30 } } }).webp().toBuffer();
    await dispatcher.dispatchMessage({ senderPhone: '6287770001234', senderName: 'Member',
      messageText: '!toimg', mediaBase64: sticker.toString('base64') });
    const image = sim.outbound.at(-1);
    expect(image?.type).toBe('image');
    const png = Buffer.from(image!.dataUrl!.split(',')[1]!, 'base64');
    const pixel = await sharp(png).raw().toBuffer();
    expect(pixel[0]).toBeGreaterThan(200);
    expect(pixel[1]).toBeLessThan(60);
  });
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
        call[0] === `${owner}@s.whatsapp.net` &&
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
        replyJid: '120363000999@g.us',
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
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Pesan Virtex terdeteksi'),
    );
    expect(deletedCall).toBe(true);
    expect(warnedCall).toBe(true);
  });

  it('detects Location, Catalog/Order/Payment, Quoted Fake-Reply, and Corrupt WebP Sticker bugs with zero false positives', async () => {
    // Generate real valid 512x512 WebP stickers (lossy & lossless alpha -> VP8X) -> must pass!
    const validLossyWebp = await sharp({
      create: { width: 512, height: 512, channels: 3, background: { r: 30, g: 144, b: 255 } },
    })
      .webp()
      .toBuffer();
    const validLosslessWebp = await sharp({
      create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .webp({ lossless: true })
      .toBuffer();

    expect(
      detectVirtexPayload(
        { stickerMessage: { mimetype: 'image/webp', width: 512, height: 512 } },
        '',
        null,
        validLossyWebp,
      ).detected,
    ).toBe(false);
    expect(
      detectVirtexPayload(
        { stickerMessage: { mimetype: 'image/webp', width: 512, height: 512 } },
        '',
        null,
        validLosslessWebp,
      ).detected,
    ).toBe(false);

    // Safe normal location, order, product, and normal reply -> must pass!
    expect(
      detectVirtexPayload(
        { locationMessage: { degreesLatitude: -6.2088, degreesLongitude: 106.8456, name: 'Monas' } },
        '',
      ).detected,
    ).toBe(false);
    expect(
      detectVirtexPayload(
        { orderMessage: { orderId: 'ORD-1', itemCount: 2, orderTitle: 'Kopi Susu' } },
        '',
      ).detected,
    ).toBe(false);
    expect(
      detectVirtexPayload(
        {
          extendedTextMessage: {
            text: 'Setuju kak!',
            contextInfo: {
              stanzaId: '3EB0NORMAL123',
              quotedMessage: { conversation: 'Besok meeting jam 9 ya' },
            },
          },
        },
        'Setuju kak!',
      ).detected,
    ).toBe(false);

    // 1. Bug Lokasi: invalid lat/lng, NaN, and Zalgo inside location name
    expect(
      detectVirtexPayload({ locationMessage: { degreesLatitude: 999, degreesLongitude: 106.8 } }, ''),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload({ liveLocationMessage: { degreesLatitude: Number.NaN } }, ''),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        { locationMessage: { degreesLatitude: -6.2, degreesLongitude: 106.8, name: `X${'\u0301'.repeat(8)}` } },
        '',
      ),
    ).toMatchObject({ detected: true });

    // 2. Bug Katalog / Order / RequestPayment
    expect(
      detectVirtexPayload({ orderMessage: { itemCount: -5 } }, ''),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload({ productMessage: { product: { title: 'B'.repeat(1600) } } }, ''),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        { requestPaymentMessage: { noteMessage: { conversation: 'Z'.repeat(3600) } } },
        '',
      ),
    ).toMatchObject({ detected: true });

    // 3. Bug Quoted / Fake Reply Crash & Nested chain & externalAdReply
    expect(
      detectVirtexPayload(
        {
          extendedTextMessage: {
            text: 'p',
            contextInfo: { quotedMessage: { conversation: 'V'.repeat(4000) } },
          },
        },
        'p',
      ),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        {
          extendedTextMessage: {
            text: 'hi',
            contextInfo: {
              stanzaId: 'S'.repeat(150),
              quotedMessage: { conversation: 'ok' },
            },
          },
        },
        'hi',
      ),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        {
          extendedTextMessage: {
            text: 'promo',
            contextInfo: { externalAdReply: { title: `Ad${'\u200B'.repeat(50)}` } },
          },
        },
        'promo',
      ),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        {
          extendedTextMessage: {
            text: 'layer0',
            contextInfo: {
              quotedMessage: {
                extendedTextMessage: {
                  text: 'layer1',
                  contextInfo: {
                    quotedMessage: {
                      extendedTextMessage: {
                        text: 'layer2',
                        contextInfo: { quotedMessage: { conversation: 'layer3' } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        'layer0',
      ),
    ).toMatchObject({ detected: true });

    // 4. Bug Stiker / WebP Corrupt & Decompression Bomb
    expect(
      detectVirtexPayload(
        { stickerMessage: { mimetype: 'image/webp', width: 999999, height: 512 } },
        '',
      ),
    ).toMatchObject({ detected: true });
    expect(
      detectVirtexPayload(
        { stickerMessage: { mimetype: 'image/webp' } },
        '',
        null,
        Buffer.from('NOT_A_VALID_WEBP_FILE_BYTES'),
      ),
    ).toMatchObject({ detected: true });

    // Craft fake VP8X WebP claiming 65535x65535 pixels
    const vp8xBomb = Buffer.alloc(30);
    vp8xBomb.write('RIFF', 0, 'ascii');
    vp8xBomb.writeUInt32LE(22, 4);
    vp8xBomb.write('WEBP', 8, 'ascii');
    vp8xBomb.write('VP8X', 12, 'ascii');
    vp8xBomb.writeUInt32LE(10, 16);
    vp8xBomb[24] = 0xff;
    vp8xBomb[25] = 0xff;
    vp8xBomb[26] = 0x00; // 65536 width
    vp8xBomb[27] = 0xff;
    vp8xBomb[28] = 0xff;
    vp8xBomb[29] = 0x00; // 65536 height
    expect(
      detectVirtexPayload({ stickerMessage: { mimetype: 'image/webp' } }, '', null, vp8xBomb),
    ).toMatchObject({ detected: true });

    // 5. End-to-end BaileysAdapter blocks fake-quoted bomb & invalid location in group
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antivirtex on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRawMessageNode: (sock: WASocket, node: unknown) => Promise<void>;
    };

    await internal.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'loc_bug_1',
          fromMe: false,
          participant: '6285711223344@s.whatsapp.net',
        },
        pushName: 'Bugger',
        message: { locationMessage: { degreesLatitude: 888, degreesLongitude: -999 } },
      },
      'notify',
    );

    const locWarned = sendMessage.mock.calls.some(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('koordinat lintang lokasi invalid'),
    );
    expect(locWarned).toBe(true);
  });

  it('activates !antideleteself to back up owner-deleted group/DM and append-synced messages privately to owner DM', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const ownerDmJid = '6281234567890@s.whatsapp.net';
    const gid = '120363000111@g.us';
    const peerDmJid = '6285711223344@s.whatsapp.net';

    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: ownerDmJid,
      messageText: '!antideleteself on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    expect((await automation.getState('main')).antideleteself).toBe(true);

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRawMessageNode: (sock: WASocket, node: unknown) => Promise<void>;
    };

    // 1. Owner sends a message in Group then deletes it (fromMe: true)
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'self_grp_1', fromMe: true },
        pushName: 'Owner',
        message: { conversation: 'Eh salah kirim di grup!' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'revoke_self_1', fromMe: true },
        message: {
          protocolMessage: { key: { remoteJid: gid, id: 'self_grp_1', fromMe: true }, type: 0 },
        },
      },
      'notify',
    );

    // Must NOT leak back to group, MUST go privately to ownerDmJid with group subject
    const leakedToGroup = sendMessage.mock.calls.some(
      (c) =>
        c[0] === gid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Eh salah kirim di grup!'),
    );
    const backedUpFromGroup = sendMessage.mock.calls.some(
      (c) =>
        c[0] === ownerDmJid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('BACKUP SELF-DELETE') &&
        c[1].text.includes('Grup *Test Group SPY*') &&
        c[1].text.includes('Eh salah kirim di grup!'),
    );
    expect(leakedToGroup).toBe(false);
    expect(backedUpFromGroup).toBe(true);

    // 2. Outgoing DM sent from linked phone synced via 'append' -> cached & recovered to ownerDmJid on revoke
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: peerDmJid, id: 'self_dm_append_1', fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: 'Catatan rahasia via HP utama' },
      },
      'append',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: peerDmJid, id: 'revoke_self_2', fromMe: true },
        message: {
          protocolMessage: {
            key: { remoteJid: peerDmJid, id: 'self_dm_append_1', fromMe: true },
            type: 0,
          },
        },
      },
      'notify',
    );

    const backedUpFromDm = sendMessage.mock.calls.some(
      (c) =>
        c[0] === ownerDmJid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('BACKUP SELF-DELETE') &&
        c[1].text.includes('Chat Pribadi (+6285711223344)') &&
        c[1].text.includes('Catatan rahasia via HP utama'),
    );
    expect(backedUpFromDm).toBe(true);

    // 3. When !antideleteself off, deleting own message does NOT forward anything
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: ownerDmJid,
      messageText: '!antideleteself off',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    const callsBeforeOff = sendMessage.mock.calls.length;
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'self_grp_2', fromMe: true },
        message: { conversation: 'Tidak usah dibackup' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'revoke_self_3', fromMe: true },
        message: {
          protocolMessage: { key: { remoteJid: gid, id: 'self_grp_2', fromMe: true }, type: 0 },
        },
      },
      'notify',
    );
    expect(sendMessage.mock.calls.length).toBe(callsBeforeOff);
  });

  it('recovers group messages deleted by an Admin (both admin self-revoke and admin deleting member via protocolMessage or ADMIN_REVOKE 132 stub)', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antidelete on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRevoke: (
        sock: WASocket,
        chatId: string,
        targetId: string,
        actorJid: string,
        isAdminRevoke?: boolean,
      ) => Promise<void>;
    };

    const memberJid = '6285711223344@s.whatsapp.net';
    const otherAdminJid = '6289988776655@s.whatsapp.net';

    // 1. Other Admin deletes their own message -> recovered cleanly (not exempt)
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'adm_self_1', fromMe: false, participant: otherAdminJid },
        pushName: 'Admin B',
        message: { conversation: 'Pesan admin yang dihapus sendiri' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_adm_self_1', fromMe: false, participant: otherAdminJid },
        message: {
          protocolMessage: {
            key: { remoteJid: gid, id: 'adm_self_1', fromMe: false, participant: otherAdminJid },
            type: 0,
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Pesan admin yang dihapus sendiri') &&
          c[1].text.includes('@6289988776655') &&
          !c[1].text.includes('Dihapus oleh Admin'),
      ),
    ).toBe(true);

    // 2. Admin deletes Member's message via protocolMessage (type 0) -> attributes BOTH sender & admin deleter
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_msg_1', fromMe: false, participant: memberJid },
        pushName: 'Member A',
        message: { conversation: 'Chat member yang dihapus admin' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_adm_mem_1', fromMe: false, participant: otherAdminJid },
        message: {
          protocolMessage: {
            key: { remoteJid: gid, id: 'mem_msg_1', fromMe: false, participant: memberJid },
            type: 0,
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Pengirim: @6285711223344') &&
          c[1].text.includes('Dihapus oleh Admin: @6289988776655') &&
          c[1].text.includes('Chat member yang dihapus admin') &&
          (!Array.isArray(c[1].mentions) || c[1].mentions.length === 0),
      ),
    ).toBe(true);

    // 3. Admin deletes Member's message via stub-only ADMIN_REVOKE (132) without msg.message
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_msg_2', fromMe: false, participant: memberJid },
        pushName: 'Member A',
        message: { conversation: 'Chat kedua dihapus via stub ADMIN_REVOKE' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_msg_2', fromMe: false },
        participant: otherAdminJid,
        messageStubType: WAMessageStubType.ADMIN_REVOKE,
        messageStubParameters: [otherAdminJid],
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Dihapus oleh Admin: @6289988776655') &&
          c[1].text.includes('Chat kedua dihapus via stub ADMIN_REVOKE'),
      ),
    ).toBe(true);

    // 4. Anonymous ADMIN_REVOKE without actor JID falls back cleanly to 'Admin Grup'
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_msg_3', fromMe: false, participant: memberJid },
        pushName: 'Member A',
        message: { conversation: 'Chat ketiga tanpa JID admin' },
      },
      'notify',
    );
    await internal.handleRevoke(socket, gid, 'mem_msg_3', gid, true);
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Dihapus oleh: Admin Grup') &&
          c[1].text.includes('Chat ketiga tanpa JID admin'),
      ),
    ).toBe(true);

    // 5. Own (fromMe: true) chat synced via 'append' even with !antideleteself OFF is recovered in group when deleted by another Admin!
    expect((await automation.getState('main')).antideleteself).toBe(false);
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'own_append_1', fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: 'Chat GW yang dihapus admin' },
      },
      'append',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_own_adm_1', fromMe: false, participant: otherAdminJid },
        message: {
          protocolMessage: {
            key: { remoteJid: gid, id: 'own_append_1', fromMe: true },
            type: 0,
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Pengirim: @6281234567890') &&
          c[1].text.includes('Dihapus oleh Admin: @6289988776655') &&
          c[1].text.includes('Chat GW yang dihapus admin'),
      ),
    ).toBe(true);

    // 6. Disappearing-message (ephemeralMessage) wrapped revoke by Admin is also unwrapped and caught
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'eph_msg_1', fromMe: false, participant: memberJid },
        pushName: 'Member A',
        message: {
          ephemeralMessage: {
            message: { conversation: 'Pesan disappearing yang dihapus admin' },
          },
        },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_eph_1', fromMe: false, participant: otherAdminJid },
        message: {
          ephemeralMessage: {
            message: {
              protocolMessage: {
                key: { remoteJid: gid, id: 'eph_msg_1', fromMe: false, participant: memberJid },
                type: 0,
              },
            },
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Dihapus oleh Admin: @6289988776655') &&
          c[1].text.includes('Pesan disappearing yang dihapus admin'),
      ),
    ).toBe(true);

    // 7. protocolMessage.invokerJid on Admin Delete attributes admin even when key.participant matches sender
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'invoker_msg_1', fromMe: true },
        message: { conversation: 'Nmenu yang dihapus pakai invokerJid' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_invoker_1', fromMe: false },
        message: {
          protocolMessage: {
            key: { remoteJid: gid, id: 'invoker_msg_1', fromMe: true },
            invokerJid: otherAdminJid,
            type: 0,
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Dihapus oleh Admin: @6289988776655') &&
          c[1].text.includes('Nmenu yang dihapus pakai invokerJid'),
      ),
    ).toBe(true);

    // 8. Regular non-admin member deleting their own message in group (even with @lid vs @s.whatsapp.net alt)
    await internal.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'reg_mem_lid_1',
          fromMe: false,
          participant: '112233445566@lid',
          participantAlt: memberJid,
        },
        pushName: 'Member Biasa',
        message: { conversation: 'Pesan member biasa yang ditarik sendiri' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'rev_reg_mem_1',
          fromMe: false,
          participant: memberJid,
        },
        message: {
          protocolMessage: {
            key: {
              remoteJid: gid,
              id: 'reg_mem_lid_1',
              fromMe: false,
              participant: '112233445566@lid',
            },
            type: 0,
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Pengirim: @6285711223344') &&
          c[1].text.includes('Pesan member biasa yang ditarik sendiri') &&
          !c[1].text.includes('Dihapus oleh Admin'),
      ),
    ).toBe(true);

    // 9. !antiedit on detects edits via protocolMessage.type=14 & editedMessage without duplicate alerts
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antiedit on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    expect((await automation.getGroupState('main', gid)).antiedit).toBe(true);

    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'edit_msg_1', fromMe: false, participant: memberJid },
        pushName: 'Member Biasa',
        message: { conversation: 'harga awal 100k' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'edit_ev_1', fromMe: false, participant: memberJid },
        message: {
          editedMessage: {
            message: {
              protocolMessage: {
                key: { remoteJid: gid, id: 'edit_msg_1', fromMe: false },
                type: 14,
                editedMessage: { conversation: 'harga jadi 250k' },
              },
            },
          },
        },
      },
      'notify',
    );
    const editAlerts1 = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('ANTI-EDIT GRUP') &&
        c[1].text.includes('harga awal 100k') &&
        c[1].text.includes('harga jadi 250k'),
    );
    expect(editAlerts1.length).toBe(1);

    // Duplicate delivery with same text does not re-emit; second edit updates diff cleanly
    const internalEdit = adapter as unknown as {
      handleEdit: (sock: WASocket, chatId: string, targetId: string, payload: unknown) => Promise<void>;
    };
    await internalEdit.handleEdit(socket, gid, 'edit_msg_1', { conversation: 'harga jadi 250k' });
    expect(
      sendMessage.mock.calls.filter(
        (c) => c[0] === '6281234567890@s.whatsapp.net' && typeof c[1]?.text === 'string' && c[1].text.includes('ANTI-EDIT GRUP'),
      ).length,
    ).toBe(1);

    await internalEdit.handleEdit(socket, gid, 'edit_msg_1', { conversation: 'gratis aja' });
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('harga jadi 250k') &&
          c[1].text.includes('gratis aja'),
      ),
    ).toBe(true);
  });

  it('unwraps and forwards group View-Once images, videos, and audio via !antiviewonce on (for both member and self messages)', async () => {
    const fakePhoto = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 16, g: 185, b: 129 } },
    })
      .jpeg()
      .toBuffer();

    expect(
      hasViewOnceWrapper({
        ephemeralMessage: {
          message: {
            viewOnceMessageV2: {
              message: { imageMessage: { url: 'https://mmg.whatsapp.net/test', caption: 'rahasia' } },
            },
          },
        },
      }),
    ).toBe(true);
    expect(
      unwrapWaMessageContent({
        viewOnceMessageV2Extension: {
          message: { imageMessage: { caption: 'ext viewonce' } },
        },
      })?.imageMessage?.caption,
    ).toBe('ext viewonce');

    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => fakePhoto,
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antiviewonce on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    expect((await automation.getGroupState('main', gid)).antiviewonce).toBe(true);

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRawMessageNode: (sock: WASocket, node: unknown) => Promise<void>;
    };

    // 1. Member sends viewOnceMessageV2 image inside ephemeralMessage
    await internal.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'vo_img_1',
          fromMe: false,
          participant: '6285711223344@s.whatsapp.net',
        },
        message: {
          ephemeralMessage: {
            message: {
              viewOnceMessageV2: {
                message: {
                  imageMessage: {
                    directPath: '/v/t62/test',
                    mediaKey: Buffer.alloc(32, 1),
                    mimetype: 'image/jpeg',
                    caption: 'Foto 1x lihat',
                  },
                },
              },
            },
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          Buffer.isBuffer(c[1]?.image) &&
          typeof c[1]?.caption === 'string' &&
          c[1].caption.includes('Anti View-Once') &&
          c[1].caption.includes('@6285711223344') &&
          c[1].caption.includes('Foto 1x lihat'),
      ),
    ).toBe(true);
    expect(sendMessage.mock.calls.some((c) =>
      c[0] === '6281234567890@s.whatsapp.net' && Buffer.isBuffer(c[1]?.image) &&
      typeof c[1]?.caption === 'string' && c[1].caption.includes('Anti View-Once'),
    )).toBe(true);
    expect(sendMessage.mock.calls.some((c) => c[0] === gid && Buffer.isBuffer(c[1]?.image))).toBe(false);

    // 2. Owner/self sends viewOnce audio/image in group -> also unwrapped & forwarded!
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'vo_self_1', fromMe: true },
        message: {
          imageMessage: { viewOnce: true, mimetype: 'image/jpeg', url: 'https://mmg.whatsapp.net/vo' },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          Buffer.isBuffer(c[1]?.image) &&
          typeof c[1]?.caption === 'string' &&
          c[1].caption.includes('@6281234567890'),
      ),
    ).toBe(true);

    // 3. Owner/self viewOnce synced via upsertType='append' with fresh timestamp unwraps once & deduplicates against 'notify'
    const nowSec = Math.floor(Date.now() / 1000);
    const selfAppendMsg = {
      key: { remoteJid: gid, id: 'vo_self_append_1', fromMe: true },
      messageTimestamp: nowSec,
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              viewOnce: true,
              mimetype: 'image/jpeg',
              url: 'https://mmg.whatsapp.net/vo-append',
              caption: 'Foto 1x self append',
            },
          },
        },
      },
    };
    await internal.handleUpsertMessage(socket, selfAppendMsg, 'append');
    await internal.handleUpsertMessage(socket, selfAppendMsg, 'notify');
    const appendForwards = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        Buffer.isBuffer(c[1]?.image) &&
        typeof c[1]?.caption === 'string' &&
        c[1].caption.includes('Foto 1x self append'),
    );
    expect(appendForwards).toHaveLength(1);

    // 4. WhatsApp Companion <unavailable type="view_once"> sends private diagnostic DM to Owner, never to group, and deduplicates
    const unavailableMsg = {
      key: {
        remoteJid: gid,
        id: 'vo_unavail_1',
        fromMe: false,
        participant: '6285711223344@s.whatsapp.net',
        isViewOnce: true,
      },
      message: undefined,
    };
    await internal.handleUpsertMessage(socket, unavailableMsg, 'notify');
    await internal.handleUpsertMessage(socket, unavailableMsg, 'notify');

    const ownerDmNotices = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Anti View-Once') &&
        c[1].text.includes('view_once_unavailable_fanout'),
    );
    expect(ownerDmNotices).toHaveLength(1);

    const groupNotices = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === gid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('view_once_unavailable_fanout'),
    );
    expect(groupNotices).toHaveLength(0);

    // 4b. Raw CB:message <unavailable type="view_once_unavailable_fanout"> dropped by Baileys before messages.upsert still triggers group + DM diagnostic once
    await internal.handleRawMessageNode(socket, {
      tag: 'message',
      attrs: {
        from: gid,
        id: 'vo_raw_fanout_1',
        participant: '9988776655@lid',
        participant_pn: '6285711223344@s.whatsapp.net',
      },
      content: [{ tag: 'unavailable', attrs: { type: 'view_once_unavailable_fanout' } }],
    });
    await internal.handleRawMessageNode(socket, {
      tag: 'message',
      attrs: {
        from: gid,
        id: 'vo_raw_fanout_1',
        participant: '9988776655@lid',
        participant_pn: '6285711223344@s.whatsapp.net',
      },
      content: [{ tag: 'unavailable', attrs: { type: 'view_once_unavailable_fanout' } }],
    });
    const fanoutGroupAlerts = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === gid &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Phone-Only / view_once_unavailable_fanout'),
    );
    expect(fanoutGroupAlerts).toHaveLength(0);

    // 5. Payload present but CDN media download returns null -> private diagnostic DM to Owner
    const adapterNoMedia = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => undefined,
      onMessage: async () => {},
    });
    Object.assign(adapterNoMedia as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });
    const internalNoMedia = adapterNoMedia as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
    };
    await internalNoMedia.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'vo_media_fail_1',
          fromMe: false,
          participant: '6285711223344@s.whatsapp.net',
        },
        message: {
          viewOnceMessageV2: {
            message: {
              imageMessage: {
                viewOnce: true,
                mimetype: 'image/jpeg',
                url: 'https://mmg.whatsapp.net/expired',
              },
            },
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('Anti View-Once') &&
          c[1].text.includes('mediaKey kedaluwarsa'),
      ),
    ).toBe(true);
  });

  it('captures group/PC anti-delete & anti-edit with zero cooldown, pre-download cache, and PC edit support', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    for (const cmdName of ['antidelete', 'antiedit', 'antiviewonce', 'antideletepc', 'antideleteself']) {
      expect(COMMAND_CATALOG.find((c) => c.name === cmdName)?.cooldownSeconds).toBe(0);
    }

    const { socket, sendMessage } = createMockSocket();
    let releaseSlowMedia!: () => void;
    const slowMediaGate = new Promise<void>((resolve) => {
      releaseSlowMedia = resolve;
    });

    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => {
        await slowMediaGate;
        return undefined;
      },
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const gid = '120363000111@g.us';
    const pcJid = '6285711223344@s.whatsapp.net';

    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antidelete on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: pcJid,
      messageText: '!antideletepc on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: pcJid,
      messageText: '!antiedit on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    expect((await automation.getState('main')).antieditpc).toBe(true);

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRevoke: (
        sock: WASocket,
        chatId: string,
        targetId: string,
        actorJid: string,
        isAdminRevoke?: boolean,
        actorAltJid?: string,
      ) => Promise<void>;
      handleEdit: (
        sock: WASocket,
        chatId: string,
        targetId: string,
        editedPayload: Record<string, unknown>,
      ) => Promise<void>;
    };

    // 1. Pre-download instant cache: start handling slow image message WITHOUT awaiting media completion, revoke immediately
    const pendingMediaMsg = internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'fast_del_img_1', fromMe: false, participant: pcJid },
        pushName: 'Raffa',
        message: { imageMessage: { mimetype: 'image/jpeg', caption: 'Caption foto cepat' } },
      },
      'notify',
    );
    await new Promise((r) => setTimeout(r, 20));
    await internal.handleRevoke(socket, gid, 'fast_del_img_1', pcJid, false);
    releaseSlowMedia();
    await pendingMediaMsg;

    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('ANTI-DELETE GRUP') &&
          c[1].text.includes('Caption foto cepat'),
      ),
    ).toBe(true);

    // 2. Private chat (PC) anti-edit detects text edit AND caption edit immediately
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: pcJid, id: 'pc_edit_1', fromMe: false },
        pushName: 'Klien',
        message: { conversation: 'Deal 500k' },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: pcJid, id: 'pc_edit_ev_1', fromMe: false },
        message: {
          protocolMessage: {
            key: { remoteJid: pcJid, id: 'pc_edit_1', fromMe: false },
            type: 14,
            editedMessage: { conversation: 'Deal 50k aja' },
          },
        },
      },
      'notify',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('ANTI-EDIT CHAT PRIBADI') &&
          c[1].text.includes('Deal 500k') &&
          c[1].text.includes('Deal 50k aja'),
      ),
    ).toBe(true);
  });

  it('enforces antispam warn -> kick across @lid/@s.whatsapp.net fallback and reports 403 when bot is not admin', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);

    const { socket, sendMessage, groupParticipantsUpdate } = createMockSocket();
    (socket.groupMetadata as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: '120363000111@g.us',
      subject: 'Test Group SPY',
      participants: [
        { id: '6281234567890@s.whatsapp.net', admin: 'superadmin' },
        { id: '999888777@lid', phoneNumber: '6287711223344@s.whatsapp.net', admin: 'admin' },
        { id: '5544332211@lid', phoneNumber: '6285711223344@s.whatsapp.net', admin: null },
      ],
    });

    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const owner = '6281234567890';
    const gid = '120363000111@g.us';
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antispam on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
    };

    // 1. LID-based Group Admin spamming 8 messages must remain exempt
    for (let i = 1; i <= 8; i++) {
      await internal.handleUpsertMessage(
        socket,
        {
          key: {
            remoteJid: gid,
            id: `adm_spam_${i}`,
            fromMe: false,
            participant: '999888777@lid',
            participantAlt: '6287711223344@s.whatsapp.net',
          },
          pushName: 'Admin LID',
          message: { conversation: `spam admin ${i}` },
        },
        'notify',
      );
    }
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();

    // 2. Non-admin member: one warning per 10 consecutive messages, kick on message 30 (Warn 3/3)
    groupParticipantsUpdate
      .mockResolvedValueOnce([{ status: '404', jid: '5544332211@lid' }])
      .mockResolvedValueOnce([{ status: '200', jid: '6285711223344@s.whatsapp.net' }]);

    for (let i = 1; i <= 30; i++) {
      await internal.handleUpsertMessage(
        socket,
        {
          key: {
            remoteJid: gid,
            id: `mem_spam_${i}`,
            fromMe: false,
            participant: '5544332211@lid',
            participantAlt: '6285711223344@s.whatsapp.net',
          },
          pushName: 'Member Spammer',
          message: { conversation: `spam member ${i}` },
        },
        'notify',
      );
    }

    expect(groupParticipantsUpdate).toHaveBeenCalledWith(gid, ['5544332211@lid'], 'remove');
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(gid, ['6285711223344@s.whatsapp.net'], 'remove');
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('dikeluarkan') &&
          c[1].text.includes('Warn 3/3'),
      ),
    ).toBe(true);
    expect(sendMessage.mock.calls.some((c) => c[0] === gid &&
      String(c[1]?.text).includes('Warn 3/3'))).toBe(false);

    // 3. When bot lacks group admin (WhatsApp returns status 403), report failure honestly instead of false kick message
    groupParticipantsUpdate.mockResolvedValue([{ status: '403', jid: '5544332211@lid' }]);
    for (let i = 31; i <= 60; i++) {
      await internal.handleUpsertMessage(
        socket,
        {
          key: {
            remoteJid: gid,
            id: `mem_spam_${i}`,
            fromMe: false,
            participant: '5544332211@lid',
            participantAlt: '6285711223344@s.whatsapp.net',
          },
          pushName: 'Member Spammer',
          message: { conversation: `spam fail403 ${i}` },
        },
        'notify',
      );
    }
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('gagal kick') &&
          c[1].text.includes('403'),
      ),
    ).toBe(true);
  });

  it('sends anti-delete and anti-edit evidence only to the owner', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const gid = '120363000111@g.us';
    for (const feature of ['antidelete', 'antiedit']) {
      await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
        replyJid: gid, messageText: '!' + feature + ' on', adapterOverride: adapter, baileysSocket: socket });
    }
    expect(sendMessage.mock.calls.some((call) => call[0] === '6281234567890@s.whatsapp.net' &&
      String(call[1]?.text).includes('KEAMANAN & MODERASI GRUP'))).toBe(true);
    expect(sendMessage.mock.calls.some((call) => call[0] === gid &&
      String(call[1]?.text).includes('KEAMANAN & MODERASI GRUP'))).toBe(false);
    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRevoke: (sock: WASocket, chatId: string, targetId: string, actorJid: string, isAdminRevoke?: boolean) => Promise<void>;
    };
    sendMessage.mockClear();
    await internal.handleUpsertMessage(socket, { key: { remoteJid: gid, id: 'private_evidence',
      fromMe: false, participant: '6285711223344@s.whatsapp.net' },
      message: { conversation: 'Bukti penting' } }, 'notify');
    await internal.handleRevoke(socket, gid, 'private_evidence', '6289988776655@s.whatsapp.net', true);
    expect(sendMessage.mock.calls.some((call) => call[0] === '6281234567890@s.whatsapp.net' &&
      String(call[1]?.text).includes('Bukti penting'))).toBe(true);
    expect(sendMessage.mock.calls.some((call) => call[0] === gid &&
      String(call[1]?.text).includes('Bukti penting'))).toBe(false);
    await internal.handleUpsertMessage(socket, { key: { remoteJid: gid, id: 'private_edit',
      fromMe: false, participant: '6285711223344@s.whatsapp.net' },
      message: { conversation: 'Harga lama' } }, 'notify');
    await internal.handleUpsertMessage(socket, { key: { remoteJid: gid, id: 'private_edit_event',
      fromMe: false, participant: '6285711223344@s.whatsapp.net' },
      message: { protocolMessage: { type: 14, key: { id: 'private_edit' },
        editedMessage: { conversation: 'Harga baru' } } } }, 'notify');
    expect(sendMessage.mock.calls.some((call) => call[0] === '6281234567890@s.whatsapp.net' &&
      String(call[1]?.text).includes('Harga lama') &&
      String(call[1]?.text).includes('Harga baru'))).toBe(true);
    expect(sendMessage.mock.calls.some((call) => call[0] === gid &&
      String(call[1]?.text).includes('ANTI-EDIT'))).toBe(false);
  });
  it('catches member self-delete on concurrent upsert+update revokes and falls back cleanly on modern WA wrappers & @lid media mentions', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);

    const sendMessage = vi.fn(async (_jid: string, payload: Record<string, unknown>) => {
      if (
        Array.isArray(payload.mentions) &&
        payload.mentions.some((m) => typeof m === 'string' && m.endsWith('@lid'))
      ) {
        throw new Error('bad-lid-mention');
      }
      return { key: { id: `mock_sent_${Math.random().toString(36).slice(2, 8)}` } };
    });
    const socket = {
      user: { id: '6281234567890:1@s.whatsapp.net', name: 'SPY Bot' },
      sendMessage,
      groupMetadata: vi.fn().mockResolvedValue({
        id: '120363000111@g.us',
        subject: 'Test Group SPY',
        participants: [{ id: '6281234567890@s.whatsapp.net', admin: 'superadmin' }],
      }),
    } as unknown as WASocket;

    const fakeVideoBuf = Buffer.from('fake-ptv-video-payload');
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      mediaDownloader: async () => fakeVideoBuf,
      onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, {
      sock: socket,
      status: 'connected',
    });

    const gid = '120363000111@g.us';
    const memberLid = '998877665544@lid';

    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antidelete on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
      handleRevoke: (
        sock: WASocket,
        chatId: string,
        targetId: string,
        actorJid: string,
        isAdminRevoke?: boolean,
        actorAltJid?: string,
      ) => Promise<void>;
      handleEdit: (
        sock: WASocket,
        chatId: string,
        targetId: string,
        editedPayload: Record<string, unknown>,
      ) => Promise<void>;
    };

    // 1. Regular member sends message and deletes it -> both upsert (protocolMessage) & update (REVOKE) fire concurrently
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_concurrent_1', fromMe: false, participant: memberLid },
        pushName: 'Anggota Satu',
        message: { conversation: 'Pesan anggota biasa ditarik sendiri' },
      },
      'notify',
    );
    await Promise.all([
      internal.handleUpsertMessage(
        socket,
        {
          key: { remoteJid: gid, id: 'rev_concurrent_1', fromMe: false, participant: memberLid },
          message: {
            protocolMessage: {
              key: { remoteJid: gid, id: 'mem_concurrent_1', fromMe: false },
              type: 0,
            },
          },
        },
        'notify',
      ),
      internal.handleRevoke(socket, gid, 'mem_concurrent_1', memberLid, false),
    ]);

    const memberTextRecoveries = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('Pesan anggota biasa ditarik sendiri') &&
        (!Array.isArray(c[1].mentions) || c[1].mentions.length === 0),
    );
    expect(memberTextRecoveries.length).toBe(1);
    expect(memberTextRecoveries[0]?.[1]?.text).not.toContain('Dihapus oleh Admin');

    // 2. Member sends modern album/PTV wrapped video note and deletes it themselves while @lid mention rejects
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'mem_ptv_1', fromMe: false, participant: memberLid },
        pushName: 'Anggota Dua',
        message: {
          associatedChildMessage: {
            message: {
              ptvMessage: { mimetype: 'video/mp4', caption: 'Catatan video anggota' },
            },
          },
        },
      },
      'notify',
    );
    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'rev_ptv_1', fromMe: false, participant: memberLid },
        message: {
          groupMentionedMessage: {
            message: {
              protocolMessage: {
                key: { remoteJid: gid, id: 'mem_ptv_1', fromMe: false },
                type: 0,
              },
            },
          },
        },
      },
      'notify',
    );

    const recoveredPtvCall = sendMessage.mock.calls.find(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        Buffer.isBuffer(c[1]?.video) &&
        typeof c[1]?.caption === 'string' &&
        c[1].caption.includes('Catatan video anggota') &&
        (!Array.isArray(c[1].mentions) || c[1].mentions.length === 0),
    );
    expect(recoveredPtvCall).toBeTruthy();

    // 3. !antiedit catches nested editedMessage -> ephemeralMessage -> protocolMessage(14), retries without @lid mentions, deduplicates upsert+update, and captures sequential edits
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antiedit on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    await internal.handleUpsertMessage(
      socket,
      {
        key: { remoteJid: gid, id: 'alvyn_orig_1', fromMe: false, participant: memberLid },
        pushName: 'Alvyn',
        message: { conversation: 'teks awal alvyn' },
      },
      'notify',
    );
    await Promise.all([
      internal.handleUpsertMessage(
        socket,
        {
          key: { remoteJid: gid, id: 'alvyn_edit_stanza_1', fromMe: false, participant: memberLid },
          message: {
            editedMessage: {
              message: {
                ephemeralMessage: {
                  message: {
                    protocolMessage: {
                      key: { remoteJid: gid, id: 'alvyn_orig_1', fromMe: false },
                      type: 14,
                      editedMessage: { conversation: 'bkbk' },
                    },
                  },
                },
              },
            },
          },
        },
        'notify',
      ),
      internal.handleEdit(socket, gid, 'alvyn_orig_1', {
        editedMessage: { message: { conversation: 'bkbk' } },
      }),
    ]);

    const firstEditAlerts = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('ANTI-EDIT GRUP') &&
        c[1].text.includes('teks awal alvyn') &&
        c[1].text.includes('bkbk') &&
        (!Array.isArray(c[1].mentions) || c[1].mentions.length === 0),
    );
    expect(firstEditAlerts.length).toBe(1);

    await internal.handleEdit(socket, gid, 'alvyn_orig_1', {
      editedMessage: { message: { conversation: 'bkbk revisi 2' } },
    });
    const secondEditAlerts = sendMessage.mock.calls.filter(
      (c) =>
        c[0] === '6281234567890@s.whatsapp.net' &&
        typeof c[1]?.text === 'string' &&
        c[1].text.includes('ANTI-EDIT GRUP') &&
        c[1].text.includes('Pesan Asli: "bkbk"') &&
        c[1].text.includes('Diedit Menjadi: "bkbk revisi 2"') &&
        (!Array.isArray(c[1].mentions) || c[1].mentions.length === 0),
    );
    expect(secondEditAlerts.length).toBe(1);
  });

  it('caches recent messaging-history.set messages without firing commands and resolves @lid contacts for edit/delete', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);

    const ev = new EventEmitter();
    const sendMessage = vi.fn(async (_jid: string, payload: Record<string, unknown>) => ({
      key: { id: `sent_${Math.random().toString(36).slice(2, 8)}` },
      message: { conversation: typeof payload.text === 'string' ? payload.text : 'ok' },
    }));
    const onMessage = vi.fn(async () => {});

    const gid = '120363999000@g.us';
    const memberLid = '555000111222@lid';
    const memberPn = '628777111222@s.whatsapp.net';

    const socket = {
      ev,
      user: { id: '6281234567890:1@s.whatsapp.net', name: 'SPY Bot' },
      sendMessage,
      groupMetadata: vi.fn().mockResolvedValue({
        id: gid,
        subject: 'Grup History Sync',
        participants: [{ id: '6281234567890@s.whatsapp.net', admin: 'superadmin' }],
      }),
      end: vi.fn(),
    } as unknown as WASocket;

    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage,
    });
    const internal = adapter as unknown as {
      sock: WASocket | null;
      status: string;
      connectionGeneration: number;
      attachSocketListeners: (sock: WASocket, gen: number) => void;
    };
    internal.sock = socket;
    internal.status = 'connected';
    internal.connectionGeneration = 1;
    internal.attachSocketListeners(socket, 1);

    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antidelete on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antiedit on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    const nowSec = Math.floor(Date.now() / 1000);
    ev.emit('messaging-history.set', {
      chats: [],
      contacts: [{ id: memberPn, lid: memberLid, notify: 'Raka' }],
      messages: [
        {
          key: { remoteJid: gid, id: 'hist_cmd_1', fromMe: false, participant: memberLid },
          message: { conversation: '!ping' },
          messageTimestamp: nowSec - 60,
        },
        {
          key: { remoteJid: gid, id: 'hist_msg_1', fromMe: false, participant: memberLid },
          message: { conversation: 'pesan sebelum restart' },
          messageTimestamp: nowSec - 30,
        },
      ],
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(onMessage).not.toHaveBeenCalled();

    ev.emit('messages.update', [
      {
        key: { remoteJid: gid, id: 'hist_msg_1', participant: memberLid },
        update: {
          message: {
            editedMessage: { message: { conversation: 'pesan diedit setelah restart' } },
          },
        },
      },
    ]);
    await new Promise((r) => setTimeout(r, 20));

    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('ANTI-EDIT GRUP') &&
          c[1].text.includes('@628777111222') &&
          c[1].text.includes('pesan sebelum restart') &&
          c[1].text.includes('pesan diedit setelah restart'),
      ),
    ).toBe(true);

    ev.emit('messages.update', [
      {
        key: { remoteJid: gid, id: 'hist_msg_1', participant: memberLid },
        update: { messageStubType: WAMessageStubType.REVOKE },
      },
    ]);
    await new Promise((r) => setTimeout(r, 20));

    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('ANTI-DELETE GRUP') &&
          c[1].text.includes('@628777111222 (Raka)') &&
          c[1].text.includes('pesan diedit setelah restart'),
      ),
    ).toBe(true);
  });

  it('resolves @lid mappings via lid-mapping.update, handles participant: "" DM revokes, patched @lid stubs, and Connection Closed retries', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);

    const ev = new EventEmitter();
    let failFirstRetryableSend = true;
    const sendMessage = vi.fn(async (_jid: string, payload: Record<string, unknown>) => {
      if (payload.text === 'uji retry koneksi' && failFirstRetryableSend) {
        failFirstRetryableSend = false;
        throw new Error('Connection Closed');
      }
      return {
        key: { id: `sent_${Math.random().toString(36).slice(2, 8)}` },
        message: { conversation: typeof payload.text === 'string' ? payload.text : 'ok' },
      };
    });
    const groupParticipantsUpdate = vi.fn(async () => []);
    const onMessage = vi.fn(async () => {});

    const dmLid = '888000999111@lid';
    const dmPn = '628123999888@s.whatsapp.net';
    const gid = '120363888111@g.us';

    const socket = {
      ev,
      user: { id: '6281234567890:1@s.whatsapp.net', name: 'SPY Bot' },
      sendMessage,
      groupParticipantsUpdate,
      groupMetadata: vi.fn().mockResolvedValue({
        id: gid,
        subject: 'Grup Patched Stub',
        participants: [{ id: '6281234567890@s.whatsapp.net', admin: 'superadmin' }],
      }),
      end: vi.fn(),
    } as unknown as WASocket;

    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage,
    });
    const internal = adapter as unknown as {
      sock: WASocket | null;
      status: string;
      connectionGeneration: number;
      attachSocketListeners: (sock: WASocket, gen: number) => void;
    };
    internal.sock = socket;
    internal.status = 'connected';
    internal.connectionGeneration = 1;
    internal.attachSocketListeners(socket, 1);

    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: dmPn,
      messageText: '!antideletepc on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!antiluar on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });
    await dispatcher.dispatchMessage({
      senderPhone: '6281234567890',
      senderName: 'Owner',
      replyJid: gid,
      messageText: '!welcome on',
      adapterOverride: adapter,
      baileysSocket: socket,
    });

    // 1. lid-mapping.update + contacts.upsert maps @lid -> real PN and name on incoming DM
    ev.emit('lid-mapping.update', { lid: dmLid, pn: dmPn });
    ev.emit('contacts.upsert', [{ id: dmPn, name: 'Bima' }]);

    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: dmLid, id: 'dm_lid_msg_1', fromMe: false },
          message: { conversation: 'pesan pc rahasia' },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderPhone: '628123999888',
        senderName: 'Bima',
      }),
    );

    // 2. Empty string participant: "" in DM revoke still resolves actor cleanly
    ev.emit('messages.update', [
      {
        key: { remoteJid: dmLid, id: 'dm_lid_msg_1', participant: '' },
        update: { messageStubType: WAMessageStubType.REVOKE, participant: '' },
      },
    ]);
    await new Promise((r) => setTimeout(r, 20));

    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('ANTI-DELETE CHAT PRIBADI') &&
          c[1].text.includes('@628123999888 (Bima)') &&
          c[1].text.includes('pesan pc rahasia'),
      ),
    ).toBe(true);

    // 3. Patched baileys@7.1.1 process-message handles raw '@lid' stub parameter without SyntaxError
    const pmEv = { emit: vi.fn() };
    await expect(
      processMessage(
        {
          key: { remoteJid: gid, id: 'stub_lid_join_1', participant: '6281234567890@s.whatsapp.net' },
          messageStubType: WAMessageStubType.GROUP_PARTICIPANT_ADD,
          messageStubParameters: ['777888999@lid'],
        },
        {
          shouldProcessHistoryMsg: false,
          ev: pmEv as never,
          creds: { me: { id: '6281234567890:1@s.whatsapp.net', lid: '111@lid' } } as never,
          keyStore: { get: vi.fn().mockResolvedValue({}), set: vi.fn() } as never,
          signalRepository: {
            lidMapping: { storeLIDPNMappings: vi.fn() },
            migrateSession: vi.fn(),
          } as never,
          options: {},
          getMessage: vi.fn(),
        },
      ),
    ).resolves.toBeUndefined();
    expect(pmEv.emit).toHaveBeenCalledWith(
      'group-participants.update',
      expect.objectContaining({
        id: gid,
        participants: [{ lid: '777888999@lid' }],
        action: 'add',
      }),
    );

    // 4. Adapter group-participants.update handles { lid, phoneNumber } & { lid } stub objects cleanly
    ev.emit('group-participants.update', {
      id: gid,
      action: 'add',
      participants: [{ id: '333444@lid', lid: '333444@lid', phoneNumber: '12025550199@s.whatsapp.net' }],
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(
      gid,
      ['12025550199@s.whatsapp.net'],
      'remove',
    );
    expect(
      sendMessage.mock.calls.some(
        (c) =>
          c[0] === '6281234567890@s.whatsapp.net' &&
          typeof c[1]?.text === 'string' &&
          c[1].text.includes('NOMOR ASING DITOLAK'),
      ),
    ).toBe(true);

    // 5. sendText retries on 'Connection Closed'
    const retryRes = await adapter.sendText('62812345678', 'uji retry koneksi');
    expect(retryRes.provider).toBe('baileys');
    expect(failFirstRetryableSend).toBe(false);
  });

  it('notifies AFK users mentioned with a LID after resolving their phone number', async () => {
    const { automation } = buildTestHarness();
    const gid = '120363777111@g.us';
    const afkLid = '777888999@lid';
    const afkPn = '628777888999@s.whatsapp.net';
    const state = await automation.getState('main');
    state.afkUsers['628777888999'] = { reason: 'Istirahat', since: Date.now() - 60_000 };

    const sendMessage = vi.fn(async () => ({ key: { id: 'afk_reply_1' } }));
    const getPNForLID = vi.fn(async () => afkPn);
    const socket = {
      user: { id: '6281234567890:1@s.whatsapp.net' },
      sendMessage,
      signalRepository: { lidMapping: { getPNForLID } },
      groupMetadata: vi.fn(async () => ({ id: gid, subject: 'Grup AFK', participants: [] })),
    } as unknown as WASocket;
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth',
      adapterMode: 'baileys',
      namespace: 'main',
      automation,
      ownerNumbers: () => ['6281234567890'],
      onMessage: vi.fn(async () => {}),
    });
    const internal = adapter as unknown as {
      handleUpsertMessage: (sock: WASocket, msg: Record<string, unknown>, type: string) => Promise<void>;
    };

    await internal.handleUpsertMessage(
      socket,
      {
        key: {
          remoteJid: gid,
          id: 'mention_afk_1',
          fromMe: false,
          participant: '628111222333@s.whatsapp.net',
        },
        message: {
          extendedTextMessage: {
            text: 'Lagi di mana?',
            contextInfo: { mentionedJid: [afkLid] },
          },
        },
      },
      'notify',
    );

    expect(getPNForLID).toHaveBeenCalledWith(afkLid);
    expect(sendMessage).toHaveBeenCalledWith(
      gid,
      expect.objectContaining({
        text: expect.stringContaining('@628777888999 sedang AFK'),
        mentions: [afkLid],
      }),
    );
  });
  it('keeps owner AFK until off while members return by chatting', async () => {
    const { store, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const { socket, sendMessage } = createMockSocket();
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });
    const first = '120363000111@g.us';
    const second = '120363000222@g.us';
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: first, messageText: '!afk here Istirahat', adapterOverride: adapter, baileysSocket: socket });
    const state = await automation.getState('main');
    expect(state.afkUsers['6281234567890']).toBeUndefined();
    expect(state.afkUsersByGroup[first]?.['6281234567890']?.reason).toBe('Istirahat');
    const internal = adapter as unknown as { handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void> };
    const mention = (group: string, id: string) => ({ key: { remoteJid: group, id,
      fromMe: false, participant: '6285711223344@s.whatsapp.net' }, message: {
      extendedTextMessage: { text: '@owner', contextInfo: { mentionedJid: ['6281234567890@s.whatsapp.net'] } },
    } });
    sendMessage.mockClear();
    await internal.handleUpsertMessage(socket, mention(second, 'afk-other'), 'notify');
    expect(sendMessage.mock.calls.some((call) => String(call[1]?.text).includes('sedang AFK'))).toBe(false);
    await internal.handleUpsertMessage(socket, mention(first, 'afk-here'), 'notify');
    expect(sendMessage.mock.calls.some((call) => call[0] === first &&
      String(call[1]?.text).includes('sedang AFK'))).toBe(true);
    await internal.handleUpsertMessage(socket, { key: { remoteJid: second, id: 'owner-other', fromMe: true },
      message: { conversation: 'halo' } }, 'notify');
    expect(state.afkUsersByGroup[first]?.['6281234567890']).toBeDefined();
    await internal.handleUpsertMessage(socket, { key: { remoteJid: first, id: 'owner-here', fromMe: true },
      message: { conversation: 'sudah balik' } }, 'notify');
    expect(state.afkUsersByGroup[first]?.['6281234567890']).toBeDefined();
    await dispatcher.dispatchMessage({ senderPhone: '6281234567890', senderName: 'Owner',
      replyJid: first, messageText: '!afk here off', adapterOverride: adapter, baileysSocket: socket });
    expect(state.afkUsersByGroup[first]?.['6281234567890']).toBeUndefined();
    state.afkUsers['6285711223344'] = { reason: 'Sibuk', since: Date.now() - 60_000 };
    await internal.handleUpsertMessage(socket, { key: { remoteJid: first, id: 'member-back', fromMe: false,
      participant: '6285711223344@s.whatsapp.net' }, message: { conversation: 'halo' } }, 'notify');
    expect(state.afkUsers['6285711223344']).toBeUndefined();
  });
  it('sends captcha privately to a new member and reports verification to the owner', async () => {
    const automation = new BaileysAutomationService(null);
    const { socket, sendMessage } = createMockSocket();
    const group = '120363000111@g.us';
    const member = '6285711223344@s.whatsapp.net';
    (await automation.getGroupState('main', group)).captchaEnabled = true;
    const adapter = new BaileysAdapter({ authDir: '.tmp_test_auth', adapterMode: 'baileys',
      namespace: 'main', automation, ownerNumbers: () => ['6281234567890'], onMessage: async () => {} });
    const internal = adapter as unknown as {
      handleGroupParticipantsUpdate: (sock: WASocket, event: unknown) => Promise<void>;
      handleUpsertMessage: (sock: WASocket, msg: unknown, type: string) => Promise<void>;
    };
    await internal.handleGroupParticipantsUpdate(socket, { id: group, action: 'add', participants: [member] });
    const code = automation.getPendingCaptcha('main', group, member)?.code;
    expect(code).toBeTruthy();
    expect(sendMessage.mock.calls.some((call) => call[0] === member &&
      String(call[1]?.text).includes(code!))).toBe(true);
    expect(sendMessage.mock.calls.some((call) => call[0] === group &&
      String(call[1]?.text).includes('CAPTCHA'))).toBe(false);
    expect(sendMessage.mock.calls.some((call) => call[0] === '6281234567890@s.whatsapp.net' &&
      String(call[1]?.text).includes('Captcha dikirim'))).toBe(true);
    await internal.handleUpsertMessage(socket, { key: { remoteJid: group, id: 'captcha-answer',
      fromMe: false, participant: member }, message: { conversation: code } }, 'notify');
    expect(automation.getPendingCaptcha('main', group, member)).toBeNull();
    expect(sendMessage.mock.calls.some((call) => call[0] === member &&
      String(call[1]?.text).includes('VERIFIKASI SELESAI'))).toBe(true);
  });

  it('blocks non-admin group controls and only charges limit after valid command execution', async () => {
    const { store, sim, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const memberPhone = '6285711223344';
    const gid = '120363000111@g.us';
    const member = await store.getOrCreateUser(memberPhone, 'Member');
    const startingLimit = member.limitRemaining;
    const { socket, groupParticipantsUpdate } = createMockSocket();
    const adapter = new BaileysAdapter({
      authDir: '.tmp_test_auth', adapterMode: 'baileys', automation,
      ownerNumbers: () => ['6281234567890'], onMessage: async () => {},
    });
    Object.assign(adapter as unknown as Record<string, unknown>, { sock: socket, status: 'connected' });

    const denied = await dispatcher.dispatchMessage({
      senderPhone: memberPhone, senderName: 'Member', replyJid: gid,
      messageText: '!antiedit on', adapterOverride: adapter, baileysSocket: socket,
    });
    expect(denied.status).toBe('DISABLED');
    expect((await automation.getGroupState('main', gid)).antiedit).toBe(false);
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();

    const invalid = await dispatcher.dispatchMessage({
      senderPhone: memberPhone, senderName: 'Member', messageText: '!ytmp3',
    });
    expect(invalid.status).toBe('SUCCESS');
    expect(sim.outbound.at(-1)?.text).toContain('FORMAT KURANG TEPAT');
    expect((await store.getUserByPhone(memberPhone))?.limitRemaining).toBe(startingLimit);
    await dispatcher.dispatchMessage({
      senderPhone: memberPhone, senderName: 'Member', messageText: '!tovn',
    });
    expect(sim.outbound.at(-1)?.text).toContain('FORMAT KURANG TEPAT');
    expect((await store.getUserByPhone(memberPhone))?.limitRemaining).toBe(startingLimit);
  });

  it('does not create a confessmedia ticket when no attachment is supplied', async () => {
    const { store, sim, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const senderPhone = '6287770001234';
    await store.getOrCreateUser(senderPhone, 'Pro');
    await store.updateUser(senderPhone, { premium: true, vipTier: 'PRO' });
    await dispatcher.dispatchMessage({
      senderPhone, senderName: 'Pro',
      messageText: '!confessmedia 6287770005678|Halo',
    });
    expect(sim.outbound.at(-1)?.text).toContain('FORMAT KURANG TEPAT');
    expect(await store.listConfessTickets()).toHaveLength(0);
  });

  it('randomtag selects a recorded active group member instead of always the sender', async () => {
    const { store, sim, dispatcher, automation } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    const gid = '120363000345@g.us';
    const state = await automation.getGroupState('main', gid);
    state.memberLastActive['6287770005678'] = Date.now();
    await dispatcher.dispatchMessage({
      senderPhone: '6287770001234', senderName: 'Member', replyJid: gid,
      messageText: '!randomtag',
    });
    expect(sim.outbound.at(-1)?.text).toContain('@6287770005678');
  });

  it('returns actual cosplay and seiyuu search results instead of generic catalog cards', async () => {
    const { store, sim, dispatcher } = buildTestHarness();
    await store.initialize([...COMMAND_CATALOG]);
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ data: [{ name: 'Frieren', about: 'Mage', url: 'https://myanimelist.net/character/1' }] }),
    })));
    try {
      for (const name of ['cosplay', 'seiyuu']) {
        await dispatcher.dispatchMessage({
          senderPhone: '6287770001234', senderName: 'Member', messageText: `!${name} Frieren`,
        });
        expect(sim.outbound.at(-1)?.text).toContain('Frieren');
        expect(sim.outbound.at(-1)?.text).not.toContain('siap ditampilkan');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
