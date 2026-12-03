import type { VipTier } from '@spy/shared';
import type { BotUserMutation } from './types.js';

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 6) return '***';
  return `${digits.slice(0, 5)}${'*'.repeat(Math.max(3, digits.length - 8))}${digits.slice(-3)}`;
}

export function safeBigIntToNumber(val: bigint | number | null | undefined): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'bigint') {
    const capped = val > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : val;
    return Math.max(0, Number(capped));
  }
  return 0;
}

export function computeLevelFromExp(exp: number): number {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, exp) / 100)) + 1);
}

const ITEM_RARITY_MAP: Record<string, string> = {
  mythic_crate: 'LEGENDARY',
  dragon_pickaxe: 'EPIC',
  golden_rod: 'EPIC',
  diamond: 'RARE',
  lucky_charm: 'RARE',
  pickaxe: 'UNCOMMON',
  fishing_rod: 'UNCOMMON',
};

export function inferItemRarity(itemCode: string): string {
  const key = itemCode.trim().toLowerCase();
  return ITEM_RARITY_MAP[key] ?? 'COMMON';
}

export function resolveVipPatch(
  patch: Pick<BotUserMutation, 'premium' | 'vipTier'>,
  currentPremium: boolean,
  currentTier: VipTier,
): { premium: boolean; vipTier: VipTier } {
  if (patch.vipTier !== undefined) {
    return {
      vipTier: patch.vipTier,
      premium: patch.vipTier !== 'FREE',
    };
  }
  if (patch.premium !== undefined) {
    return {
      premium: patch.premium,
      vipTier: patch.premium ? (currentTier === 'FREE' ? 'PRO' : currentTier) : 'FREE',
    };
  }
  return { premium: currentPremium, vipTier: currentTier };
}
