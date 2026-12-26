import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulatorAdapter } from '../adapters/simulator.js';
import { loadEnv } from '../config/env.js';
import { CommandDispatcher } from '../core/dispatcher.js';
import {
  SPY_DIVIDER,
  clearPendingConfirmations,
  formatNumber,
  formatWibTime,
  progressBar,
  spyCard,
  spyConfirmCard,
  spyCooldownError,
  spyEmptyList,
  spyPaywall,
  spyUsageError,
} from '../core/formatter.js';
import { COMMAND_CATALOG } from '../core/registry.js';
import { AnonymousChatService } from '../services/anonymous-chat.js';
import { GameEngine } from '../services/game-engine.js';
import { MemoryBotStore } from '../store/memory-store.js';
import { createDispatchQueue } from '../workers/media-worker.js';

function createTestDispatcher() {
  const store = new MemoryBotStore();
  const sim = new SimulatorAdapter();
  const env = { ...loadEnv(), BOT_OWNER_NUMBERS: ['6281234567890'] };
  const game = new GameEngine(store, null);
  const anon = new AnonymousChatService(store, null);
  const queue = createDispatchQueue(null, async () => {}, sim);
  const dispatcher = new CommandDispatcher(store, sim, game, anon, queue, env);
  return { store, sim, env, game, dispatcher };
}

