export function normalizeAutoResponPhone(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  const phone = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  return /^62\d{8,13}$/.test(phone) ? phone : null;
}

export function autoResponKey(keyword: string, targetPhone?: string): string {
  const clean = keyword.trim().toLowerCase();
  return targetPhone ? `@${targetPhone}|${clean}` : clean;
}

export function decodeAutoResponKey(key: string): { keyword: string; targetPhone?: string } {
  const match = key.match(/^@(62\d{8,13})\|(.+)$/);
  return match ? { keyword: match[2]!, targetPhone: match[1]! } : { keyword: key };
}
