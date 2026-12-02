import type {
  BotConfigUpdateDto,
  BotUserDto,
  BroadcastRequestDto,
  CommandUpdateDto,
  SimulatorDispatchDto,
  UpdateBotUserDto,
} from '@spy/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { type CommandsResponse, spyApi } from './api';

export const queryKeys = {
  overview: ['overview'] as const,
  commands: ['commands'] as const,
  menuPreview: ['menu-preview'] as const,
  users: ['users'] as const,
  logs: ['logs'] as const,
  sessions: ['sessions'] as const,
  settings: ['settings'] as const,
  baileys: ['baileys'] as const,
};

export function useOverviewQuery() {
  return useQuery({
    queryKey: queryKeys.overview,
    queryFn: spyApi.getOverview,
    refetchInterval: 10_000,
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
      toast.success(`!${updated.name} ${updated.enabled ? 'enabled' : 'disabled'}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.commands });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.menuPreview });
    },
  });
}

export function useUsersQuery() {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: spyApi.getUsers,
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

export function useLogsQuery() {
  return useQuery({
    queryKey: queryKeys.logs,
    queryFn: () => spyApi.getLogs(120),
    refetchInterval: 8_000,
  });
}

export function useSessionsQuery() {
  return useQuery({
    queryKey: queryKeys.sessions,
    queryFn: spyApi.getSessions,
    refetchInterval: 10_000,
  });
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: spyApi.getSettings,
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

export function useBaileysStatusQuery() {
  return useQuery({
    queryKey: queryKeys.baileys,
    queryFn: spyApi.getBaileysStatus,
    refetchInterval: 2_500,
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
