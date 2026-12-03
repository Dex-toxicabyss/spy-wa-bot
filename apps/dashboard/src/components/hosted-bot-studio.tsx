import { zodResolver } from '@hookform/resolvers/zod';
import type { HostedBotPublicDto } from '@spy/shared';
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  LogOut,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Smartphone,
  Trash2,
  Unlock,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { spyApi } from '@/lib/api';
import {
  useAuthSessionQuery,
  useConnectHostedBotMutation,
  useCreateHostedBotMutation,
  useDeleteHostedBotMutation,
  useHostedBotDetailQuery,
  useHostedBotPairingMutation,
  useHostedBotsQuery,
  useLogoutHostedBotMutation,
  useSimulateHostedBotMutation,
  useUpdateHostedBotMutation,
} from '@/lib/queries';
import { useUiStore } from '@/store/ui-store';

const CreateBotFormSchema = z.object({
  botName: z.string().trim().min(2, 'Minimal 2 karakter').max(32),
  prefix: z
    .string()
    .trim()
    .min(1, 'Wajib diisi')
    .max(2, 'Maksimal 2 karakter')
    .refine((v) => !/\s/.test(v), 'Tanpa spasi'),
  ownerPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length >= 8 && v.length <= 16, 'Nomor WA 8-16 digit (contoh 62812...)'),
  mode: z.enum(['public', 'self', 'onlypremium']),
});
type CreateBotFormValues = z.infer<typeof CreateBotFormSchema>;

const STATUS_BADGES = {
  connected: { label: 'CONNECTED', className: 'bg-emerald-600 text-white' },
  qr_ready: { label: 'QR READY TO SCAN', className: 'bg-amber-500 text-zinc-950' },
  connecting: { label: 'CONNECTING...', className: 'bg-secondary text-secondary-foreground' },
  disconnected: { label: 'DISCONNECTED', className: 'bg-muted text-muted-foreground' },
  error: { label: 'ERROR', className: 'bg-destructive text-white' },
  disabled: { label: 'DISABLED', className: 'bg-muted text-muted-foreground' },
} as const;

