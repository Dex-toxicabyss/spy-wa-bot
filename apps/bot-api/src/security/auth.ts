import crypto from 'node:crypto';
import type { AuthSessionDto } from '@spy/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualText(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedBuf = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedBuf = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function timingSafeEqualHash(providedRaw: string, expectedSha256Hex: string): boolean {
  if (!providedRaw || !expectedSha256Hex) return false;
  const providedBuf = crypto.createHash('sha256').update(providedRaw, 'utf8').digest();
  const expectedBuf = Buffer.from(expectedSha256Hex, 'hex');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function extractAdminKey(request?: FastifyRequest): string {
  if (!request) return '';
  const headerKey = request.headers['x-admin-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

export function extractBotToken(request: FastifyRequest): string {
  const token = request.headers['x-bot-token'];
  return typeof token === 'string' ? token.trim() : '';
}

export function resolveAuthSession(
  env: AppEnv,
  request: FastifyRequest | undefined,
  activeUserBots: number,
): AuthSessionDto {
  const configuredKey = env.ADMIN_API_KEY.trim();
  const adminKeyConfigured = configuredKey.length > 0;
  const authRequired = env.NODE_ENV === 'production' || adminKeyConfigured;

  let isAdmin = false;
  if (!authRequired) {
    isAdmin = true;
  } else if (adminKeyConfigured) {
    isAdmin = timingSafeEqualText(extractAdminKey(request), configuredKey);
  }

  return {
    authRequired,
    adminKeyConfigured,
    isAdmin,
    multiBotEnabled: env.MULTI_BOT_ENABLED,
    maxUserBots: env.MAX_USER_BOTS,
    activeUserBots,
    freeMaxBotsPerUser: env.FREE_MAX_BOTS_PER_USER,
    premiumMaxBotsPerUser: env.PREMIUM_MAX_BOTS_PER_USER,
  };
}

export function requireAdmin(
  env: AppEnv,
  request: FastifyRequest,
  reply: FastifyReply,
): boolean {
  const configuredKey = env.ADMIN_API_KEY.trim();
  const adminKeyConfigured = configuredKey.length > 0;
  const authRequired = env.NODE_ENV === 'production' || adminKeyConfigured;

  if (!authRequired) return true;

  if (!adminKeyConfigured) {
    void reply.code(403).send({
      error: 'Panel Admin terkunci. Set variabel ADMIN_API_KEY di Railway Variables terlebih dahulu.',
    });
    return false;
  }

  if (!timingSafeEqualText(extractAdminKey(request), configuredKey)) {
    void reply.code(401).send({
      error: 'Akses ditolak: Admin API Key tidak valid atau belum login.',
    });
    return false;
  }

  return true;
}
