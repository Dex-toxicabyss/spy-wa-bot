import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: '../../.env' });
dotenv.config();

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
        .map((s) => s.trim())
        .filter(Boolean),
    ),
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
  return EnvSchema.parse(process.env);
}
