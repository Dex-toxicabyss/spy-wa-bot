import type {
  BotConfigUpdateDto,
  BotUserDto,
  BroadcastRequestDto,
  CommandUpdateDto,
  CreateHostedBotDto,
  SimulatorDispatchDto,
  UpdateBotUserDto,
  UpdateHostedBotDto,
} from '@spy/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useUiStore } from '@/store/ui-store';
import { type CommandsResponse, spyApi } from './api';

export const queryKeys = {
  authSession: ['auth-session'] as const,
  overview: ['overview'] as const,
  rpgOverview: ['rpg-overview'] as const,
  commands: ['commands'] as const,
  menuPreview: ['menu-preview'] as const,
  users: ['users'] as const,
  logs: ['logs'] as const,
  sessions: ['sessions'] as const,
  settings: ['settings'] as const,
  baileys: ['baileys'] as const,
  hostedBots: ['hosted-bots'] as const,
  hostedBot: (botId: string) => ['hosted-bot', botId] as const,
};

export function useAuthSessionQuery() {
  const adminKey = useUiStore((s) => s.adminKey);
  return useQuery({
    queryKey: [...queryKeys.authSession, adminKey],
    queryFn: spyApi.getAuthSession,
    staleTime: 15_000,
  });
}

export function useOverviewQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.overview,
    queryFn: spyApi.getOverview,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useRpgOverviewQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.rpgOverview,
    queryFn: spyApi.getRpgOverview,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useCommandsQuery() {
  return useQuery({
    queryKey: queryKeys.commands,
    queryFn: spyApi.getCommands,
  });
}

export function useMenuPreviewQuery(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.menuPreview,
    queryFn: () => spyApi.getMenuPreview('Raffa'),
    enabled,
  });
}

export function useToggleCommandMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, patch }: { name: string; patch: CommandUpdateDto }) =>
      spyApi.updateCommand(name, patch),
    onMutate: async ({ name, patch }) => {
      await qc.cancelQueries({ queryKey: queryKeys.commands });
      const prev = qc.getQueryData<CommandsResponse>(queryKeys.commands);
      if (prev) {
        qc.setQueryData<CommandsResponse>(queryKeys.commands, {
          ...prev,
          items: prev.items.map((item) => (item.name === name ? { ...item, ...patch } : item)),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(queryKeys.commands, ctx.prev);
      }
      toast.error(err instanceof Error ? err.message : 'Failed to update command');
    },
    onSuccess: (updated) => {
      toast.success(`Command ${updated.name} ${updated.enabled ? 'enabled' : 'disabled'}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.commands });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.menuPreview });
    },
  });
}

export function useUsersQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: spyApi.getUsers,
    enabled,
  });
}

export function useUpdateUserMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ phone, patch }: { phone: string; patch: UpdateBotUserDto }) =>
      spyApi.updateUser(phone, patch),
    onMutate: async ({ phone, patch }) => {
      await qc.cancelQueries({ queryKey: queryKeys.users });
      const prev = qc.getQueryData<{ total: number; items: BotUserDto[] }>(queryKeys.users);
      if (prev) {
        qc.setQueryData(queryKeys.users, {
          ...prev,
          items: prev.items.map((u) =>
            u.phone === phone
              ? {
                  ...u,
                  ...patch,
                  points:
                    patch.points ??
                    (patch.pointsDelta ? Math.max(0, u.points + patch.pointsDelta) : u.points),
                }
              : u,
          ),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(queryKeys.users, ctx.prev);
      toast.error(err instanceof Error ? err.message : 'Failed to update user');
    },
    onSuccess: (user) => {
      toast.success(`Updated user ${user.pushName}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.users });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useLogsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.logs,
    queryFn: () => spyApi.getLogs(120),
    enabled,
    refetchInterval: enabled ? 8_000 : false,
  });
}

export function useSessionsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.sessions,
    queryFn: spyApi.getSessions,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useSettingsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: spyApi.getSettings,
    enabled,
  });
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: BotConfigUpdateDto) => spyApi.updateSettings(patch),
    onSuccess: () => {
      toast.success('Platform settings saved');
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.menuPreview });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update settings');
    },
  });
}

export function useSimulatorDispatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: SimulatorDispatchDto) => spyApi.dispatchSimulator(payload),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.logs });
      void qc.invalidateQueries({ queryKey: queryKeys.users });
      void qc.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

export function useBroadcastMutation() {
  return useMutation({
    mutationFn: (payload: BroadcastRequestDto) => spyApi.sendBroadcast(payload),
    onSuccess: (res) => {
      toast.success(`Broadcast queued for ${res.sentCount} recipients`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Broadcast failed');
    },
  });
}

export function useBaileysStatusQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.baileys,
    queryFn: spyApi.getBaileysStatus,
    enabled,
    refetchInterval: enabled ? 2_500 : false,
  });
}

