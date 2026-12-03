import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMAND_COUNT } from '../core/registry.js';
import { buildBotApp, type BuiltBotApp } from '../server.js';

describe('Admin Auth Guard (Option 3) & Multi-Bot Isolation', () => {
  const ADMIN_KEY = 'super-secret-admin-key-2026';
  let built: BuiltBotApp;
  let prodLocked: BuiltBotApp;
  let quotaApp: BuiltBotApp;

  beforeAll(async () => {
    built = await buildBotApp({
      NODE_ENV: 'test',
      BOT_STORAGE_MODE: 'memory',
      WHATSAPP_ADAPTER: 'cloud',
      ADMIN_API_KEY: ADMIN_KEY,
      MULTI_BOT_ENABLED: true,
      MAX_USER_BOTS: 2,
    });

    prodLocked = await buildBotApp({
      NODE_ENV: 'production',
      BOT_STORAGE_MODE: 'memory',
      WHATSAPP_ADAPTER: 'cloud',
      ADMIN_API_KEY: '',
      MULTI_BOT_ENABLED: true,
      MAX_USER_BOTS: 2,
    });

    quotaApp = await buildBotApp({
      NODE_ENV: 'test',
      BOT_STORAGE_MODE: 'memory',
      WHATSAPP_ADAPTER: 'cloud',
      ADMIN_API_KEY: ADMIN_KEY,
      MULTI_BOT_ENABLED: true,
      MAX_USER_BOTS: 20,
      FREE_MAX_BOTS_PER_USER: 3,
      PREMIUM_MAX_BOTS_PER_USER: 10,
    });
  });

  afterAll(async () => {
    await built.shutdown();
    await prodLocked.shutdown();
    await quotaApp.shutdown();
  });

  it('keeps public catalog & menu preview open while blocking admin endpoints without ADMIN_API_KEY', async () => {
    const cmdsRes = await built.app.inject({ method: 'GET', url: '/api/commands' });
    expect(cmdsRes.statusCode).toBe(200);
    expect(cmdsRes.json().total).toBe(COMMAND_COUNT);

    const previewRes = await built.app.inject({
      method: 'GET',
      url: '/api/commands/menu-preview?prefix=.&botName=ShowcaseBot',
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().text).toContain('╭───「 ShowcaseBot 」');

    const unauthOverview = await built.app.inject({ method: 'GET', url: '/api/overview' });
    expect(unauthOverview.statusCode).toBe(401);

    const unauthUsers = await built.app.inject({ method: 'GET', url: '/api/users' });
    expect(unauthUsers.statusCode).toBe(401);

    const unauthBaileys = await built.app.inject({ method: 'GET', url: '/api/baileys/status' });
    expect(unauthBaileys.statusCode).toBe(401);

    const verifyBad = await built.app.inject({
      method: 'POST',
      url: '/api/auth/verify',
      payload: { key: 'wrong-key' },
    });
    expect(verifyBad.statusCode).toBe(401);

    const verifyOk = await built.app.inject({
      method: 'POST',
      url: '/api/auth/verify',
      payload: { key: ADMIN_KEY },
    });
    expect(verifyOk.statusCode).toBe(200);
    expect(verifyOk.json().isAdmin).toBe(true);

    const authOverview = await built.app.inject({
      method: 'GET',
      url: '/api/overview',
      headers: { 'x-admin-key': ADMIN_KEY },
    });
    expect(authOverview.statusCode).toBe(200);
  });

  it('fails closed in production when ADMIN_API_KEY is unset', async () => {
    const res = await prodLocked.app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(403);

    const sessionRes = await prodLocked.app.inject({ method: 'GET', url: '/api/auth/session' });
    expect(sessionRes.statusCode).toBe(200);
    expect(sessionRes.json()).toMatchObject({
      authRequired: true,
      adminKeyConfigured: false,
      isAdmin: false,
    });
  });

  it('allows visitors to create, manage via manageToken, simulate with custom prefix, and delete isolated hosted bots', async () => {
    const createRes = await built.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: {
        botName: 'NadiaBot',
        prefix: '.',
        ownerPhone: '6285711223344',
        mode: 'public',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.bot.botName).toBe('NadiaBot');
    expect(created.bot.prefix).toBe('.');
    expect(created.manageToken).toBeTruthy();

    const botId = created.bot.id as string;
    const token = created.manageToken as string;

    // Public list masks phone and hides manageToken/QR
    const publicList = await built.app.inject({ method: 'GET', url: '/api/bots' });
    expect(publicList.statusCode).toBe(200);
    expect(publicList.json().items[0].ownerPhoneMasked).toContain('*');
    expect(publicList.json().items[0].manageToken).toBeUndefined();

    // Stranger cannot inspect or modify without token or admin key
    const strangerGet = await built.app.inject({ method: 'GET', url: `/api/bots/${botId}` });
    expect(strangerGet.statusCode).toBe(401);

    // Owner with token can inspect and simulate with custom prefix & botName
    const simRes = await built.app.inject({
      method: 'POST',
      url: `/api/bots/${botId}/simulate`,
      headers: { 'x-bot-token': token },
      payload: {
        senderPhone: '6285711223344',
        senderName: 'Nadia',
        messageText: '.menu',
      },
    });
    expect(simRes.statusCode).toBe(200);
    expect(simRes.json().executionStatus).toBe('SUCCESS');
    expect(simRes.json().outboundMessages[0].text).toContain('╭───「 NadiaBot 」');
    expect(simRes.json().outboundMessages[0].text).toContain('.menu');

    // Hosted bot owner cannot mutate global platform users via .ban
    const banRes = await built.app.inject({
      method: 'POST',
      url: `/api/bots/${botId}/simulate`,
      headers: { 'x-bot-token': token },
      payload: {
        senderPhone: '6285711223344',
        senderName: 'Nadia',
        messageText: '.ban 6281234567890',
      },
    });
    expect(banRes.statusCode).toBe(200);
    expect(banRes.json().outboundMessages[0].text).toContain('bot utama');

    // Enforces MAX_USER_BOTS=2
    const secondRes = await built.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: { botName: 'BotDua', prefix: '#', ownerPhone: '6289911223344', mode: 'public' },
    });
    expect(secondRes.statusCode).toBe(201);

    const thirdRes = await built.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: { botName: 'BotTiga', prefix: '/', ownerPhone: '6287711223344', mode: 'public' },
    });
    expect(thirdRes.statusCode).toBe(429);

    // Admin can delete any bot
    const delRes = await built.app.inject({
      method: 'DELETE',
      url: `/api/bots/${botId}`,
      headers: { 'x-admin-key': ADMIN_KEY },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().ok).toBe(true);
  });

  it('enforces FREE 3-bot limit and allows >3 bots after upgrading owner to PRO/ULTIMATE', async () => {
    const ownerPhone = '6285500011223';

    for (let i = 1; i <= 3; i += 1) {
      const res = await quotaApp.app.inject({
        method: 'POST',
        url: '/api/bots',
        payload: {
          botName: `FreeBot${i}`,
          prefix: '!',
          ownerPhone,
          mode: 'public',
        },
      });
      expect(res.statusCode).toBe(201);
    }

    // 4th bot on FREE must return 403
    const blockedRes = await quotaApp.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: {
        botName: 'FreeBot4Blocked',
        prefix: '.',
        ownerPhone,
        mode: 'public',
      },
    });
    expect(blockedRes.statusCode).toBe(403);
    expect(blockedRes.json().error).toContain('Akun Reguler maksimal 3 bot');

    // Admin upgrades user to PRO -> 4th bot allowed
    const upgradeRes = await quotaApp.app.inject({
      method: 'PATCH',
      url: `/api/users/${ownerPhone}`,
      headers: { 'x-admin-key': ADMIN_KEY },
      payload: {
        premium: true,
        vipTier: 'PRO',
        premiumExpiredAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(upgradeRes.statusCode).toBe(200);

    const fourthRes = await quotaApp.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: {
        botName: 'ProBot4',
        prefix: '.',
        ownerPhone,
        mode: 'public',
      },
    });
    expect(fourthRes.statusCode).toBe(201);

    // Expiring premium downgrades back to FREE and enforces 3-bot limit again
    await quotaApp.app.inject({
      method: 'PATCH',
      url: `/api/users/${ownerPhone}`,
      headers: { 'x-admin-key': ADMIN_KEY },
      payload: {
        premium: true,
        vipTier: 'PRO',
        premiumExpiredAt: new Date(Date.now() - 10_000).toISOString(),
      },
    });

    const expiredBlockedRes = await quotaApp.app.inject({
      method: 'POST',
      url: '/api/bots',
      payload: {
        botName: 'ExpiredBlockedBot5',
        prefix: '/',
        ownerPhone,
        mode: 'public',
      },
    });
    expect(expiredBlockedRes.statusCode).toBe(403);
  });
});
