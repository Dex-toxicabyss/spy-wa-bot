import type { CommandCategory, SimulatorOutboundMessage } from '@spy/shared';
import { create } from 'zustand';

const ADMIN_KEY_STORAGE = 'spy_admin_key';
const BOT_TOKENS_STORAGE = 'spy_hosted_bot_tokens';

function readStoredAdminKey(): string {
  try {
    return typeof window !== 'undefined'
      ? (window.localStorage.getItem(ADMIN_KEY_STORAGE) ?? '')
      : '';
  } catch {
    return '';
  }
}

function readStoredBotTokens(): Record<string, string> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(BOT_TOKENS_STORAGE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

export interface SimulatorTurn {
  id: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  text?: string;
  outbound?: SimulatorOutboundMessage;
  status?: string;
  latencyMs?: number;
  webhookPayloadSample?: unknown;
  timestamp: string;
}

interface UiState {
  commandSearch: string;
  commandCategory: CommandCategory | 'ALL';
  commandAdapterFilter: 'all' | 'cloud' | 'baileys';
  commandStatusFilter: 'all' | 'enabled' | 'disabled';
  paletteOpen: boolean;
  adminLoginOpen: boolean;
  adminKey: string;
  savedBotTokens: Record<string, string>;
  simulatorHistory: SimulatorTurn[];
  setCommandSearch: (val: string) => void;
  setCommandCategory: (val: CommandCategory | 'ALL') => void;
  setCommandAdapterFilter: (val: 'all' | 'cloud' | 'baileys') => void;
  setCommandStatusFilter: (val: 'all' | 'enabled' | 'disabled') => void;
  setPaletteOpen: (open: boolean) => void;
  setAdminLoginOpen: (open: boolean) => void;
  setAdminKey: (key: string) => void;
  clearAdminKey: () => void;
  saveBotToken: (botId: string, token: string) => void;
  removeBotToken: (botId: string) => void;
  appendSimulatorTurns: (turns: SimulatorTurn[]) => void;
  clearSimulatorHistory: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  commandSearch: '',
  commandCategory: 'ALL',
  commandAdapterFilter: 'all',
  commandStatusFilter: 'all',
  paletteOpen: false,
  adminLoginOpen: false,
  adminKey: readStoredAdminKey(),
  savedBotTokens: readStoredBotTokens(),
  simulatorHistory: [],
  setCommandSearch: (commandSearch) => set({ commandSearch }),
  setCommandCategory: (commandCategory) => set({ commandCategory }),
  setCommandAdapterFilter: (commandAdapterFilter) => set({ commandAdapterFilter }),
  setCommandStatusFilter: (commandStatusFilter) => set({ commandStatusFilter }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setAdminLoginOpen: (adminLoginOpen) => set({ adminLoginOpen }),
  setAdminKey: (key) => {
    const clean = key.trim();
    try {
      if (typeof window !== 'undefined') {
        if (clean) window.localStorage.setItem(ADMIN_KEY_STORAGE, clean);
        else window.localStorage.removeItem(ADMIN_KEY_STORAGE);
      }
    } catch {
      // ignore storage quota errors
    }
    set({ adminKey: clean });
  },
  clearAdminKey: () => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(ADMIN_KEY_STORAGE);
      }
    } catch {
      // ignore
    }
    set({ adminKey: '' });
  },
  saveBotToken: (botId, token) =>
    set((state) => {
      const next = { ...state.savedBotTokens, [botId]: token.trim() };
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(BOT_TOKENS_STORAGE, JSON.stringify(next));
        }
      } catch {
        // ignore
      }
      return { savedBotTokens: next };
    }),
  removeBotToken: (botId) =>
    set((state) => {
      const next = { ...state.savedBotTokens };
      delete next[botId];
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(BOT_TOKENS_STORAGE, JSON.stringify(next));
        }
      } catch {
        // ignore
      }
      return { savedBotTokens: next };
    }),
  appendSimulatorTurns: (turns) =>
    set((state) => ({ simulatorHistory: [...state.simulatorHistory, ...turns] })),
  clearSimulatorHistory: () => set({ simulatorHistory: [] }),
}));
