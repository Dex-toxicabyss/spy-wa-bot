import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: '../../.env' });
dotenv.config();

function normalizeIndonesianPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  BOT_STORAGE_MODE: z.enum(['auto', 'postgres', 'memory']).default('auto'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  WHATSAPP_ADAPTER: z.enum(['cloud', 'baileys', 'both']).default('cloud'),
  BAILEYS_AUTH_DIR: z.string().default('baileys_auth'),
  WHATSAPP_GRAPH_VERSION: z.string().default('v21.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default('demo_phone_number_id'),
  WHATSAPP_ACCESS_TOKEN: z.string().default(''),
  WHATSAPP_VERIFY_TOKEN: z.string().default('spy_wa_verify_token_2025'),
  WHATSAPP_APP_SECRET: z.string().default(''),
  WHATSAPP_DRY_RUN: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  BOT_NAME: z.string().default('SPY'),
  BOT_PREFIX: z.string().default('!'),
  BOT_OWNER_NUMBERS: z
    .string()
    .default('6281234567890')
    .transform((val) =>
      val
        .split(',')
        .map(normalizeIndonesianPhone)
        .filter(Boolean),
    ),
  BOT_KING_OWNER_NUMBER: z.string().optional().transform((value) =>
    value ? normalizeIndonesianPhone(value) : undefined,
  ),
  BOT_KING_OWNER_NAME: z.string().default('KING YU RUI ZHEN'),
  ADMIN_API_KEY: z.string().default(''),
  MULTI_BOT_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  MAX_USER_BOTS: z.coerce.number().int().min(0).max(50).default(20),
  FREE_MAX_BOTS_PER_USER: z.coerce.number().int().min(0).max(20).default(3),
  PREMIUM_MAX_BOTS_PER_USER: z.coerce.number().int().min(1).max(50).default(10),
  GEMINI_API_KEY: z.string().default(''),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): AppEnv {
  const env = EnvSchema.parse(process.env);
  if (env.BOT_KING_OWNER_NUMBER) {
    env.BOT_OWNER_NUMBERS = [...new Set([...env.BOT_OWNER_NUMBERS, env.BOT_KING_OWNER_NUMBER])];
  }
  return env;
}