describe('WhatsApp Micro-Copy Design System & Guardrails', () => {
  afterEach(() => {
    clearPendingConfirmations();
    vi.useRealTimers();
  });

  it('implements all 9 formatter helpers with 22-char dividers, WIB time, id-ID numbers, and valid WA Markdown', () => {
    expect(SPY_DIVIDER.length).toBe(22);
    expect(progressBar(7, 10)).toBe('███████░░░ 70%');
    expect(progressBar(150, 100)).toBe('██████████ 100%');
    expect(formatNumber(1250000)).toBe('1.250.000');

    const sampleUtc = new Date('2026-12-04T04:44:10Z');
    expect(formatWibTime(sampleUtc)).toBe('11:44:10 WIB');
    expect(formatWibTime(sampleUtc, 'datetime')).toBe('04 Des 2026, 11:44 WIB');

    const card = spyCard({
      title: 'PROFIL',
      badge: 'PRO 👑',
      sections: [
        { lines: ['• Nama: **Raffa**', `• EXP: \`${progressBar(71, 100)}\``] },
        { heading: 'Dompet & Kuota', lines: [`• Wallet: Rp ${formatNumber(48500)}`] },
      ],
      footer: 'Ketik .daily untuk bonus harian.',
    });
    expect(card).toContain('╭───「 *PROFIL • PRO 👑* 」');
    expect(card).toContain(`├${SPY_DIVIDER}`);
    expect(card).toContain(`╰${SPY_DIVIDER}`);
    expect(card).toContain('*Raffa*');
    expect(card).not.toContain('**');
    expect(card).toContain('_Ketik .daily untuk bonus harian._');

    const usage = spyUsageError({
      command: 'weton',
      prefix: '.',
      reason: 'Tanggal lahir belum dimasukkan.',
      usage: '.weton <YYYY-MM-DD>',
      examples: ['.weton 2006-09-24', '.weton 1999-08-17'],
    });
    expect(usage).toContain('╭───「 *FORMAT KURANG TEPAT • .weton* 」');
    expect(usage).toContain('│ *Cara Pakai*');
    expect(usage).toContain('• `.weton 2006-09-24`');
    expect(usage).toContain('_Ketik .menu weton untuk panduan lengkap._');

    const cd = spyCooldownError({
      command: 'daily',
      prefix: '%',
      remainingSec: 125,
      tierHint: 'Upgrade untuk jeda prioritas.',
    });
    expect(cd).toContain('╭───「 *JEDA PENGGUNAAN • %daily* 」');
    expect(cd).toContain('2 menit 5 detik');

    const paywall = spyPaywall({
      command: 'ai',
      prefix: '/',
      requiredTier: 'PRO',
      creditCost: 5000,
      currentCredits: 1200,
      perkHighlight: 'Akses AI Assistant penuh.',
    });
    expect(paywall).toContain('╭───「 *AKSES TERBATAS • PRO* 」');
    expect(paywall).toContain('/upgrade');

    const empty = spyEmptyList({
      title: 'INVENTARIS',
      description: 'Tas masih kosong.',
      nextCommand: '.shop',
    });
    expect(empty).toContain('╭───「 *INVENTARIS • KOSONG* 」');
    expect(empty).toContain('`.shop`');

    const confirm = spyConfirmCard({
      command: 'resetlimit',
      prefix: '!',
      impactSummary: '1.248 User akan direset',
      confirmFlag: '--confirm',
      ttlSec: 30,
    });
    expect(confirm).toContain('`!resetlimit --confirm`');
    expect(confirm).toContain('*30 detik*');
  });

  it('interpolates dynamic custom prefix across commands, games, paywalls, upgrade alias, and auto-responder', async () => {
    const { store, sim, dispatcher } = createTestDispatcher();
    await store.initialize([...COMMAND_CATALOG]);
    await store.updateConfig({ prefix: '.' });

    const phone = '6289988776655';
    await store.getOrCreateUser(phone, 'Raffa');
    await store.updateUser(phone, { registered: true, premium: false, vipTier: 'FREE' });

    // Auto-responder interpolates dynamic prefix `.menu` instead of `!menu`
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: 'halo spy',
    });
    expect(sim.outbound.at(-1)?.text).toContain('*.menu*');
    expect(sim.outbound.at(-1)?.text).not.toContain('!menu');

    // Usage error for `.weton` without date uses `.` prefix
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: '.weton',
    });
    const wetonErr = sim.outbound.at(-1)?.text ?? '';
    expect(wetonErr).toContain('FORMAT KURANG TEPAT • .weton');
    expect(wetonErr).toContain('`.weton 2006-09-24`');
    expect(wetonErr).not.toContain('!weton');

    // Paywall on `.ai` for free user points to `.upgrade`
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: '.ai halo',
    });
    const paywallText = sim.outbound.at(-1)?.text ?? '';
    expect(paywallText).toContain('AKSES TERBATAS');
    expect(paywallText).toContain('.upgrade');
    expect(paywallText).not.toContain('!upgrade');

    // Invoking `.upgrade` displays package comparison card cleanly
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: '.upgrade',
    });
    expect(sim.outbound.at(-1)?.text).toContain('UPGRADE PAKET VIP');
    expect(sim.outbound.at(-1)?.text).toContain('.buy pro');

    // `.profile` displays Gold Standard profile card with progress bars
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: '.profile',
    });
    const profText = sim.outbound.at(-1)?.text ?? '';
    expect(profText).toContain('╭───「 *PROFIL');
    expect(profText).toContain('• EXP:');
    expect(profText).toContain('• Energy:');
    expect(profText).toContain('Dompet & Kuota');
    expect(profText).toContain('_Ketik .daily');

    // Wrong game guess uses dynamic `.hint` and `.nyerah`
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: '.tebakkata',
    });
    await dispatcher.dispatchMessage({
      senderPhone: phone,
      senderName: 'Raffa',
      messageText: 'jawaban_ngawur_pasti_salah',
    });
    const guessReply = sim.outbound.at(-1)?.text ?? '';
    expect(guessReply).toContain('.hint');
    expect(guessReply).toContain('.nyerah');
    expect(guessReply).not.toContain('!hint');
  });

  it('enforces 30s two-step --confirm guard for destructive commands like resetlimit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T04:44:00Z'));

    const { store, sim, dispatcher } = createTestDispatcher();
    await store.initialize([...COMMAND_CATALOG]);

    const owner = '6281234567890';
    const freeUser = '6289911223344';
    await store.getOrCreateUser(freeUser, 'Rani');
    await store.updateUser(freeUser, { limitRemaining: 77 });

    // Step 1: !resetlimit without --confirm shows confirmation card and mutates NOTHING
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      messageText: '!resetlimit 25',
    });
    const prompt1 = sim.outbound.at(-1)?.text ?? '';
    expect(prompt1).toContain('KONFIRMASI RESET MASSAL');
    expect(prompt1).toContain('`!resetlimit 25 --confirm`');
    expect((await store.getUserByPhone(freeUser))?.limitRemaining).toBe(77);

    // Step 2 after 31s TTL expires -> does NOT execute, issues fresh confirmation card
    vi.advanceTimersByTime(31_000);
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      messageText: '!resetlimit 25 --confirm',
    });
    expect(sim.outbound.at(-1)?.text).toContain('KONFIRMASI RESET MASSAL');
    expect((await store.getUserByPhone(freeUser))?.limitRemaining).toBe(77);

    // Step 3 within 30s window -> executes mass reset and logs WIB timestamp
    vi.advanceTimersByTime(5_000);
    await dispatcher.dispatchMessage({
      senderPhone: owner,
      senderName: 'Owner',
      messageText: '!resetlimit 25 --confirm',
    });
    const doneCard = sim.outbound.at(-1)?.text ?? '';
    expect(doneCard).toContain('OWNER • RESET LIMIT MASSAL');
    expect(doneCard).toContain('WIB');
    expect((await store.getUserByPhone(freeUser))?.limitRemaining).toBe(25);
  });
});
