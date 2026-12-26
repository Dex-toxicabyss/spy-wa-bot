const EXPLICIT_LINK = /\b(?:https?:\/\/|www\.)[^\s<>]+/i;
const BARE_DOMAIN = /(?:^|[\s([{:>])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?=$|[\s/?:#)\]}>.,!])/i;

export function containsExternalLink(text: string): boolean {
  return EXPLICIT_LINK.test(text) || BARE_DOMAIN.test(text);
}