export function HostedBotStudio() {
  const { data: auth } = useAuthSessionQuery();
  const { data: botsData, isLoading } = useHostedBotsQuery();
  const { savedBotTokens, saveBotToken } = useUiStore();

  const createMut = useCreateHostedBotMutation();
  const updateMut = useUpdateHostedBotMutation();
  const connectMut = useConnectHostedBotMutation();
  const pairingMut = useHostedBotPairingMutation();
  const logoutMut = useLogoutHostedBotMutation();
  const deleteMut = useDeleteHostedBotMutation();
  const simulateMut = useSimulateHostedBotMutation();

  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [freshTokenBanner, setFreshTokenBanner] = useState<{ botId: string; token: string } | null>(
    null,
  );
  const [copiedToken, setCopiedToken] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<HostedBotPublicDto | null>(null);
  const [unlockInput, setUnlockInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [simInput, setSimInput] = useState('!menu');
  const [simOutput, setSimOutput] = useState<string | null>(null);

  const [editName, setEditName] = useState('');
  const [editPrefix, setEditPrefix] = useState('!');
  const [editOwner, setEditOwner] = useState('');
  const [editMode, setEditMode] = useState<'public' | 'self' | 'onlypremium'>('public');

  const isAdmin = Boolean(auth?.isAdmin);
  const items = botsData?.items ?? [];

  useEffect(() => {
    if (selectedBotId) return;
    const ownedFirst = items.find((b) => Boolean(savedBotTokens[b.id]) || isAdmin);
    if (ownedFirst) {
      setSelectedBotId(ownedFirst.id);
    }
  }, [items, savedBotTokens, isAdmin, selectedBotId]);

  const activeToken = selectedBotId ? savedBotTokens[selectedBotId] : undefined;
  const canAccessSelected = Boolean(selectedBotId && (activeToken || isAdmin));

  const { data: detail, error: detailError } = useHostedBotDetailQuery(
    selectedBotId,
    activeToken,
    canAccessSelected,
  );

  useEffect(() => {
    if (!detail) return;
    setEditName(detail.botName);
    setEditPrefix(detail.prefix);
    setEditOwner(detail.ownerPhone);
    setEditMode(detail.mode);
    setPairingPhone((prev) => prev || detail.ownerPhone);
    setSimInput(`${detail.prefix}menu`);
  }, [detail]);

  const form = useForm<CreateBotFormValues>({
    resolver: zodResolver(CreateBotFormSchema),
    defaultValues: {
      botName: '',
      prefix: '!',
      ownerPhone: '',
      mode: 'public',
    },
  });

  const onCreateSubmit = form.handleSubmit(async (values) => {
    const res = await createMut.mutateAsync(values);
    setSelectedBotId(res.bot.id);
    setFreshTokenBanner({ botId: res.bot.id, token: res.manageToken });
    setPairingCode(null);
    setSimOutput(null);
    form.reset({ botName: '', prefix: '!', ownerPhone: '', mode: 'public' });
  });

  const handleCopyToken = async (token: string) => {
    await navigator.clipboard.writeText(token);
    setCopiedToken(true);
    toast.success('Manage Token disalin!');
    setTimeout(() => setCopiedToken(false), 1800);
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTarget || !unlockInput.trim()) return;
    setUnlocking(true);
    try {
      await spyApi.getHostedBot(unlockTarget.id, unlockInput.trim());
      saveBotToken(unlockTarget.id, unlockInput.trim());
      setSelectedBotId(unlockTarget.id);
      setUnlockTarget(null);
      setUnlockInput('');
      toast.success(`Bot "${unlockTarget.botName}" berhasil dibuka!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Manage Token salah');
    } finally {
      setUnlocking(false);
    }
  };

  const handlePairingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBotId) return;
    const res = await pairingMut.mutateAsync({
      botId: selectedBotId,
      phoneNumber: pairingPhone,
      botToken: activeToken,
    });
    setPairingCode(res.code);
  };

  const handleRunSim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBotId || !detail) return;
    const res = await simulateMut.mutateAsync({
      botId: selectedBotId,
      botToken: activeToken,
      payload: {
        senderPhone: detail.ownerPhone,
        senderName: detail.botName,
        messageText: simInput,
        messageType: 'text',
      },
    });
    const text = res.outboundMessages.map((m) => m.text || m.caption || `[${m.type}]`).join('\n\n');
    setSimOutput(text || 'Tidak ada balasan');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Create Your Own WhatsApp Bot</h1>
          <p className="text-sm text-muted-foreground">
            Buat instance bot WhatsApp pribadi dengan nama, prefix, dan nomor owner sendiri, lalu
            scan QR pakai WhatsApp masing-masing (terisolasi dari bot utama).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="w-fit font-mono text-xs tabular-nums">
            FREE: maks {botsData?.freeMaxBotsPerUser ?? auth?.freeMaxBotsPerUser ?? 3} bot •
            PRO/ULTIMATE: {botsData?.premiumMaxBotsPerUser ?? auth?.premiumMaxBotsPerUser ?? 10} bot
          </Badge>
          <Badge variant="secondary" className="w-fit font-mono text-xs tabular-nums">
            {botsData?.total ?? 0} / {botsData?.maxUserBots ?? 20} Server Slots
          </Badge>
        </div>
      </div>

      {botsData && !botsData.enabled ? (
        <Card className="border-amber-300 bg-amber-50">
          <CardHeader>
            <CardTitle className="text-base text-amber-950">Multi-Bot Dimatikan</CardTitle>
            <CardDescription className="text-amber-900">
              Admin menonaktifkan pendaftaran bot mandiri sementara (`MULTI_BOT_ENABLED=false`).
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Create Bot Card */}
        <Card className="border-border/80 shadow-xs lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="size-4 text-primary" />
              Buat Bot WhatsApp Baru
            </CardTitle>
            <CardDescription>
              Setiap bot punya sesi Baileys QR, prefix command, dan kontrol owner sendiri.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreateSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="create-botName" className="text-xs font-medium">
                  Nama Bot
                </label>
                <Input
                  id="create-botName"
                  placeholder="Contoh: NadiaBot"
                  {...form.register('botName')}
                />
                {form.formState.errors.botName ? (
                  <p className="text-[11px] text-destructive">
                    {form.formState.errors.botName.message}
                  </p>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="create-prefix" className="text-xs font-medium">
                    Prefix Command
                  </label>
                  <Input
                    id="create-prefix"
                    placeholder="!"
                    maxLength={2}
                    className="font-mono"
                    {...form.register('prefix')}
                  />
                  {form.formState.errors.prefix ? (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.prefix.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="create-mode" className="text-xs font-medium">
                    Mode Akses
                  </label>
                  <Select
                    value={form.watch('mode')}
                    onValueChange={(v) =>
                      form.setValue('mode', v as 'public' | 'self' | 'onlypremium')
                    }
                  >
                    <SelectTrigger id="create-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="public">Public (Semua Orang)</SelectItem>
                      <SelectItem value="self">Self (Owner Saja)</SelectItem>
                      <SelectItem value="onlypremium">Only Premium</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="create-ownerPhone" className="text-xs font-medium">
                  Nomor WA Owner Bot Kamu
                </label>
                <Input
                  id="create-ownerPhone"
                  placeholder="6281234567890"
                  className="font-mono"
                  {...form.register('ownerPhone')}
                />
                {form.formState.errors.ownerPhone ? (
                  <p className="text-[11px] text-destructive">
                    {form.formState.errors.ownerPhone.message}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Dipakai untuk hak akses command owner di bot kamu sendiri.
                  </p>
                )}
              </div>

              <Button
                type="submit"
                className="w-full gap-1.5"
                disabled={createMut.isPending || Boolean(botsData && !botsData.enabled)}
              >
                <Bot className="size-4" />
                {createMut.isPending ? 'Menyiapkan Socket Baileys...' : 'Create Bot & Generate QR'}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Active Bot Control Panel */}
        <Card className="border-emerald-200 shadow-xs lg:col-span-7">
          {detail ? (
            <>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Smartphone className="size-4 text-primary" />
                    {detail.botName}
                    <Badge variant="outline" className="font-mono text-[11px]">
                      prefix {detail.prefix}
                    </Badge>
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">
                    ID: {detail.id} • Owner: {detail.ownerPhone}
                  </CardDescription>
                </div>
                <Badge
                  className={`w-fit font-mono text-[11px] ${STATUS_BADGES[detail.baileysStatus.connectionStatus].className}`}
                >
                  {STATUS_BADGES[detail.baileysStatus.connectionStatus].label}
                </Badge>
              </CardHeader>

              <CardContent className="space-y-4">
                {freshTokenBanner && freshTokenBanner.botId === detail.id ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-0.5">
                      <div className="font-semibold">Manage Token Rahasia Bot Kamu (Simpan!)</div>
                      <div className="font-mono break-all text-[11px]">
                        {freshTokenBanner.token}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleCopyToken(freshTokenBanner.token)}
                      className="shrink-0 gap-1.5"
                    >
                      {copiedToken ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      {copiedToken ? 'Disalin' : 'Copy Token'}
                    </Button>
                  </div>
                ) : null}

                {detail.baileysStatus.lastError ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    {detail.baileysStatus.lastError}
                  </div>
                ) : null}

                <Tabs defaultValue="link" className="space-y-4">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="link">QR & Pairing WA</TabsTrigger>
                    <TabsTrigger value="config">Setting Bot</TabsTrigger>
                    <TabsTrigger value="test">Test & Logs ({detail.recentLogs.length})</TabsTrigger>
                  </TabsList>

                  <TabsContent value="link" className="space-y-4">
                    {detail.baileysStatus.connectionStatus === 'connected' &&
                    detail.baileysStatus.connectedUser ? (
                      <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 items-center justify-center rounded-full bg-emerald-600 text-white">
                            <Wifi className="size-5" />
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-emerald-950">
                              {detail.baileysStatus.connectedUser.name || 'WhatsApp Connected'}
                            </div>
                            <div className="font-mono text-xs text-emerald-800">
                              {detail.baileysStatus.connectedUser.id}
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            logoutMut.mutate({ botId: detail.id, botToken: activeToken })
                          }
                          disabled={logoutMut.isPending}
                          className="gap-1.5 border-destructive/40 text-destructive"
                        >
                          <LogOut className="size-3.5" />
                          Putus WA
                        </Button>
                      </div>
                    ) : (
                      <Tabs defaultValue="qr" className="space-y-3">
                        <TabsList>
                          <TabsTrigger value="qr" className="gap-1.5">
                            <QrCode className="size-3.5" />
                            Scan QR
                          </TabsTrigger>
                          <TabsTrigger value="code" className="gap-1.5">
                            <KeyRound className="size-3.5" />
                            Pairing Code
                          </TabsTrigger>
                        </TabsList>

                        <TabsContent
                          value="qr"
                          className="flex flex-col items-center gap-4 sm:flex-row"
                        >
                          <div className="flex size-48 shrink-0 items-center justify-center rounded-xl border bg-white p-2 shadow-xs">
                            {detail.baileysStatus.qrDataUrl ? (
                              <img
                                src={detail.baileysStatus.qrDataUrl}
                                alt={`QR ${detail.botName}`}
                                className="size-full object-contain"
                              />
                            ) : (
                              <div className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
                                <WifiOff className="size-6 opacity-50" />
                                <span>
                                  {detail.baileysStatus.connectionStatus === 'connecting'
                                    ? 'Membuat QR Code...'
                                    : 'Klik Generate QR'}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="space-y-3 text-xs text-muted-foreground">
                            <ol className="list-decimal space-y-1 pl-4 text-foreground">
                              <li>Buka WhatsApp di HP kamu.</li>
                              <li>
                                Pilih <strong>Perangkat Tertaut → Tautkan Perangkat</strong>.
                              </li>
                              <li>
                                Scan QR di samping, lalu tes kirim{' '}
                                <code className="rounded bg-muted px-1 py-0.5 font-mono">
                                  {detail.prefix}menu
                                </code>
                                .
                              </li>
                            </ol>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                onClick={() =>
                                  connectMut.mutate({ botId: detail.id, botToken: activeToken })
                                }
                                disabled={connectMut.isPending}
                                className="gap-1.5"
                              >
                                <RefreshCw
                                  className={`size-3.5 ${connectMut.isPending ? 'animate-spin' : ''}`}
                                />
                                {detail.baileysStatus.qrDataUrl
                                  ? 'Refresh QR'
                                  : 'Connect & Generate QR'}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  deleteMut.mutate({ botId: detail.id, botToken: activeToken });
                                  setSelectedBotId(null);
                                }}
                                disabled={deleteMut.isPending}
                                className="gap-1.5"
                              >
                                <Trash2 className="size-3.5" />
                                Hapus Bot
                              </Button>
                            </div>
                          </div>
                        </TabsContent>

                        <TabsContent value="code" className="space-y-3">
                          <form
                            onSubmit={(e) => void handlePairingSubmit(e)}
                            className="flex max-w-sm gap-2"
                          >
                            <Input
                              value={pairingPhone}
                              onChange={(e) => setPairingPhone(e.target.value)}
                              placeholder="6281234567890"
                              className="font-mono text-xs"
                            />
                            <Button type="submit" size="sm" disabled={pairingMut.isPending}>
                              Get Code
                            </Button>
                          </form>
                          {pairingCode ? (
                            <div className="inline-block rounded-lg border bg-emerald-50 px-4 py-2 font-mono text-xl font-bold tracking-widest text-emerald-900">
                              {pairingCode}
                            </div>
                          ) : null}
                        </TabsContent>
                      </Tabs>
                    )}
                  </TabsContent>

                  <TabsContent value="config" className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor="edit-bot-name" className="text-xs font-medium">
                          Nama Bot
                        </label>
                        <Input
                          id="edit-bot-name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="edit-bot-prefix" className="text-xs font-medium">
                          Prefix
                        </label>
                        <Input
                          id="edit-bot-prefix"
                          value={editPrefix}
                          maxLength={2}
                          className="font-mono"
                          onChange={(e) => setEditPrefix(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="edit-bot-owner" className="text-xs font-medium">
                          Nomor Owner
                        </label>
                        <Input
                          id="edit-bot-owner"
                          value={editOwner}
                          className="font-mono"
                          onChange={(e) => setEditOwner(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="edit-bot-mode" className="text-xs font-medium">
                          Mode
                        </label>
                        <Select
                          value={editMode}
                          onValueChange={(v) => setEditMode(v as 'public' | 'self' | 'onlypremium')}
                        >
                          <SelectTrigger id="edit-bot-mode">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="public">Public</SelectItem>
                            <SelectItem value="self">Self (Owner)</SelectItem>
                            <SelectItem value="onlypremium">Only Premium</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          updateMut.mutate({
                            botId: detail.id,
                            botToken: activeToken,
                            patch: {
                              botName: editName,
                              prefix: editPrefix,
                              ownerPhone: editOwner,
                              mode: editMode,
                            },
                          })
                        }
                        disabled={updateMut.isPending}
                        className="gap-1.5"
                      >
                        <Save className="size-3.5" />
                        Simpan Pengaturan Bot
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          deleteMut.mutate({ botId: detail.id, botToken: activeToken });
                          setSelectedBotId(null);
                        }}
                        disabled={deleteMut.isPending}
                        className="gap-1.5"
                      >
                        <Trash2 className="size-3.5" />
                        Hapus Bot
                      </Button>
                    </div>
                  </TabsContent>

                  <TabsContent value="test" className="space-y-4">
                    <form onSubmit={(e) => void handleRunSim(e)} className="flex gap-2">
                      <Input
                        value={simInput}
                        onChange={(e) => setSimInput(e.target.value)}
                        placeholder={`${detail.prefix}menu`}
                        className="font-mono text-xs"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={simulateMut.isPending}
                        className="gap-1.5"
                      >
                        <Play className="size-3.5" />
                        Test
                      </Button>
                    </form>
                    {simOutput ? (
                      <ScrollArea className="h-44 rounded-lg border bg-muted/40 p-3">
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                          {simOutput}
                        </pre>
                      </ScrollArea>
                    ) : null}
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground">
                        Aktivitas Terbaru ({detail.recentLogs.length})
                      </p>
                      {detail.recentLogs.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Belum ada pesan masuk.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {detail.recentLogs.slice(0, 6).map((log) => (
                            <div
                              key={log.id}
                              className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs"
                            >
                              <span className="truncate font-mono">{log.rawText}</span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {log.status}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </>
          ) : (
            <CardContent className="flex min-h-64 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <Bot className="size-8 opacity-40" />
              <p className="font-medium text-foreground">
                {detailError
                  ? 'Token bot tidak cocok atau sesi telah dihapus.'
                  : 'Belum ada bot milikmu yang dipilih.'}
              </p>
              <p className="max-w-md text-xs">
                Isi form di samping untuk membuat bot WhatsApp sendiri, atau klik tombol Unlock pada
                daftar bot di bawah memakai Manage Token kamu.
              </p>
            </CardContent>
          )}
        </Card>
      </div>

      {/* Hosted Bots Directory */}
      <Card className="border-border/80 shadow-xs">
        <CardHeader>
          <CardTitle className="text-base">Daftar Hosted Bots ({items.length})</CardTitle>
          <CardDescription>
            Setiap bot terisolasi. QR Code & log hanya terbuka di browser pembuatnya atau dengan
            Manage Token.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-xs text-muted-foreground">Memuat daftar bot...</p>
          ) : items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Belum ada bot yang dibuat. Jadilah yang pertama lewat form di atas!
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((bot) => {
                const badge = STATUS_BADGES[bot.connectionStatus];
                const unlocked = Boolean(savedBotTokens[bot.id] || isAdmin);
                const selected = selectedBotId === bot.id;
                return (
                  <div
                    key={bot.id}
                    className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                      selected ? 'border-primary bg-primary/5' : 'bg-card'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-sm">{bot.botName}</span>
                        <Badge className={`font-mono text-[10px] ${badge.className}`}>
                          {badge.label}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-2 font-mono text-[11px] text-muted-foreground">
                        <span>Prefix: {bot.prefix}</span>
                        <span>•</span>
                        <span>Mode: {bot.mode}</span>
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        Owner: {bot.ownerPhoneMasked} • {bot.messageCount} pesan
                      </div>
                    </div>

                    {unlocked ? (
                      <Button
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        onClick={() => setSelectedBotId(bot.id)}
                        className="w-full gap-1.5"
                      >
                        <QrCode className="size-3.5" />
                        {selected ? 'Sedang Dibuka' : 'Kelola & QR'}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setUnlockTarget(bot);
                          setUnlockInput('');
                        }}
                        className="w-full gap-1.5"
                      >
                        <Unlock className="size-3.5" />
                        Buka Pakai Token
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(unlockTarget)} onOpenChange={(open) => !open && setUnlockTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Buka Panel {unlockTarget?.botName}</DialogTitle>
            <DialogDescription>
              Masukkan Manage Token yang diberikan saat bot dibuat untuk membuka QR code dan
              setting.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-4">
            <Input
              type="password"
              value={unlockInput}
              onChange={(e) => setUnlockInput(e.target.value)}
              placeholder="Paste Manage Token..."
              className="font-mono text-xs"
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUnlockTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={unlocking || !unlockInput.trim()}>
                {unlocking ? 'Membuka...' : 'Buka Bot'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
