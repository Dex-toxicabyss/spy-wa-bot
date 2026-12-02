import { MetaWebhookPayloadSchema } from '@spy/shared';
import type { FastifyInstance } from 'fastify';
import type { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.js';
import type { AppEnv } from '../config/env.js';
import type { DispatchQueueController } from '../workers/media-worker.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export interface WebhookRouteDeps {
  env: AppEnv;
  whatsappAdapter: WhatsAppCloudAdapter;
  queue: DispatchQueueController;
}

export async function registerWebhookRoutes(
  app: FastifyInstance,
  deps: WebhookRouteDeps,
): Promise<void> {
  await app.register(async (webhookScope) => {
    // Capture exact raw UTF-8 payload buffer for Meta X-Hub-Signature-256 HMAC verification
    webhookScope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (req, body, done) => {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
        req.rawBody = buf;
        try {
          const parsed = buf.length > 0 ? JSON.parse(buf.toString('utf8')) : {};
          done(null, parsed);
        } catch (err) {
          done(err as Error);
        }
      },
    );

    webhookScope.get('/webhook/whatsapp', async (request, reply) => {
      const query = request.query as Record<string, string | undefined>;
      const mode = query['hub.mode'];
      const verifyToken = query['hub.verify_token'];
      const challenge = query['hub.challenge'];

      if (mode === 'subscribe' && verifyToken === deps.env.WHATSAPP_VERIFY_TOKEN && challenge) {
        return reply.code(200).type('text/plain').send(challenge);
      }

      return reply.code(403).send({
        error: 'Webhook verification failed',
      });
    });

    webhookScope.post('/webhook/whatsapp', async (request, reply) => {
      const signature = request.headers['x-hub-signature-256'];
      const sigStr = Array.isArray(signature) ? signature[0] : signature;
      const rawBody = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}));

      if (!deps.whatsappAdapter.verifyWebhookSignature(rawBody, sigStr)) {
        return reply.code(401).send({
          error: 'Invalid X-Hub-Signature-256 signature',
        });
      }

      const parsed = MetaWebhookPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid Meta WhatsApp Cloud API webhook payload',
          issues: parsed.error.issues,
        });
      }

      // Immediate 200 OK acknowledgement before async queue dispatch
      void deps.queue.enqueueWebhook({
        payload: parsed.data,
        receivedAt: new Date().toISOString(),
      });

      return reply.code(200).send({
        status: 'ok',
        receivedAt: new Date().toISOString(),
      });
    });
  });
}
