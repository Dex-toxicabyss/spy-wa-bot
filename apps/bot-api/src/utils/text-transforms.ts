export type TargetVowel = 'a' | 'e' | 'i' | 'o' | 'u';

export function transformVowel(input: string, target: TargetVowel): string {
  const upper = target.toUpperCase();
  return input
    .replace(/[aiueo]/g, target)
    .replace(/[AIUEO]/g, upper);
}

const ALAY_MAP: Record<string, string> = {
  a: '4',
  e: '3',
  i: '1',
  o: '0',
  s: '5',
  g: '9',
  t: '7',
};

export function toAlayText(input: string): string {
  return Array.from(input)
    .map((ch, idx) => {
      const lower = ch.toLowerCase();
      if (idx % 2 === 1 && ALAY_MAP[lower]) {
        return ALAY_MAP[lower];
      }
      return idx % 2 === 0 ? ch.toUpperCase() : ch.toLowerCase();
    })
    .join('');
}

export function makeReadMore(before: string, after: string): string {
  const hiddenGap = '\u200B'.repeat(4001);
  return `${before.trim()}${hiddenGap}\n${after.trim()}`;
}

export function caesarCipher(input: string, shift: number): string {
  const norm = ((shift % 26) + 26) % 26;
  return input.replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + norm) % 26) + base);
  });
}
