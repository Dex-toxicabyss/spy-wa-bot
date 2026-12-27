const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/gu, ' ');
}

export function responseKeywordMatches(message: string, keyword: string): boolean {
  const text = normalize(message);
  const trigger = normalize(keyword);
  if (!text || !trigger) return false;
  let index = text.indexOf(trigger);
  while (index !== -1) {
    const before = index > 0 ? text[index - 1] : undefined;
    const after = text[index + trigger.length];
    if ((!before || !WORD_CHARACTER.test(before)) && (!after || !WORD_CHARACTER.test(after))) {
      return true;
    }
    index = text.indexOf(trigger, index + 1);
  }
  return false;
}

export function bestResponseKeyword<T extends { keyword: string }>(
  rules: Iterable<T>, message: string,
): T | null {
  let best: T | null = null;
  for (const rule of rules) {
    if (!responseKeywordMatches(message, rule.keyword)) continue;
    if (!best || normalize(rule.keyword).length > normalize(best.keyword).length ||
      (normalize(rule.keyword).length === normalize(best.keyword).length &&
        rule.keyword.localeCompare(best.keyword) < 0)) {
      best = rule;
    }
  }
  return best;
}
