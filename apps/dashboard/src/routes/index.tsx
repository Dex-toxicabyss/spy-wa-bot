import { createFileRoute, Link } from '@tanstack/react-router';
import {
  Activity,
  Bot,
  Cloud,
  Coins,
  Cpu,
  Gamepad2,
  KeyRound,
  Layers,
  Lock,
  MessageCircle,
  Play,
  Smartphone,
  Terminal,
  TerminalSquare,
  Users,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminCheckingSkeleton } from '@/components/admin-gate';
import { BaileysLinkerCard } from '@/components/baileys-linker-card';
import { HostedBotStudio } from '@/components/hosted-bot-studio';
import { AdapterBadge, HealthPill, LogStatusBadge } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useAuthSessionQuery,
  useCommandsQuery,
  useHostedBotsQuery,
  useOverviewQuery,
} from '@/lib/queries';
import { useUiStore } from '@/store/ui-store';

function PublicShowcaseHome() {
  const { setAdminLoginOpen } = useUiStore();
  const { data: commandsData } = useCommandsQuery();
  const { data: botsData } = useHostedBotsQuery();
  const { data: auth } = useAuthSessionQuery();

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6"
    >
      <Card className="border-emerald-200 bg-linear-to-br from-emerald-50/80 via-card to-card shadow-xs">
        <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Badge className="bg-emerald-600 text-white">Public Showcase + Self-Host Bot</Badge>
              <Badge variant="outline" className="font-mono text-[11px]">
                <Lock className="mr-1 size-3" /> Admin Panel Protected
              </Badge>
            </div>
            <CardTitle className="text-2xl font-bold tracking-tight">
              SPY WhatsApp Bot Platform
            </CardTitle>
            <CardDescription className="max-w-2xl">
              Jelajahi {commandsData?.total ?? 470} command WhatsApp siap pakai atau buat bot
              WhatsApp milikmu sendiri langsung dari browser via QR Code & Pairing Code tanpa
              mengganggu akun admin utama.
            </CardDescription>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link to="/commands">
                <TerminalSquare className="size-4" />
                Lihat {commandsData?.total ?? 470} Commands
              </Link>
            </Button>
            {auth?.authRequired ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setAdminLoginOpen(true)}
                className="gap-1.5"
              >
                <KeyRound className="size-4" />
                Admin Login
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border bg-card p-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Terminal className="size-3.5 text-primary" />
              Total Showcase Commands
            </div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {commandsData?.total ?? 470}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {commandsData?.cloudApiSupported ?? 327} Cloud API •{' '}
              {commandsData?.baileysOnly ?? 143} Baileys Group/Owner
            </p>
          </div>

          <div className="rounded-xl border bg-card p-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Smartphone className="size-3.5 text-primary" />
              Hosted User Bots
            </div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {botsData?.total ?? 0} / {botsData?.maxUserBots ?? 5}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Isolated QR session, custom prefix & owner
            </p>
          </div>

          <div className="rounded-xl border bg-card p-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Lock className="size-3.5 text-emerald-700" />
              Owner Security
            </div>
            <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">
              Admin Locked
            </div>
            <p className="text-[11px] text-muted-foreground">
              Users, Logs, Broadcast & Bot Utama hanya untuk Admin
            </p>
          </div>
        </CardContent>
      </Card>

      <HostedBotStudio />
    </motion.div>
  );
}

