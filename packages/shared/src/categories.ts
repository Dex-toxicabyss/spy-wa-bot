import { z } from 'zod';

export const COMMAND_CATEGORIES = [
  'MAIN',
  'USER',
  'FUN',
  'RAMALAN',
  'SEARCH',
  'ANIME',
  'DOWNLOADER',
  'GAME',
  'ANONYMOUS',
  'STICKER',
  'MEDIA',
  'TOOLS',
  'MAKER',
  'GROUP',
  'OWNER',
] as const;

export const CommandCategorySchema = z.enum(COMMAND_CATEGORIES);
export type CommandCategory = z.infer<typeof CommandCategorySchema>;

export interface CategoryMeta {
  id: CommandCategory;
  label: string;
  description: string;
  defaultCloudApiSupported: boolean;
}

export const CATEGORY_METADATA: Record<CommandCategory, CategoryMeta> = {
  MAIN: {
    id: 'MAIN',
    label: 'Main & Info',
    description: 'Core !menu box directory, system runtime, rules, owner info, and registration.',
    defaultCloudApiSupported: true,
  },
  USER: {
    id: 'USER',
    label: 'User & Economy',
    description: 'Daily claims, limits, shop, buy, atomic redeem codes, transfers, and leaderboards.',
    defaultCloudApiSupported: true,
  },
  FUN: {
    id: 'FUN',
    label: 'Fun & Entertainment',
    description: 'Text vowel transforms, khodam checker, truth/dare, pantun, quotes, and rates.',
    defaultCloudApiSupported: true,
  },
  RAMALAN: {
    id: 'RAMALAN',
    label: 'Ramalan & Primbon',
    description: 'Accurate Javanese Weton + Neptu, zodiak, shio, artinama, and dream readings.',
    defaultCloudApiSupported: true,
  },
  SEARCH: {
    id: 'SEARCH',
    label: 'Search & Knowledge',
    description: 'Al-Quran (equran.id), prayer times, BMKG earthquakes, Wikipedia, IP, and lyrics.',
    defaultCloudApiSupported: true,
  },
  ANIME: {
    id: 'ANIME',
    label: 'Anime & Manga',
    description: 'Waifu, husbu, random anime, anime quotes, character lookup, and seasonal schedules.',
    defaultCloudApiSupported: true,
  },
  DOWNLOADER: {
    id: 'DOWNLOADER',
    label: 'Downloader & Streaming',
    description: 'YouTube search (yt-search), TikTok, IG, Spotify, Pinterest, and link parsers.',
    defaultCloudApiSupported: true,
  },
  GAME: {
    id: 'GAME',
    label: 'Interactive Games',
    description: 'Redis-backed stateful quizzes, Family 100, math duels, hints, and fuzzy matching.',
    defaultCloudApiSupported: true,
  },
  ANONYMOUS: {
    id: 'ANONYMOUS',
    label: 'Anonymous Chat',
    description: 'Redis matchmaking queue, anonymous relay, gender prefs, and partner reports.',
    defaultCloudApiSupported: true,
  },
  STICKER: {
    id: 'STICKER',
    label: 'Sticker Studio',
    description: '512x512 WebP stickers via sharp, brat, qc, ttp, attp, smeme, and sticker packs.',
    defaultCloudApiSupported: true,
  },
  MEDIA: {
    id: 'MEDIA',
    label: 'Media & Audio Worker',
    description: 'BullMQ + FFmpeg audio filters, PDF export (topdf), blur, and voice conversions.',
    defaultCloudApiSupported: true,
  },
  TOOLS: {
    id: 'TOOLS',
    label: 'Tools & Encoders',
    description: 'QR/Barcode (bwip-js), weather, translate, base64/hex, shortlinks, nulis, and folio.',
    defaultCloudApiSupported: true,
  },
  MAKER: {
    id: 'MAKER',
    label: 'Image Maker',
    description: 'Fake reply cards, carbon snippets, certificates, banners, and wanted posters.',
    defaultCloudApiSupported: true,
  },
  GROUP: {
    id: 'GROUP',
    label: 'Group Moderation',
    description: 'Baileys-only WhatsApp group commands safely isolated by the Adapter Pattern.',
    defaultCloudApiSupported: false,
  },
  OWNER: {
    id: 'OWNER',
    label: 'Owner & System',
    description: 'Admin user/redeem/auto-respon controls, modes, broadcasts, and Baileys status tools.',
    defaultCloudApiSupported: true,
  },
};
