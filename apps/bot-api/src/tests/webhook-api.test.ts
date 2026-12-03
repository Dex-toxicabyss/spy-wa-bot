import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMAND_COUNT } from '../core/registry.js';
import { buildBotApp, type BuiltBotApp } from '../server.js';

describe('WhatsApp Cloud API Webhook & Admin REST Endpoints', () => {
  const SECRET = 'test_meta_app_secret_2026';
  const VERIFY_TOKEN = 'test_verify_token';
  let built: BuiltBotApp;

  beforeAll(async () => {
    built = await buildBotApp({
      NODE_ENV: 'test',
      BOT_STORAGE_MODE: 'memory',
      WHATSAPP_ADAPTER: 'cloud',
      WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
      WHATSAPP_APP_SECRET: SECRET,
      WHATSAPP_DRY_RUN: true,
    });
  });

  afterAll(async () => {
    await built.shutdown();
  });

  it('verifies GET /webhook/whatsapp challenge token', async () => {
    const okRes = await built.app.inject({
      method: 'GET',
      url: `/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=CHALLENGE_999`,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body).toBe('CHALLENGE_999');

    const badRes = await built.app.inject({
      method: 'GET',
      url: '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123',
    });
    expect(badRes.statusCode).toBe(403);
  });

  it('verifies X-Hub-Signature-256 HMAC and returns immediate 200 OK', async () => {
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'entry-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                contacts: [{ profile: { name: 'Raffa' }, wa_id: '6281234567890' }],
                messages: [
                  {
                    from: '6281234567890',
                    id: 'wamid.test.1',
                    timestamp: '1700000000',
                    type: 'text',
                    text: { body: '!ping' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const badSigRes = await built.app.inject({
      method: 'POST',
      url: '/webhook/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=deadbeef',
      },
      payload,
    });
    expect(badSigRes.statusCode).toBe(401);

    const validSig =
      'sha256=' + crypto.createHmac('sha256', SECRET).update(payload).digest('hex');

    const okSigRes = await built.app.inject({
      method: 'POST',
      url: '/webhook/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': validSig,
      },
      payload,
    });
    expect(okSigRes.statusCode).toBe(200);
    expect(okSigRes.json()).toMatchObject({ status: 'ok' });
  });

  it('dispatches !menu, !brat, !ebase64, and safely rejects Baileys-only !kick via simulator', async () => {
    const menuRes = await built.app.inject({
      method: 'POST',
      url: '/api/simulator/dispatch',
      payload: {
        senderPhone: '6281234567890',
        senderName: 'Raffa',
        messageText: '!menu',
      },
    });
    expect(menuRes.statusCode).toBe(200);
    const menuBody = menuRes.json();
    expect(menuBody.executionStatus).toBe('SUCCESS');
    expect(menuBody.outboundMessages[0].text).toContain('╭───「 SPY 」');
    expect(menuBody.outboundMessages[0].text).toContain(`Total: ${COMMAND_COUNT} Commands`);

    const kickRes = await built.app.inject({
      method: 'POST',
      url: '/api/simulator/dispatch',
      payload: {
        senderPhone: '6281234567890',
        senderName: 'Raffa',
        messageText: '!kick @6285711223344',
      },
    });
    expect(kickRes.statusCode).toBe(200);
    const kickBody = kickRes.json();
    expect(kickBody.executionStatus).toBe('ADAPTER_UNSUPPORTED');
    expect(kickBody.cloudApiSupported).toBe(false);
    expect(kickBody.outboundMessages[0].text).toContain('Adapter Baileys Diperlukan');

    const stickerRes = await built.app.inject({
      method: 'POST',
      url: '/api/simulator/dispatch',
      payload: {
        senderPhone: '6281234567890',
        senderName: 'Raffa',
        messageText: '!brat spy bot',
      },
    });
    expect(stickerRes.statusCode).toBe(200);
    const stickerBody = stickerRes.json();
    expect(stickerBody.outboundMessages[0].type).toBe('sticker');
    expect(stickerBody.outboundMessages[0].dataUrl).toMatch(/^data:image\/webp;base64,/);

    const b64Res = await built.app.inject({
      method: 'POST',
      url: '/api/simulator/dispatch',
      payload: {
        senderPhone: '6281234567890',
        senderName: 'Raffa',
        messageText: '!ebase64 SPY WA Bot',
      },
    });
    expect(b64Res.statusCode).toBe(200);
    expect(b64Res.json().outboundMessages[0].text).toContain('U1BZIFdBIEJvdA==');
  });
});
