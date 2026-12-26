import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SimulatorAdapter } from '../adapters/simulator.js';
import { loadEnv } from '../config/env.js';
import { CommandDispatcher } from '../core/dispatcher.js';
import { COMMAND_CATALOG } from '../core/registry.js';
import { AnonymousChatService } from '../services/anonymous-chat.js';
import { GameEngine, isFuzzyMatch, maskHint } from '../services/game-engine.js';
import {
  renderBarcodePng,
  renderMakerImagePng,
  renderPdfBuffer,
  renderQrCodePng,
  renderTextStickerWebp,
} from '../services/media-renderer.js';
import { evaluateMathExpression } from '../services/safe-math.js';
import { MemoryBotStore } from '../store/memory-store.js';
import { toAlayText, transformVowel } from '../utils/text-transforms.js';
import { calculateWeton } from '../utils/weton.js';
import { createDispatchQueue } from '../workers/media-worker.js';

describe('Fase 2–4 Core Utilities & Engines', () => {
  it('renders dedicated gradient and neon maker styles', async () => {
    const gradient = await renderMakerImagePng('ephoto', 'SPY', 'Tester');
    const neon = await renderMakerImagePng('textpro', 'SPY', 'Tester');
    const generic = await renderMakerImagePng('banner', 'SPY', 'Tester');
    expect((await sharp(gradient).metadata()).format).toBe('png');
    expect((await sharp(neon).metadata()).format).toBe('png');
    expect(gradient.equals(neon)).toBe(false);
    expect(gradient.equals(generic)).toBe(false);
    expect(neon.equals(generic)).toBe(false);
  });
  it('calculates accurate Javanese Weton & Neptu from YYYY-MM-DD', () => {
    const proklamasi = calculateWeton('1945-08-17');
    expect(proklamasi.weton).toBe('Jumat Legi');
    expect(proklamasi.neptu).toBe(11); // Jumat (6) + Legi (5)

    const epoch = calculateWeton('1970-01-01');
    expect(epoch.weton).toBe('Kamis Wage');
    expect(epoch.neptu).toBe(12); // Kamis (8) + Wage (4)

    expect(() => calculateWeton('1999-02-30')).toThrow();
  });

  it('transforms vowels for halah/heleh/hilih/holoh/huluh and alay', () => {
    expect(transformVowel('Selamat Sore Teman!', 'a')).toBe('Salamat Sara Taman!');
    expect(transformVowel('Selamat Sore Teman!', 'e')).toBe('Selemet Sere Temen!');
    expect(transformVowel('Aku Suka Ngoding', 'i')).toBe('Iki Siki Ngiding');
    expect(transformVowel('Halo Dunia', 'o')).toBe('Holo Donoo');
    expect(transformVowel('Halo Dunia', 'u')).toBe('Hulu Dunuu');
    expect(toAlayText('halo')).toBe('H4L0');
  });

  it('supports atomic redeem code, daily cooldown, and buy conversion', async () => {
    const store = new MemoryBotStore();
    await store.initialize([...COMMAND_CATALOG]);
    const env = loadEnv();
    const sim = new SimulatorAdapter();
    const game = new GameEngine(store, null);
    const anon = new AnonymousChatService(store, null);
    const queue = createDispatchQueue(null, async () => {}, sim);
    const dispatcher = new CommandDispatcher(store, sim, game, anon, queue, env);

    const phone = '6288800001111';
    const r1 = await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Tester',
      messageText: '!daily',
    });
    expect(r1.status).toBe('SUCCESS');

    const uAfterDaily = await store.getUserByPhone(phone);
    expect(uAfterDaily?.points).toBe(1000);
    expect(uAfterDaily?.limitRemaining).toBe(50);

    // Second daily claim within 24h should NOT add points again
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Tester',
      messageText: '!daily',
    });
    expect((await store.getUserByPhone(phone))?.points).toBe(1000);

    // Buy 5 limit (costs 5 * 50 = 250 points)
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Tester',
      messageText: '!buy limit 5',
    });
    const uAfterBuy = await store.getUserByPhone(phone);
    expect(uAfterBuy?.points).toBe(750);
    expect(uAfterBuy?.limitRemaining).toBe(55);

    // Atomic redeem code SPYLAUNCH2026 (+1000 pts, +15 limit)
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Tester',
      messageText: '!redeem SPYLAUNCH2026',
    });
    expect((await store.getUserByPhone(phone))?.points).toBe(1750);

    // Atomic duplicate redeem attempt by same user must fail cleanly
    const dupRes = await store.redeemCode(phone, 'SPYLAUNCH2026');
    expect(dupRes.ok).toBe(false);
    expect(dupRes.reason).toContain('sudah pernah');
  });

  it('handles GameEngine fuzzy matching, 60% hint masking, and Anonymous Chat relay', async () => {
    const store = new MemoryBotStore();
    await store.initialize([...COMMAND_CATALOG]);
    const env = loadEnv();
    const sim = new SimulatorAdapter();
    const game = new GameEngine(store, null);
    const anon = new AnonymousChatService(store, null);
    const queue = createDispatchQueue(null, async () => {}, sim);
    const dispatcher = new CommandDispatcher(store, sim, game, anon, queue, env);

    expect(isFuzzyMatch('typscript', 'typescript')).toBe(true);
    expect(maskHint('typescript', 0.6)).toContain('_');

    // Start math easy game & answer without prefix
    const session = await game.startGame('628111222333', 'math', 'easy');
    const res = await dispatcher.dispatchMessage({
      senderPhone: '628111222333',
      senderName: 'Player1',
      messageText: session.answer,
    });
    expect(res.status).toBe('GAME_ANSWER');
    expect(sim.outbound.at(-1)?.text).toContain('BENAR');

    // Anonymous chat matchmaking & relay
    await dispatcher.dispatchMessage({
      senderPhone: '628000000001',
      senderName: 'AnonA',
      messageText: '!start',
    });
    await dispatcher.dispatchMessage({
      senderPhone: '628000000002',
      senderName: 'AnonB',
      messageText: '!start',
    });
    const relayOutcome = await dispatcher.dispatchMessage({
      senderPhone: '628000000001',
      senderName: 'AnonA',
      messageText: 'Halo partner rahasia!',
    });
    expect(relayOutcome.status).toBe('ANON_RELAY');
    expect(sim.outbound.some((m) => m.to === '628000000002' && m.text?.includes('Halo partner rahasia!'))).toBe(true);
  });

  it('generates 512x512 WebP stickers via sharp, QR/Barcode PNGs, PDFs, and safe math', async () => {
    const webp = await renderTextStickerWebp('deploy jumat', 'brat', 'Raffa');
    const meta = await sharp(webp).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(512);
    expect(meta.height).toBe(512);

    const qrPng = await renderQrCodePng('https://spybot.dev');
    const qrMeta = await sharp(qrPng).metadata();
    expect(qrMeta.format).toBe('png');

    const barPng = await renderBarcodePng('SPY-2026-V21');
    const barMeta = await sharp(barPng).metadata();
    expect(barMeta.format).toBe('png');

    const pdf = await renderPdfBuffer('Test PDF', 'Konten PDF SPY', 'Raffa');
    expect(pdf.subarray(0, 4).toString('utf8')).toBe('%PDF');

    expect(evaluateMathExpression('(24 * 5) + sqrt(144)')).toBe(132);
  });
});
