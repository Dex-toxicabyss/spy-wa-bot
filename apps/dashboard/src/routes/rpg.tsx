import { createFileRoute } from '@tanstack/react-router';
import {
  Activity,
  Backpack,
  Coins,
  Cpu,
  Crown,
  DownloadCloud,
  HeartHandshake,
  Image,
  Shield,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCommandsQuery, useRpgOverviewQuery } from '@/lib/queries';

const TIER_BADGE_STYLES: Record<string, string> = {
  ULTIMATE: 'border-violet-300 bg-violet-500/15 text-violet-900',
  PRO: 'border-amber-300 bg-amber-500/15 text-amber-900',
  FREE: 'border-border bg-muted text-muted-foreground',
};

const RARITY_BADGE_STYLES: Record<string, string> = {
  LEGENDARY: 'border-amber-400 bg-amber-500/20 text-amber-950',
  EPIC: 'border-violet-300 bg-violet-500/15 text-violet-900',
  RARE: 'border-sky-300 bg-sky-500/15 text-sky-900',
  COMMON: 'border-border bg-muted text-muted-foreground',
};

function RpgOverviewPage() {
  const { data, isLoading, error } = useRpgOverviewQuery();
  const { data: commandsData } = useCommandsQuery();
  const activePrefix = commandsData?.activePrefix || '!';

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {['k1', 'k2', 'k3', 'k4'].map((k) => (
            <Skeleton key={k} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle>Gagal Memuat Data RPG & Queues</CardTitle>
          <CardDescription>
            {error instanceof Error ? error.message : 'Server API tidak merespons.'}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const queueCards = [
    {
      label: 'Media & Webhook Queue',
      icon: Activity,
      stats: data.queues.mediaQueue,
    },
    {
      label: '16+ Platform Downloader Queue',
      icon: DownloadCloud,
      stats: data.queues.downloadQueue,
    },
    {
      label: 'Sharp / Canvas Maker Queue',
      icon: Image,
      stats: data.queues.makerQueue,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Trophy className="size-6 text-primary" />
            RPG Economy, Guilds & Async Queues
          </h1>
          <p className="text-sm text-muted-foreground">
            Global wealth leaderboard, VIP tier multipliers (1.0x / 1.5x / 2.0x), item drops, active
            guilds, and BullMQ queue health.
          </p>
        </div>
        <Badge variant="outline" className="w-fit font-mono text-xs">
          Public Masked Telemetry
        </Badge>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="text-xs font-medium">Top Wealth Holders</CardDescription>
            <Coins className="size-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums">
              {data.leaderboard[0]?.totalWealth.toLocaleString('id-ID') ?? '0'}
            </div>
            <p className="text-xs text-muted-foreground">
              Leader: {data.leaderboard[0]?.pushName ?? 'None'} ({data.leaderboard.length} ranked)
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="text-xs font-medium">Active Guilds & Pets</CardDescription>
            <Shield className="size-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums">
              {data.economyStats.totalGuilds} Guilds
            </div>
            <p className="text-xs text-muted-foreground">
              {data.economyStats.totalPets} adopted RPG pets active
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="text-xs font-medium">Item Drop Circulation</CardDescription>
            <Backpack className="size-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums">
              {data.economyStats.totalInventoryUnits.toLocaleString('id-ID')}
            </div>
            <p className="text-xs text-muted-foreground">
              Rare: {data.economyStats.rarityCounts.RARE ?? 0} • Epic:{' '}
              {data.economyStats.rarityCounts.EPIC ?? 0} • Legend:{' '}
              {data.economyStats.rarityCounts.LEGENDARY ?? 0}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="text-xs font-medium">Menfess Tickets</CardDescription>
            <HeartHandshake className="size-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums">
              {data.economyStats.totalConfessTickets}
            </div>
            <p className="text-xs text-muted-foreground">Anonymous Confess/Menfess routed</p>
          </CardContent>
        </Card>
      </div>

      {/* BullMQ / Queue Telemetry */}
      <div className="grid gap-4 md:grid-cols-3">
        {queueCards.map((q) => {
          const Icon = q.icon;
          return (
            <Card key={q.label} className="border-border/80 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Icon className="size-4 text-primary" />
                  {q.label}
                </CardTitle>
                <Badge variant="secondary" className="font-mono text-[10px] uppercase">
                  <Cpu className="mr-1 size-3" />
                  {q.stats.mode}
                </Badge>
              </CardHeader>
              <CardContent className="grid grid-cols-4 gap-2 pt-1 text-center font-mono text-xs tabular-nums">
                <div className="rounded-md bg-muted/60 p-2">
                  <div className="text-muted-foreground">WAIT</div>
                  <div className="font-bold">{q.stats.waiting}</div>
                </div>
                <div className="rounded-md bg-muted/60 p-2">
                  <div className="text-muted-foreground">ACTV</div>
                  <div className="font-bold text-primary">{q.stats.active}</div>
                </div>
                <div className="rounded-md bg-emerald-500/10 p-2">
                  <div className="text-emerald-800">DONE</div>
                  <div className="font-bold text-emerald-900">{q.stats.completed}</div>
                </div>
                <div className="rounded-md bg-rose-500/10 p-2">
                  <div className="text-rose-800">FAIL</div>
                  <div className="font-bold text-rose-900">{q.stats.failed}</div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Global Wealth & Level Leaderboard */}
      <Card className="border-border/80 shadow-xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Crown className="size-4 text-amber-500" />
            Global Wealth & Level Leaderboard
          </CardTitle>
          <CardDescription>
            Ranked by total wealth (Wallet Points + ATM Bank). Users who ran {activePrefix}hidetop
            are excluded.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Rank</TableHead>
                <TableHead>Adventurer</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Guild / Pet</TableHead>
                <TableHead className="text-right">Level</TableHead>
                <TableHead className="text-right">Wallet</TableHead>
                <TableHead className="text-right">ATM Bank</TableHead>
                <TableHead className="text-right">Total Wealth</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.leaderboard.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                    Belum ada pemain terdaftar di papan peringkat.
                  </TableCell>
                </TableRow>
              ) : (
                data.leaderboard.map((row) => (
                  <TableRow key={`${row.rank}-${row.phoneMasked}`}>
                    <TableCell className="font-mono font-bold text-primary">#{row.rank}</TableCell>
                    <TableCell>
                      <div className="text-sm font-medium">{row.pushName}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {row.phoneMasked}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`font-mono text-[10px] ${TIER_BADGE_STYLES[row.vipTier] ?? ''}`}
                      >
                        {row.vipTier}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <div className="flex flex-wrap gap-1.5">
                        {row.guildTag ? (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            [{row.guildTag}]
                          </Badge>
                        ) : null}
                        {row.petName ? (
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="size-3 text-amber-500" />
                            {row.petName}
                          </span>
                        ) : null}
                        {!row.guildTag && !row.petName ? 'Solo Explorer' : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      Lv.{row.level} ({row.exp} XP)
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {row.walletPoints.toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {row.bankBalance.toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold tabular-nums text-primary">
                      {row.totalWealth.toLocaleString('id-ID')}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Active Guilds & Top Item Drops */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="border-border/80 shadow-xs lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="size-4 text-primary" />
              Active RPG Guilds
            </CardTitle>
            <CardDescription>
              Created via {activePrefix}guild create by PRO & ULTIMATE players
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Guild</TableHead>
                  <TableHead>Leader</TableHead>
                  <TableHead className="text-right">Lv</TableHead>
                  <TableHead className="text-right">Members</TableHead>
                  <TableHead className="text-right">Treasury</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.guilds.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="py-6 text-center text-xs text-muted-foreground"
                    >
                      Belum ada Guild aktif. Buat lewat {activePrefix}guild create
                      &lt;TAG&gt;|&lt;Nama&gt;.
                    </TableCell>
                  </TableRow>
                ) : (
                  data.guilds.map((g) => (
                    <TableRow key={g.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            [{g.tag}]
                          </Badge>
                          <span className="text-sm font-medium">{g.name}</span>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {g.leaderPhoneMasked}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {g.level}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {g.memberCount}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-primary">
                        {g.treasury.toLocaleString('id-ID')} pts
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Backpack className="size-4 text-primary" />
              Top Item Drops & Rarity Supply
            </CardTitle>
            <CardDescription>Aggregated across Prisma / Memory InventoryItem rows</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-4 gap-2 text-center font-mono text-xs">
              {(['COMMON', 'RARE', 'EPIC', 'LEGENDARY'] as const).map((r) => (
                <div key={r} className="rounded-lg border p-2">
                  <div className="text-[10px] text-muted-foreground">{r}</div>
                  <div className="font-bold tabular-nums">
                    {data.economyStats.rarityCounts[r] ?? 0}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              {data.economyStats.topItems.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Belum ada item inventaris tercatat.
                </p>
              ) : (
                data.economyStats.topItems.map((item) => (
                  <div
                    key={item.itemCode}
                    className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">{item.itemCode}</span>
                      <Badge
                        variant="outline"
                        className={`font-mono text-[10px] ${RARITY_BADGE_STYLES[item.rarity] ?? ''}`}
                      >
                        {item.rarity}
                      </Badge>
                    </div>
                    <span className="font-mono font-semibold tabular-nums">
                      x{item.totalQuantity.toLocaleString('id-ID')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export const Route = createFileRoute('/rpg')({
  component: RpgOverviewPage,
});
