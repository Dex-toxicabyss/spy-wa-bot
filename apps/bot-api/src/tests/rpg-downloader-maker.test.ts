import { describe, expect, it, vi } from 'vitest';
import { SimulatorAdapter } from '../adapters/simulator.js';
import { rollWeightedGacha, getVipMultiplier } from '../commands/user/rpg-vip-handler.js';
import { loadEnv } from '../config/env.js';
import { CommandDispatcher } from '../core/dispatcher.js';
import { COMMAND_CATALOG } from '../core/registry.js';
import { buildBotApp } from '../server.js';
import { AnonymousChatService } from '../services/anonymous-chat.js';
import { DuelService } from '../services/duel-service.js';
import { GameEngine } from '../services/game-engine.js';
import { renderMakerImagePng } from '../services/media-renderer.js';
import { MemoryBotStore } from '../store/memory-store.js';
import { createDownloaderWorkerController, executeDownloadJob } from '../workers/downloader-worker.js';
import { createMakerWorkerController } from '../workers/maker-worker.js';
import { createDispatchQueue } from '../workers/media-worker.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('RPG Economy, Concurrency, VIP Tiers, Menfess, Downloader & Maker', () => {
  it('downloads a public MediaFire file instead of reporting HEAD metadata as success', async () => {
    const page = new Response('<a id="downloadButton" href="https://download1.mediafire.com/file.bin">Download</a>');
    const file = new Response(Buffer.from('public file'), { headers: { 'content-type': 'application/octet-stream' } });
    Object.defineProperty(file, 'url', { value: 'https://download1.mediafire.com/file.bin' });
    const fetchMock = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce(file);
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await executeDownloadJob({ platform: 'mediafire', query: 'https://www.mediafire.com/file/test', userPhone: '6281234567890' });
      expect(result.ok).toBe(true);
      expect(result.buffer?.toString()).toBe('public file');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });
  it('prevents negative balances under concurrent !transfer and !deposit race conditions', async () => {
    const store = new MemoryBotStore();
    await store.initialize([...COMMAND_CATALOG]);
    await store.getOrCreateUser('628100000001', 'Sender');
    await store.getOrCreateUser('628100000002', 'Receiver');
    await store.updateUser('628100000001', { points: 1000, bankBalance: 0 });

    const transferPromises = Array.from({ length: 10 }, () =>
      store.transferPoints('628100000001', '628100000002', 300),
    );
    const depositPromises = Array.from({ length: 5 }, () =>
      store.depositPoints('628100000001', 250),
    );

    await Promise.all([...transferPromises, ...depositPromises]);

    const sender = await store.getUserByPhone('628100000001');
    const receiver = await store.getUserByPhone('628100000002');
    expect(sender).not.toBeNull();
    expect(receiver).not.toBeNull();
    expect(sender!.points).toBeGreaterThanOrEqual(0);
    expect(sender!.bankBalance).toBeGreaterThanOrEqual(0);
    expect(sender!.points + sender!.bankBalance + receiver!.points).toBe(1500);
  });

  it('verifies /gacha weighted rarity table and /mine VIP tier multipliers (FREE vs PRO vs ULTIMATE)', async () => {
    expect(rollWeightedGacha(0, 0.2).rarity).toBe('COMMON');
    expect(rollWeightedGacha(0, 0.7).rarity).toBe('RARE');
    expect(rollWeightedGacha(0, 0.9).rarity).toBe('EPIC');
    expect(rollWeightedGacha(0, 0.985).rarity).toBe('LEGENDARY');

    expect(getVipMultiplier('FREE')).toBe(1.0);
    expect(getVipMultiplier('PRO')).toBe(1.5);
    expect(getVipMultiplier('ULTIMATE')).toBe(2.0);

    const store = new MemoryBotStore();
    await store.initialize([...COMMAND_CATALOG]);
    const sim = new SimulatorAdapter();
    const env = loadEnv();
    const dispatcher = new CommandDispatcher(
      store,
      sim,
      new GameEngine(store, null),
      new AnonymousChatService(store, null),
      createDispatchQueue(null, async () => {}, sim),
      env,
      {
        duelService: new DuelService(null),
        downloaderQueue: createDownloaderWorkerController(null),
        makerQueue: createMakerWorkerController(null),
      },
    );

    const pFree = '628200000001';
    const pPro = '628200000002';
    const pUlt = '628200000003';
    await store.getOrCreateUser(pFree, 'FreeUser');
    await store.getOrCreateUser(pPro, 'ProUser');
    await store.getOrCreateUser(pUlt, 'UltUser');
    await store.updateUser(pPro, { premium: true, vipTier: 'PRO' });
    await store.updateUser(pUlt, { premium: true, vipTier: 'ULTIMATE' });

    await dispatcher.dispatchMessage({ senderPhone: pFree, senderName: 'Free', messageText: '!mine' });
    await dispatcher.dispatchMessage({ senderPhone: pPro, senderName: 'Pro', messageText: '!mine' });
    await dispatcher.dispatchMessage({ senderPhone: pUlt, senderName: 'Ult', messageText: '!mine' });

    const uFree = await store.getUserByPhone(pFree);
    const uPro = await store.getUserByPhone(pPro);
    const uUlt = await store.getUserByPhone(pUlt);

    // Free base 500 + mine (>=210) vs Pro (>=500 + 210*1.5) vs Ultimate (>=500 + 210*2.0)
    expect(uPro!.exp).toBeGreaterThan(uFree!.exp);
    expect(uUlt!.exp).toBeGreaterThan(uPro!.exp);
    expect(uPro!.points).toBeGreaterThan(500);
    expect(uUlt!.points).toBeGreaterThan(850);
  });

  it('produces valid PNG buffers for sharp maker transforms (grayscale, invert, pixel, carbon, tweet)', async () => {
    for (const kind of ['grayscale', 'invert', 'pixel', 'sepia', 'carbon', 'tweet'] as const) {
      const buf = await renderMakerImagePng(kind, 'SPY WA Bot Studio', 'Raffa');
      expect(buf.byteLength).toBeGreaterThan(500);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    }
  });

  it('routes !confess -> !balas tickets and enforces !stop block opt-out safety', async () => {
    const store = new MemoryBotStore();
    await store.initialize([...COMMAND_CATALOG]);
    const sim = new SimulatorAdapter();
    const env = loadEnv();
    const dispatcher = new CommandDispatcher(
      store,
      sim,
      new GameEngine(store, null),
      new AnonymousChatService(store, null),
      createDispatchQueue(null, async () => {}, sim),
      env,
      { duelService: new DuelService(null) },
    );

    const alice = '628300000001';
    const bob = '628300000002';

    await dispatcher.dispatchMessage({
      senderPhone: alice,
      senderName: 'Alice',
      messageText: `!confess ${bob}|Semangat ujian besok!`,
    });
    expect(
      sim.outbound.some((m) => m.to === bob && m.text?.includes('Semangat ujian besok!')),
    ).toBe(true);

    // Bob replies anonymously via !balas -> reaches Alice without revealing phone manually
    await dispatcher.dispatchMessage({
      senderPhone: bob,
      senderName: 'Bob',
      messageText: '!balas Makasih banyak!',
    });
    expect(sim.outbound.some((m) => m.to === alice && m.text?.includes('Makasih banyak!'))).toBe(
      true,
    );

    // Bob runs !stop -> blocks future confess/menfess messages
    await dispatcher.dispatchMessage({
      senderPhone: bob,
      senderName: 'Bob',
      messageText: '!stop',
    });

    const outCountBefore = sim.outbound.length;
    await dispatcher.dispatchMessage({
      senderPhone: alice,
      senderName: 'Alice',
      messageText: `!menfess ${bob}|Halo lagi`,
    });
    const deliveredToBob = sim.outbound
      .slice(outCountBefore)
      .some((m) => m.to === bob && m.text?.includes('Halo lagi'));
    expect(deliveredToBob).toBe(false);
    expect(sim.outbound.at(-1)?.text).toContain('memblokir');
  });

  it('serializes BigInt values safely on GET /api/rpg/overview', async () => {
    const app = await buildBotApp({
      NODE_ENV: 'test',
      BOT_STORAGE_MODE: 'memory',
      WHATSAPP_ADAPTER: 'cloud',
    });
    try {
      const res = await app.app.inject({ method: 'GET', url: '/api/rpg/overview' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Array.isArray(body.leaderboard)).toBe(true);
      expect(Array.isArray(body.guilds)).toBe(true);
      expect(body.queues).toHaveProperty('downloadQueue');
      expect(body.queues).toHaveProperty('makerQueue');
    } finally {
      await app.shutdown();
    }
  });
});
