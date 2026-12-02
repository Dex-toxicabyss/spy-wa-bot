import { zodResolver } from '@hookform/resolvers/zod';
import { createFileRoute } from '@tanstack/react-router';
import { Check, Copy, Layers, Save, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { AdminCheckingSkeleton, AdminRequiredCard } from '@/components/admin-gate';
import { BaileysLinkerCard } from '@/components/baileys-linker-card';
import { HealthPill } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { API_BASE_URL } from '@/lib/api';
import { useAuthSessionQuery, useSettingsQuery, useUpdateSettingsMutation } from '@/lib/queries';

const SettingsFormSchema = z.object({
  botName: z.string().min(1).max(40),
  prefix: z.string().min(1).max(3),
  mode: z.enum(['public', 'self', 'onlypremium']),
  maintenanceMode: z.boolean(),
  cloudApiOnlyMenu: z.boolean(),
  autoReadMessages: z.boolean(),
  dryRunMode: z.boolean(),
  defaultDailyPoints: z.coerce.number().int().min(0),
  defaultDailyLimit: z.coerce.number().int().min(1),
});
type SettingsFormValues = z.infer<typeof SettingsFormSchema>;

function SettingsContent() {
  const { data, isLoading } = useSettingsQuery();
  const updateSettings = useUpdateSettingsMutation();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const form = useForm<SettingsFormValues>({
    resolver: zodResolver(SettingsFormSchema),
    defaultValues: {
      botName: 'SPY',
      prefix: '!',
      mode: 'public',
      maintenanceMode: false,
      cloudApiOnlyMenu: false,
      autoReadMessages: true,
      dryRunMode: true,
      defaultDailyPoints: 500,
      defaultDailyLimit: 25,
    },
  });

  useEffect(() => {
    if (data?.config) {
      form.reset({
        botName: data.config.botName,
        prefix: data.config.prefix,
        mode: data.config.mode,
        maintenanceMode: data.config.maintenanceMode,
        cloudApiOnlyMenu: data.config.cloudApiOnlyMenu,
        autoReadMessages: data.config.autoReadMessages,
        dryRunMode: data.config.dryRunMode,
        defaultDailyPoints: data.config.defaultDailyPoints,
        defaultDailyLimit: data.config.defaultDailyLimit,
      });
    }
  }, [data?.config, form]);

  const onSubmit = form.handleSubmit((values) => {
    updateSettings.mutate(values);
  });

  const webhookUrl = `${API_BASE_URL}/webhook/whatsapp`;
  const copyWebhookUrl = async () => {
    await navigator.clipboard.writeText(webhookUrl);
    setCopiedUrl(true);
    toast.success('Copied Meta webhook callback URL');
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Platform, Queue & Adapter Settings</h1>
        <p className="text-sm text-muted-foreground">
          Configure bot prefix, execution modes, BullMQ job queues, and Meta Graph API v21.0 webhook
          parameters.
        </p>
      </div>

      <BaileysLinkerCard />

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="border-border/80 shadow-xs lg:col-span-7">
          <CardHeader>
            <CardTitle className="text-base">Runtime Bot Configuration</CardTitle>
            <CardDescription>
              Updates take effect immediately across webhook & simulator dispatch
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label htmlFor="botName" className="text-xs font-medium">
                    Bot Name
                  </label>
                  <Input id="botName" {...form.register('botName')} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="prefix" className="text-xs font-medium">
                    Command Prefix
                  </label>
                  <Input id="prefix" {...form.register('prefix')} className="font-mono" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="mode" className="text-xs font-medium">
                    Access Mode
                  </label>
                  <Select
                    value={form.watch('mode')}
                    onValueChange={(v) => form.setValue('mode', v as SettingsFormValues['mode'])}
                  >
                    <SelectTrigger id="mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="public">Public (All Users)</SelectItem>
                      <SelectItem value="onlypremium">Only Premium</SelectItem>
                      <SelectItem value="self">Self (Owner Only)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="dailyPoints" className="text-xs font-medium">
                    Default Daily Points
                  </label>
                  <Input
                    id="dailyPoints"
                    type="number"
                    {...form.register('defaultDailyPoints')}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="dailyLimit" className="text-xs font-medium">
                    Default Daily Limit
                  </label>
                  <Input
                    id="dailyLimit"
                    type="number"
                    {...form.register('defaultDailyLimit')}
                    className="font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                {[
                  {
                    field: 'cloudApiOnlyMenu' as const,
                    title: 'Filter !menu to Cloud API Commands Only',
                    desc: 'Hide Baileys-only GROUP/status commands from the rendered !menu box',
                  },
                  {
                    field: 'autoReadMessages' as const,
                    title: 'Auto Mark Messages Read (Graph API)',
                    desc: 'Send blue checkmarks automatically on inbound webhook events',
                  },
                  {
                    field: 'dryRunMode' as const,
                    title: 'WhatsApp Dry-Run Mode',
                    desc: 'Capture outbound Meta API payloads locally without calling graph.facebook.com',
                  },
                  {
                    field: 'maintenanceMode' as const,
                    title: 'Maintenance Mode',
                    desc: 'Pause non-owner commands temporarily',
                  },
                ].map((item) => (
                  <div
                    key={item.field}
                    className="flex items-center justify-between rounded-lg border p-3"
                  >
                    <div>
                      <div className="text-sm font-medium">{item.title}</div>
                      <div className="text-xs text-muted-foreground">{item.desc}</div>
                    </div>
                    <Switch
                      checked={form.watch(item.field)}
                      onCheckedChange={(v) => form.setValue(item.field, v)}
                    />
                  </div>
                ))}
              </div>

              <Button type="submit" disabled={updateSettings.isPending} className="gap-2">
                <Save className="size-4" />
                Save Configuration
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-5">
          {/* BullMQ Queue Status Card */}
          <Card className="border-border/80 shadow-xs">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Layers className="size-4 text-primary" />
                BullMQ Job Queue Monitor
              </CardTitle>
              <CardDescription>
                Async webhook & media worker telemetry ({data.queueStats.mode})
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="rounded-lg border p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Waiting</div>
                  <div className="text-lg font-semibold">{data.queueStats.waiting}</div>
                </div>
                <div className="rounded-lg border p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Active</div>
                  <div className="text-lg font-semibold text-primary">{data.queueStats.active}</div>
                </div>
                <div className="rounded-lg border p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Completed</div>
                  <div className="text-lg font-semibold text-emerald-700">
                    {data.queueStats.completed}
                  </div>
                </div>
                <div className="rounded-lg border p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Failed</div>
                  <div className="text-lg font-semibold text-destructive">
                    {data.queueStats.failed}
                  </div>
                </div>
              </div>
              <HealthPill
                label="Host FFmpeg Audio Binary"
                ok={data.queueStats.ffmpegAvailable}
                detail={data.queueStats.ffmpegAvailable ? 'INSTALLED' : 'OPTIONAL / SAFE FALLBACK'}
              />
            </CardContent>
          </Card>

          <Card className="border-border/80 shadow-xs">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="size-4 text-primary" />
                Meta Cloud API & Baileys Adapter
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  Webhook Callback URL
                </div>
                <div className="flex gap-2">
                  <Input readOnly value={webhookUrl} className="font-mono text-xs" />
                  <Button variant="outline" size="icon" onClick={() => void copyWebhookUrl()}>
                    {copiedUrl ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <HealthPill
                  label="Phone Number ID"
                  ok={data.adapter.phoneNumberIdConfigured}
                  detail={data.adapter.phoneNumberIdConfigured ? 'SET' : 'DEMO'}
                />
                <HealthPill
                  label="Meta Permanent Token"
                  ok={data.adapter.accessTokenConfigured}
                  detail={data.adapter.accessTokenConfigured ? 'SET' : 'DRY-RUN'}
                />
                <HealthPill
                  label="X-Hub-Signature-256 Secret"
                  ok={data.adapter.appSecretConfigured}
                  detail={data.adapter.appSecretConfigured ? 'ENFORCED' : 'OPTIONAL DEV'}
                />
              </div>

              <div className="rounded-lg border bg-amber-50/70 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-amber-950">
                    Future Baileys Adapter Plug-in
                  </span>
                  <Badge
                    variant="outline"
                    className="border-amber-300 text-amber-900 font-mono text-[10px]"
                  >
                    DECOUPLED
                  </Badge>
                </div>
                <p className="text-amber-900/90">{data.adapter.baileysPlugin.note}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function SettingsPage() {
  const { data: auth, isLoading } = useAuthSessionQuery();
  if (isLoading) return <AdminCheckingSkeleton />;
  if (!auth?.isAdmin) return <AdminRequiredCard sectionName="Settings & Queue" />;
  return <SettingsContent />;
}

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
});