function AdminOverviewContent() {
  const { data, isLoading, isError, error } = useOverviewQuery(true);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {['k1', 'k2', 'k3', 'k4'].map((id) => (
            <Skeleton key={id} className="h-32 rounded-xl" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-7">
          <Skeleton className="h-80 rounded-xl lg:col-span-4" />
          <Skeleton className="h-80 rounded-xl lg:col-span-3" />
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="text-base text-destructive">Unable to reach Bot API</CardTitle>
          <CardDescription>
            {error instanceof Error ? error.message : 'Check that @spy/bot-api is running cleanly.'}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const {
    metrics,
    botHealth,
    queueStats,
    trafficSeries,
    categoryBreakdown,
    topCommands,
    recentLogs,
  } = data;

  const kpis = [
    {
      label: 'Command Registry',
      value: `${metrics.enabledCommands}/${metrics.totalCommands}`,
      sub: `${metrics.cloudApiSupportedCount} Cloud API • ${metrics.baileysOnlyCount} Baileys-only`,
      icon: Terminal,
    },
    {
      label: 'Webhook Success & Latency',
      value: `${metrics.successRatePercent}%`,
      sub: `Avg dispatch latency: ${metrics.avgLatencyMs} ms`,
      icon: Zap,
    },
    {
      label: 'Users & Economy Supply',
      value: metrics.totalEconomySupply.toLocaleString('id-ID'),
      sub: `${metrics.totalUsers} total users • ${metrics.activeUsers24h} active 24h`,
      icon: Coins,
    },
    {
      label: 'Live Webhook Volume',
      value: metrics.totalMessages.toLocaleString('id-ID'),
      sub: `Storage: ${botHealth.storageMode.toUpperCase()} • Graph ${botHealth.graphVersion}`,
      icon: Activity,
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Executive Telemetry</h1>
          <p className="text-sm text-muted-foreground">
            Real-time overview of Meta WhatsApp Cloud API v21.0 & Baileys dispatch, adapter
            boundaries, and active sessions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/bots">Hosted User Bots</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/commands">Inspect Commands</Link>
          </Button>
          <Button asChild size="sm" className="gap-1.5">
            <Link to="/simulator">
              <Play className="size-3.5" />
              Test in Simulator
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className="border-border/80 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {kpi.label}
                </CardTitle>
                <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <Icon className="size-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums">
                  {kpi.value}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{kpi.sub}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Primary Owner Baileys QR Linker */}
      <BaileysLinkerCard />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gamepad2 className="size-4 text-primary" />
                Active Interactive Sessions
              </CardTitle>
              <CardDescription>
                Live Phase 3 Redis Game Engine & Anonymous Chat pairs
              </CardDescription>
            </div>
            <Badge variant="secondary" className="font-mono text-xs">
              {botHealth.redisConnected ? 'Redis 7 Live' : 'Memory Store'}
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Gamepad2 className="size-3.5 text-primary" />
                Game Sessions
              </div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                {metrics.activeGameSessions}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <MessageCircle className="size-3.5 text-primary" />
                Anon Pairs
              </div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                {metrics.activeAnonPairs}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Users className="size-3.5 text-amber-600" />
                Anon Queue
              </div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                {metrics.waitingAnonQueue}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Layers className="size-4 text-primary" />
                BullMQ Media & Dispatch Queue
              </CardTitle>
              <CardDescription>
                Phase 4 async worker pipeline (sharp, bwip-js, pdfkit, FFmpeg)
              </CardDescription>
            </div>
            <Badge variant="outline" className="font-mono text-xs uppercase">
              {queueStats.mode}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-4 gap-2 font-mono tabular-nums">
              <div className="rounded-lg border p-2.5 text-center">
                <div className="text-[11px] text-muted-foreground">Waiting</div>
                <div className="text-lg font-semibold">{queueStats.waiting}</div>
              </div>
              <div className="rounded-lg border p-2.5 text-center">
                <div className="text-[11px] text-muted-foreground">Active</div>
                <div className="text-lg font-semibold text-primary">{queueStats.active}</div>
              </div>
              <div className="rounded-lg border p-2.5 text-center">
                <div className="text-[11px] text-muted-foreground">Done</div>
                <div className="text-lg font-semibold text-emerald-700">{queueStats.completed}</div>
              </div>
              <div className="rounded-lg border p-2.5 text-center">
                <div className="text-[11px] text-muted-foreground">Failed</div>
                <div className="text-lg font-semibold text-destructive">{queueStats.failed}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <HealthPill
                label="FFmpeg Binary"
                ok={queueStats.ffmpegAvailable}
                detail={queueStats.ffmpegAvailable ? 'READY' : 'GRACEFUL FALLBACK'}
              />
              <HealthPill
                label="Cloud API Adapter"
                ok={true}
                detail={botHealth.dryRunMode ? 'DRY-RUN' : 'LIVE META'}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-7">
        <Card className="border-border/80 shadow-xs lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-base">Webhook & Message Throughput</CardTitle>
            <CardDescription>
              Inbound webhooks vs outbound Cloud API deliveries and Baileys guards
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trafficSeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="inboundGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="oklch(0.48 0.14 155)" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="oklch(0.48 0.14 155)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.91 0.01 155)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="inbound"
                  name="Inbound"
                  stroke="oklch(0.48 0.14 155)"
                  fill="url(#inboundGrad)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="outbound"
                  name="Outbound"
                  stroke="oklch(0.62 0.14 175)"
                  fill="transparent"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">Adapter Split Across 15 Categories</CardTitle>
            <CardDescription>Cloud API Ready vs Baileys-Only command distribution</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={categoryBreakdown}
                layout="vertical"
                margin={{ top: 0, right: 12, left: 22, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.91 0.01 155)" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis dataKey="category" type="category" width={78} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar
                  dataKey="cloudApiCommands"
                  stackId="a"
                  name="Cloud API"
                  fill="oklch(0.48 0.14 155)"
                />
                <Bar
                  dataKey="baileysOnlyCommands"
                  stackId="a"
                  name="Baileys Only"
                  fill="oklch(0.72 0.15 80)"
                />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="border-border/80 shadow-xs lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bot className="size-4 text-primary" />
              Top Executed Commands
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {topCommands.map((cmd) => (
              <div
                key={cmd.name}
                className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-primary">!{cmd.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {cmd.category}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  {cmd.cloudApiSupported ? (
                    <Cloud className="size-3.5 text-emerald-600" />
                  ) : (
                    <Cpu className="size-3.5 text-amber-600" />
                  )}
                  <span className="font-mono text-xs font-semibold tabular-nums">
                    {cmd.usageCount}
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base">Recent Webhook & Execution Stream</CardTitle>
              <CardDescription>Live audit trail with adapter enforcement statuses</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link to="/logs">View all</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {recentLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="flex flex-col gap-1 rounded-lg border bg-card p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{log.senderName}</span>
                    <span className="font-mono text-primary">{log.rawText}</span>
                  </div>
                  <p className="truncate text-muted-foreground">{log.responsePreview}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <AdapterBadge cloudApiSupported={log.status !== 'ADAPTER_UNSUPPORTED'} />
                  <LogStatusBadge status={log.status} />
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {log.latencyMs}ms
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </motion.div>
  );
}

function OverviewPage() {
  const { data: auth, isLoading } = useAuthSessionQuery();
  if (isLoading) return <AdminCheckingSkeleton />;
  if (!auth?.isAdmin) return <PublicShowcaseHome />;
  return <AdminOverviewContent />;
}

export const Route = createFileRoute('/')({
  component: OverviewPage,
});
