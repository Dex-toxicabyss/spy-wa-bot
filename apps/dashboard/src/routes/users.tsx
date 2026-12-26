import { zodResolver } from '@hookform/resolvers/zod';
import type { BotUserDto } from '@spy/shared';
import { createFileRoute } from '@tanstack/react-router';
import { Coins, Crown, ShieldBan, Ticket, UserCheck, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { AdminCheckingSkeleton, AdminRequiredCard } from '@/components/admin-gate';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useAuthSessionQuery,
  useCommandsQuery,
  useSessionsQuery,
  useUpdateUserMutation,
  useUsersQuery,
} from '@/lib/queries';

const EditUserSchema = z.object({
  points: z.coerce.number().int().min(0),
  limitRemaining: z.coerce.number().int().min(0),
  premium: z.boolean(),
  vipTier: z.enum(['FREE', 'PRO', 'ULTIMATE']),
});
type EditUserValues = z.infer<typeof EditUserSchema>;

function UsersContent() {
  const { data, isLoading } = useUsersQuery();
  const { data: commandsData } = useCommandsQuery();
  const activePrefix = commandsData?.activePrefix || '!';
  const { data: sessionsData } = useSessionsQuery();
  const updateUser = useUpdateUserMutation();
  const [search, setSearch] = useState('');
  const [editingUser, setEditingUser] = useState<BotUserDto | null>(null);

  const form = useForm<EditUserValues>({
    resolver: zodResolver(EditUserSchema),
    defaultValues: { points: 500, limitRemaining: 25, premium: false, vipTier: 'FREE' },
  });

  const openEditor = (user: BotUserDto) => {
    setEditingUser(user);
    form.reset({
      points: user.points,
      limitRemaining: user.limitRemaining,
      premium: user.premium,
      vipTier: user.vipTier ?? 'FREE',
    });
  };

  const onSubmit = form.handleSubmit((values) => {
    if (!editingUser) return;
    updateUser.mutate(
      {
        phone: editingUser.phone,
        patch: values,
      },
      { onSuccess: () => setEditingUser(null) },
    );
  });

  const users = (data?.items ?? []).filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.phone.includes(q) || u.pushName.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Users, Economy & Moderation</h1>
        <p className="text-sm text-muted-foreground">
          Inspect user points, bank balances, limits, redeem codes, and toggle access
          optimistically.
        </p>
      </div>

      <Tabs defaultValue="users" className="space-y-4">
        <TabsList>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="size-3.5" />
            Users ({data?.total ?? 0})
          </TabsTrigger>
          <TabsTrigger value="redeem" className="gap-1.5">
            <Ticket className="size-3.5" />
            Redeem & Auto-Respon
          </TabsTrigger>
        </TabsList>

        <TabsContent value="users">
          <Card className="border-border/80 shadow-xs">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">WhatsApp User Directory</CardTitle>
                <CardDescription>
                  Click Edit Economy to adjust points, limits, or Premium status.
                </CardDescription>
              </div>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search phone or name..."
                className="max-w-xs font-mono text-xs"
              />
            </CardHeader>
            <CardContent className="p-0">
              {isLoading ? (
                <div className="space-y-2 p-4">
                  {['u1', 'u2', 'u3', 'u4', 'u5'].map((id) => (
                    <Skeleton key={id} className="h-12 w-full" />
                  ))}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>User</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Level</TableHead>
                      <TableHead className="text-right">Points + ATM</TableHead>
                      <TableHead className="text-right">Limit</TableHead>
                      <TableHead className="text-right">Banned</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {users.map((u) => (
                      <TableRow key={u.phone}>
                        <TableCell>
                          <div className="font-medium text-sm">{u.pushName}</div>
                          <div className="font-mono text-xs text-muted-foreground">{u.phone}</div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {u.premium ? (
                              <Badge className="gap-1 bg-amber-500/15 text-amber-900 border-amber-300">
                                <Crown className="size-3" />
                                {u.vipTier === 'ULTIMATE' ? 'ULTIMATE (Max)' : 'PRO'}
                              </Badge>
                            ) : u.registered ? (
                              <Badge variant="secondary" className="gap-1">
                                <UserCheck className="size-3" />
                                Registered
                              </Badge>
                            ) : (
                              <Badge variant="outline">Guest</Badge>
                            )}
                            {u.banned ? (
                              <Badge variant="destructive" className="gap-1">
                                <ShieldBan className="size-3" />
                                Banned
                              </Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          Lv.{u.level} ({u.exp} EXP)
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                          {(u.points + u.bankBalance).toLocaleString('id-ID')}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {u.limitRemaining}
                        </TableCell>
                        <TableCell className="text-right">
                          <Switch
                            checked={u.banned}
                            onCheckedChange={(checked) =>
                              updateUser.mutate({
                                phone: u.phone,
                                patch: {
                                  banned: checked,
                                  banReason: checked ? 'Admin console moderation' : null,
                                },
                              })
                            }
                            aria-label={`Ban ${u.phone}`}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button variant="outline" size="sm" onClick={() => openEditor(u)}>
                            <Coins className="mr-1.5 size-3.5" />
                            Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="redeem" className="grid gap-4 lg:grid-cols-2">
          <Card className="border-border/80 shadow-xs">
            <CardHeader>
              <CardTitle className="text-base">Active Redeem Codes</CardTitle>
              <CardDescription>Atomic PostgreSQL/Store redemption vouchers</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {(sessionsData?.redeemCodes ?? []).map((code) => (
                <div
                  key={code.code}
                  className="flex items-center justify-between rounded-lg border p-3 text-xs"
                >
                  <div>
                    <div className="font-mono font-semibold text-primary">{code.code}</div>
                    <div className="text-muted-foreground">
                      +{code.rewardPoints} pts • +{code.rewardLimit} limit •{' '}
                      {code.rewardPremiumDays}d VIP
                    </div>
                  </div>
                  <Badge variant="secondary" className="font-mono tabular-nums">
                    {code.usedCount}/{code.maxUses} used
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="border-border/80 shadow-xs">
            <CardHeader>
              <CardTitle className="text-base">Auto-Responder Rules</CardTitle>
              <CardDescription>
                Managed via {activePrefix}addrespon / {activePrefix}delrespon
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {(sessionsData?.autoRespon ?? []).map((rule) => (
                <div key={rule.keyword} className="rounded-lg border p-3 text-xs space-y-1">
                  <div className="font-mono font-semibold text-primary">"{rule.keyword}"</div>
                  <div className="text-muted-foreground">{rule.reply}</div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(editingUser)} onOpenChange={(open) => !open && setEditingUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Economy — {editingUser?.pushName}</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {editingUser?.phone}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="points" className="text-xs font-medium">
                Wallet Points
              </label>
              <Input id="points" type="number" {...form.register('points')} className="font-mono" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="limitRemaining" className="text-xs font-medium">
                Limit Remaining
              </label>
              <Input
                id="limitRemaining"
                type="number"
                {...form.register('limitRemaining')}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="vipTierSelect" className="text-xs font-medium">
                VIP Tier (Multi-Bot Quota & RPG Multiplier)
              </label>
              <Select
                value={form.watch('vipTier')}
                onValueChange={(val: 'FREE' | 'PRO' | 'ULTIMATE') => {
                  form.setValue('vipTier', val);
                  form.setValue('premium', val !== 'FREE');
                }}
              >
                <SelectTrigger id="vipTierSelect" className="font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FREE">FREE — 1.0x RPG, maks 3 hosted bots</SelectItem>
                  <SelectItem value="PRO">PRO — 1.5x RPG, hingga 10 bots, VIP Perks</SelectItem>
                  <SelectItem value="ULTIMATE">
                    ULTIMATE (Max) — 2.0x RPG, AutoFarm 2h, Max Games
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium">Premium Membership</div>
                <div className="text-xs text-muted-foreground">
                  Bypasses command limit deduction
                </div>
              </div>
              <Switch
                checked={form.watch('premium')}
                onCheckedChange={(v) => {
                  form.setValue('premium', v);
                  form.setValue(
                    'vipTier',
                    v ? (form.getValues('vipTier') === 'ULTIMATE' ? 'ULTIMATE' : 'PRO') : 'FREE',
                  );
                }}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingUser(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateUser.isPending}>
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function UsersPage() {
  const { data: auth, isLoading } = useAuthSessionQuery();
  if (isLoading) return <AdminCheckingSkeleton />;
  if (!auth?.isAdmin) return <AdminRequiredCard sectionName="Users & Economy" />;
  return <UsersContent />;
}

export const Route = createFileRoute('/users')({
  component: UsersPage,
});
