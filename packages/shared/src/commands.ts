import { z } from 'zod';
import { CommandCategorySchema } from './categories.js';

export const AdapterTargetSchema = z.enum(['whatsapp-cloud', 'baileys']);
export type AdapterTarget = z.infer<typeof AdapterTargetSchema>;

export const CommandAccessLevelSchema = z.enum(['public', 'registered', 'premium', 'owner']);
export type CommandAccessLevel = z.infer<typeof CommandAccessLevelSchema>;

export const CommandMinPlanSchema = z.enum(['FREE', 'PRO', 'ULTIMATE']);
export type CommandMinPlan = z.infer<typeof CommandMinPlanSchema>;

export const CommandBanRiskSchema = z.enum(['none', 'low', 'medium', 'high']);
export type CommandBanRisk = z.infer<typeof CommandBanRiskSchema>;

export const CommandMetadataSchema = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  category: CommandCategorySchema,
  description: z.string().min(1),
  usage: z.string().min(1),
  example: z.string().min(1),
  cloudApiSupported: z.boolean(),
  requiredAdapter: AdapterTargetSchema,
  unavailableReason: z.string().optional(),
  enabled: z.boolean().default(true),
  cooldownSeconds: z.number().int().min(0).default(3),
  limitCost: z.number().int().min(0).default(0),
  coinCost: z.number().int().min(0).default(0),
  accessLevel: CommandAccessLevelSchema.default('public'),
  minPlan: CommandMinPlanSchema.optional(),
  banRisk: CommandBanRiskSchema.optional(),
  groupOnly: z.boolean().optional(),
  adminOnly: z.boolean().optional(),
  botAdminRequired: z.boolean().optional(),
  requiresMedia: z.boolean().default(false),
  usageCount: z.number().int().min(0).default(0),
});

export type CommandMetadata = z.infer<typeof CommandMetadataSchema>;

export const CommandUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  cooldownSeconds: z.number().int().min(0).max(3600).optional(),
  limitCost: z.number().int().min(0).max(1000).optional(),
  coinCost: z.number().int().min(0).max(1000000).optional(),
  accessLevel: CommandAccessLevelSchema.optional(),
});

export type CommandUpdateDto = z.infer<typeof CommandUpdateSchema>;