export function useBaileysConnectMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: spyApi.connectBaileys,
    onSuccess: () => {
      toast.success('Initializing Baileys WhatsApp Web session...');
      void qc.invalidateQueries({ queryKey: queryKeys.baileys });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to connect Baileys');
    },
  });
}

export function useBaileysPairingCodeMutation() {
  return useMutation({
    mutationFn: (phoneNumber: string) => spyApi.requestBaileysPairingCode(phoneNumber),
    onSuccess: () => {
      toast.success('Pairing code generated!');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to generate pairing code');
    },
  });
}

export function useBaileysLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: spyApi.logoutBaileys,
    onSuccess: () => {
      toast.success('Logged out WhatsApp Baileys session');
      void qc.invalidateQueries({ queryKey: queryKeys.baileys });
    },
  });
}

export function useHostedBotsQuery() {
  return useQuery({
    queryKey: queryKeys.hostedBots,
    queryFn: spyApi.listHostedBots,
    refetchInterval: 6_000,
  });
}

export function useHostedBotDetailQuery(botId: string | null, botToken?: string, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.hostedBot(botId ?? 'none'), botToken ?? ''],
    queryFn: () => spyApi.getHostedBot(botId ?? '', botToken),
    enabled: Boolean(botId && enabled),
    refetchInterval: botId && enabled ? 2_500 : false,
  });
}

export function useCreateHostedBotMutation() {
  const qc = useQueryClient();
  const saveBotToken = useUiStore((s) => s.saveBotToken);
  return useMutation({
    mutationFn: (payload: CreateHostedBotDto) => spyApi.createHostedBot(payload),
    onSuccess: (res) => {
      saveBotToken(res.bot.id, res.manageToken);
      toast.success(`Bot "${res.bot.botName}" dibuat! Scan QR untuk menautkan WhatsApp.`);
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBots });
      void qc.invalidateQueries({ queryKey: queryKeys.authSession });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Gagal membuat bot');
    },
  });
}

export function useUpdateHostedBotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      botId,
      patch,
      botToken,
    }: {
      botId: string;
      patch: UpdateHostedBotDto;
      botToken?: string;
    }) => spyApi.updateHostedBot(botId, patch, botToken),
    onSuccess: (bot) => {
      toast.success(`Konfigurasi "${bot.botName}" diperbarui`);
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBot(bot.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBots });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Gagal update konfigurasi bot');
    },
  });
}

export function useConnectHostedBotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ botId, botToken }: { botId: string; botToken?: string }) =>
      spyApi.connectHostedBot(botId, botToken),
    onSuccess: (_res, vars) => {
      toast.success('Menghubungkan sesi Baileys bot...');
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBot(vars.botId) });
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBots });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Gagal generate QR');
    },
  });
}

export function useHostedBotPairingMutation() {
  return useMutation({
    mutationFn: ({
      botId,
      phoneNumber,
      botToken,
    }: {
      botId: string;
      phoneNumber: string;
      botToken?: string;
    }) => spyApi.requestHostedBotPairing(botId, phoneNumber, botToken),
    onSuccess: () => {
      toast.success('Pairing code 8 digit siap dimasukkan di WhatsApp!');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Gagal membuat pairing code');
    },
  });
}

export function useLogoutHostedBotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ botId, botToken }: { botId: string; botToken?: string }) =>
      spyApi.logoutHostedBot(botId, botToken),
    onSuccess: (_res, vars) => {
      toast.success('Sesi WhatsApp bot diputuskan');
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBot(vars.botId) });
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBots });
    },
  });
}

export function useDeleteHostedBotMutation() {
  const qc = useQueryClient();
  const removeBotToken = useUiStore((s) => s.removeBotToken);
  return useMutation({
    mutationFn: ({ botId, botToken }: { botId: string; botToken?: string }) =>
      spyApi.deleteHostedBot(botId, botToken),
    onSuccess: (_res, vars) => {
      removeBotToken(vars.botId);
      toast.success('Bot berhasil dihapus dari server');
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBots });
      void qc.invalidateQueries({ queryKey: queryKeys.authSession });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus bot');
    },
  });
}

export function useSimulateHostedBotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      botId,
      payload,
      botToken,
    }: {
      botId: string;
      payload: SimulatorDispatchDto;
      botToken?: string;
    }) => spyApi.simulateHostedBot(botId, payload, botToken),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.hostedBot(vars.botId) });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Simulasi bot gagal');
    },
  });
}
