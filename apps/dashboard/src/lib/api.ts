import type {
  AnonSessionDto,
  AuthSessionDto,
  AutoResponDto,
  BaileysStatusDto,
  BotConfigDto,
  BotConfigUpdateDto,
  BotUserDto,
  BroadcastRequestDto,
  CommandMetadata,
  CommandUpdateDto,
  CreateHostedBotDto,
  DashboardOverviewDto,
  HostedBotDetailDto,
  HostedBotPublicDto,
  MessageLogDto,
  QueueStatsDto,
  RedeemCodeDto,
  RpgDashboardOverviewDto,
  SimulatorDispatchDto,
  SimulatorDispatchResultDto,
  UpdateBotUserDto,
  UpdateHostedBotDto,
} from '@spy/shared';
import { useUiStore } from '@/store/ui-store';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env.DEV ? 'http://localhost:3001' : '');

async function apiRequest<T>(path: string, init?: RequestInit & { botToken?: string }): Promise<T> {
  const adminKey = useUiStore.getState().adminKey;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(adminKey ? { 'X-Admin-Key': adminKey } : {}),
      ...(init?.botToken ? { 'X-Bot-Token': init.botToken } : {}),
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
  activePrefix?: string;
  cloudApiSupported: number;
  baileysOnly: number;
  items: CommandMetadata[];
}

export interface HostedBotsListResponse {
  enabled: boolean;
  maxUserBots: number;
  freeMaxBotsPerUser?: number;
  premiumMaxBotsPerUser?: number;
  total: number;
  items: HostedBotPublicDto[];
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
  getAuthSession: () => apiRequest<AuthSessionDto>('/api/auth/session'),
  verifyAdminKey: (key: string) =>
    apiRequest<{ ok: boolean } & AuthSessionDto>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  getOverview: () => apiRequest<DashboardOverviewDto>('/api/overview'),
  getRpgOverview: () => apiRequest<RpgDashboardOverviewDto>('/api/rpg/overview'),
  getCommands: () => apiRequest<CommandsResponse>('/api/commands'),
  getMenuPreview: (senderName = 'Raffa', prefix?: string, botName?: string) => {
    const params = new URLSearchParams({ senderName });
    if (prefix) params.set('prefix', prefix);
    if (botName) params.set('botName', botName);
    return apiRequest<{ prefix: string; activeCount: number; text: string }>(
      `/api/commands/menu-preview?${params.toString()}`,
    );
  },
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
    apiRequest<{ ok: boolean; status?: BaileysStatusDto }>('/api/baileys/logout', {
      method: 'POST',
    }),
  listHostedBots: () => apiRequest<HostedBotsListResponse>('/api/bots'),
  createHostedBot: (payload: CreateHostedBotDto) =>
    apiRequest<{ bot: HostedBotDetailDto; manageToken: string }>('/api/bots', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getHostedBot: (botId: string, botToken?: string) =>
    apiRequest<HostedBotDetailDto>(`/api/bots/${encodeURIComponent(botId)}`, { botToken }),
  updateHostedBot: (botId: string, patch: UpdateHostedBotDto, botToken?: string) =>
    apiRequest<HostedBotDetailDto>(`/api/bots/${encodeURIComponent(botId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
      botToken,
    }),
  connectHostedBot: (botId: string, botToken?: string) =>
    apiRequest<{ ok: boolean; status: BaileysStatusDto }>(
      `/api/bots/${encodeURIComponent(botId)}/connect`,
      { method: 'POST', botToken },
    ),
  requestHostedBotPairing: (botId: string, phoneNumber: string, botToken?: string) =>
    apiRequest<{ code: string }>(`/api/bots/${encodeURIComponent(botId)}/pairing-code`, {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
      botToken,
    }),
  logoutHostedBot: (botId: string, botToken?: string) =>
    apiRequest<{ ok: boolean; status: BaileysStatusDto }>(
      `/api/bots/${encodeURIComponent(botId)}/logout`,
      { method: 'POST', botToken },
    ),
  deleteHostedBot: (botId: string, botToken?: string) =>
    apiRequest<{ ok: boolean }>(`/api/bots/${encodeURIComponent(botId)}`, {
      method: 'DELETE',
      botToken,
    }),
  simulateHostedBot: (botId: string, payload: SimulatorDispatchDto, botToken?: string) =>
    apiRequest<SimulatorDispatchResultDto>(`/api/bots/${encodeURIComponent(botId)}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
      botToken,
    }),
};
