import type {
  AnonSessionDto,
  AutoResponDto,
  BaileysStatusDto,
  BotConfigDto,
  BotConfigUpdateDto,
  BotUserDto,
  BroadcastRequestDto,
  CommandMetadata,
  CommandUpdateDto,
  DashboardOverviewDto,
  MessageLogDto,
  QueueStatsDto,
  RedeemCodeDto,
  SimulatorDispatchDto,
  SimulatorDispatchResultDto,
  UpdateBotUserDto,
} from '@spy/shared';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env.DEV ? 'http://localhost:3001' : '');

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Request failed with status ${response.status}`);
  }

  return (await response.json()) as T;
}

export interface CommandsResponse {
  total: number;
  cloudApiSupported: number;
  baileysOnly: number;
  items: CommandMetadata[];
}

export interface SettingsResponse {
  config: BotConfigDto;
  queueStats: QueueStatsDto;
  adapter: {
    active: string;
    graphVersion: string;
    phoneNumberIdConfigured: boolean;
    accessTokenConfigured: boolean;
    appSecretConfigured: boolean;
    baileysPlugin: {
      connected: boolean;
      adapter: string;
      note: string;
      unlockedCategories: string[];
    };
  };
}

export interface SessionsResponse {
  activeGames: number;
  anonSessions: AnonSessionDto[];
  redeemCodes: RedeemCodeDto[];
  autoRespon: AutoResponDto[];
  queueStats: QueueStatsDto;
}

export const spyApi = {
  getOverview: () => apiRequest<DashboardOverviewDto>('/api/overview'),
  getCommands: () => apiRequest<CommandsResponse>('/api/commands'),
  getMenuPreview: (senderName = 'Raffa') =>
    apiRequest<{ prefix: string; activeCount: number; text: string }>(
      `/api/commands/menu-preview?senderName=${encodeURIComponent(senderName)}`,
    ),
  updateCommand: (name: string, patch: CommandUpdateDto) =>
    apiRequest<CommandMetadata>(`/api/commands/${encodeURIComponent(name)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getUsers: () => apiRequest<{ total: number; items: BotUserDto[] }>('/api/users'),
  updateUser: (phone: string, patch: UpdateBotUserDto) =>
    apiRequest<BotUserDto>(`/api/users/${encodeURIComponent(phone)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getLogs: (limit = 120) =>
    apiRequest<{ total: number; items: MessageLogDto[] }>(`/api/logs?limit=${limit}`),
  getSessions: () => apiRequest<SessionsResponse>('/api/sessions'),
  getSettings: () => apiRequest<SettingsResponse>('/api/settings'),
  updateSettings: (patch: BotConfigUpdateDto) =>
    apiRequest<BotConfigDto>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  dispatchSimulator: (payload: SimulatorDispatchDto) =>
    apiRequest<SimulatorDispatchResultDto>('/api/simulator/dispatch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendBroadcast: (payload: BroadcastRequestDto) =>
    apiRequest<{ sentCount: number; recipients: string[] }>('/api/broadcast', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBaileysStatus: () => apiRequest<BaileysStatusDto>('/api/baileys/status'),
  connectBaileys: () =>
    apiRequest<{ ok: boolean; status?: BaileysStatusDto }>('/api/baileys/connect', {
      method: 'POST',
    }),
  requestBaileysPairingCode: (phoneNumber: string) =>
    apiRequest<{ code: string }>('/api/baileys/pairing-code', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    }),
  logoutBaileys: () =>
    apiRequest<{ ok: boolean }>('/api/baileys/logout', {
      method: 'POST',
    }),
};
