import type { CommandCategory, SimulatorOutboundMessage } from '@spy/shared';
import { create } from 'zustand';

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
  simulatorHistory: SimulatorTurn[];
  setCommandSearch: (val: string) => void;
  setCommandCategory: (val: CommandCategory | 'ALL') => void;
  setCommandAdapterFilter: (val: 'all' | 'cloud' | 'baileys') => void;
  setCommandStatusFilter: (val: 'all' | 'enabled' | 'disabled') => void;
  setPaletteOpen: (open: boolean) => void;
  appendSimulatorTurns: (turns: SimulatorTurn[]) => void;
  clearSimulatorHistory: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  commandSearch: '',
  commandCategory: 'ALL',
  commandAdapterFilter: 'all',
  commandStatusFilter: 'all',
  paletteOpen: false,
  simulatorHistory: [],
  setCommandSearch: (commandSearch) => set({ commandSearch }),
  setCommandCategory: (commandCategory) => set({ commandCategory }),
  setCommandAdapterFilter: (commandAdapterFilter) => set({ commandAdapterFilter }),
  setCommandStatusFilter: (commandStatusFilter) => set({ commandStatusFilter }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  appendSimulatorTurns: (turns) =>
    set((state) => ({ simulatorHistory: [...state.simulatorHistory, ...turns] })),
  clearSimulatorHistory: () => set({ simulatorHistory: [] }),
}));
