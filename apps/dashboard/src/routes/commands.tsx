import { COMMAND_CATEGORIES, type CommandMetadata, formatCommandDetail } from '@spy/shared';
import { createFileRoute } from '@tanstack/react-router';
import { Check, Copy, Eye, Search, Terminal } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AdapterBadge } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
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
import {
  useAuthSessionQuery,
  useCommandsQuery,
  useMenuPreviewQuery,
  useToggleCommandMutation,
} from '@/lib/queries';
import { useUiStore } from '@/store/ui-store';

function CommandsPage() {
  const { data: auth } = useAuthSessionQuery();
  const isAdmin = Boolean(auth?.isAdmin);
  const { data, isLoading } = useCommandsQuery();
  const activePrefix = data?.activePrefix || '!';
  const toggleMutation = useToggleCommandMutation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedCmd, setSelectedCmd] = useState<CommandMetadata | null>(null);
  const menuPreview = useMenuPreviewQuery(menuOpen);

  const {
    commandSearch,
    commandCategory,
    commandAdapterFilter,
    commandStatusFilter,
    setCommandSearch,
    setCommandCategory,
    setCommandAdapterFilter,
    setCommandStatusFilter,
  } = useUiStore();

  const filtered = useMemo(() => {
    const items = data?.items ?? [];
    const q = commandSearch.trim().toLowerCase();
    return items.filter((cmd) => {
      if (commandCategory !== 'ALL' && cmd.category !== commandCategory) return false;
      if (commandAdapterFilter === 'cloud' && !cmd.cloudApiSupported) return false;
      if (commandAdapterFilter === 'baileys' && cmd.cloudApiSupported) return false;
      if (commandStatusFilter === 'enabled' && !cmd.enabled) return false;
      if (commandStatusFilter === 'disabled' && cmd.enabled) return false;
      if (!q) return true;
      return (
        cmd.name.includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.aliases.some((a) => a.includes(q))
      );
    });
  }, [data?.items, commandSearch, commandCategory, commandAdapterFilter, commandStatusFilter]);

  const handleCopyMenu = async () => {
    if (!menuPreview.data?.text) return;
    await navigator.clipboard.writeText(menuPreview.data.text);
    setCopied(true);
    toast.success(`Copied exact ${activePrefix}menu box output`);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">Command Registry</h1>
            {!isAdmin ? (
              <Badge variant="outline" className="text-[11px]">
                Read-Only Showcase
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {isAdmin
              ? 'Manage all 15 categories, toggle availability, set access tiers, and inspect Cloud API v21.0 vs Baileys rules.'
              : `Jelajahi ${data?.total ?? 470} perintah lintas 15 kategori lengkap dengan badge tier & risiko ban.`}
          </p>
        </div>

        <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2">
              <Eye className="size-4" />
              Preview Live {activePrefix}menu Box
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Live {activePrefix}menu Box Preview</DialogTitle>
              <DialogDescription>
                Generated dynamically from {menuPreview.data?.activeCount ?? data?.total ?? 470}{' '}
                active commands in the registry.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyMenu()}
                  className="gap-1.5"
                >
                  {copied ? (
                    <Check className="size-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy WhatsApp Text'}
                </Button>
              </div>
              <ScrollArea className="h-96 rounded-lg border bg-muted/40 p-4">
                <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed">
                  {menuPreview.isLoading ? 'Generating box menu...' : menuPreview.data?.text}
                </pre>
              </ScrollArea>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <Card className="border-border/80 shadow-xs">
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={commandSearch}
                onChange={(e) => setCommandSearch(e.target.value)}
                placeholder="Search command, alias, or description..."
                className="pl-8 font-mono text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={commandCategory}
                onValueChange={(v) => setCommandCategory(v as typeof commandCategory)}
              >
                <SelectTrigger className="w-40 text-xs">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All 15 Categories</SelectItem>
                  {COMMAND_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={commandAdapterFilter}
                onValueChange={(v) => setCommandAdapterFilter(v as typeof commandAdapterFilter)}
              >
                <SelectTrigger className="w-40 text-xs">
                  <SelectValue placeholder="Adapter" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Adapters</SelectItem>
                  <SelectItem value="cloud">Cloud API v21 Ready</SelectItem>
                  <SelectItem value="baileys">Baileys-Only</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={commandStatusFilter}
                onValueChange={(v) => setCommandStatusFilter(v as typeof commandStatusFilter)}
              >
                <SelectTrigger className="w-32 text-xs">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="enabled">Enabled</SelectItem>
                  <SelectItem value="disabled">Disabled</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <CardDescription className="pt-2 font-mono text-xs tabular-nums">
            Showing {filtered.length} of {data?.total ?? 0} commands • Aktif:{' '}
            {(data?.items ?? []).filter((c) => c.enabled).length} • Nonaktif:{' '}
            {(data?.items ?? []).filter((c) => !c.enabled).length} ({data?.cloudApiSupported ?? 0}{' '}
            Cloud API • {data?.baileysOnly ?? 0} Baileys-only)
          </CardDescription>
        </CardHeader>

        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map((id) => (
                <Skeleton key={id} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Command</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="hidden md:table-cell">Description</TableHead>
                  <TableHead>Adapter</TableHead>
                  <TableHead className="text-right">Uses</TableHead>
                  <TableHead className="text-right">Enabled</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((cmd) => (
                  <TableRow
                    key={cmd.name}
                    className="cursor-pointer hover:bg-muted/40"
                    onClick={() => setSelectedCmd(cmd)}
                  >
                    <TableCell className="font-mono text-xs font-semibold text-primary">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>
                          {activePrefix}
                          {cmd.name}
                        </span>
                        {cmd.minPlan === 'PRO' ? (
                          <Badge className="border-amber-300 bg-amber-500/15 px-1.5 py-0 text-[10px] font-sans text-amber-900">
                            Pro ke atas
                          </Badge>
                        ) : null}
                        {cmd.minPlan === 'ULTIMATE' ? (
                          <Badge className="border-violet-300 bg-violet-500/15 px-1.5 py-0 text-[10px] font-sans text-violet-900">
                            Khusus Max
                          </Badge>
                        ) : null}
                        {cmd.banRisk && cmd.banRisk !== 'none' ? (
                          <Badge
                            variant="outline"
                            className={`px-1.5 py-0 text-[10px] font-sans ${
                              cmd.banRisk === 'high'
                                ? 'border-rose-300 text-rose-700'
                                : cmd.banRisk === 'medium'
                                  ? 'border-amber-300 text-amber-700'
                                  : 'border-slate-300 text-slate-600'
                            }`}
                          >
                            Rawan ban {cmd.banRisk}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {cmd.category}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden max-w-md truncate text-xs text-muted-foreground md:table-cell">
                      {cmd.description}
                    </TableCell>
                    <TableCell>
                      <AdapterBadge cloudApiSupported={cmd.cloudApiSupported} />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {cmd.usageCount}
                    </TableCell>
                    <TableCell
                      className="text-right"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      {isAdmin ? (
                        <Switch
                          checked={cmd.enabled}
                          onCheckedChange={(checked) =>
                            toggleMutation.mutate({
                              name: cmd.name,
                              patch: { enabled: checked },
                            })
                          }
                          aria-label={`Toggle ${activePrefix}${cmd.name}`}
                        />
                      ) : (
                        <Badge
                          variant={cmd.enabled ? 'secondary' : 'outline'}
                          className="font-mono text-[10px]"
                        >
                          {cmd.enabled ? 'ACTIVE' : 'OFF'}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Sheet open={Boolean(selectedCmd)} onOpenChange={(open) => !open && setSelectedCmd(null)}>
        <SheetContent className="w-full sm:max-w-lg">
          {selectedCmd ? (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2 font-mono">
                  <Terminal className="size-4 text-primary" />
                  {activePrefix}
                  {selectedCmd.name}
                </SheetTitle>
                <SheetDescription>{selectedCmd.description}</SheetDescription>
              </SheetHeader>
              <div className="mt-6 space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">{selectedCmd.category}</Badge>
                  <AdapterBadge cloudApiSupported={selectedCmd.cloudApiSupported} />
                  <Badge variant="secondary" className="font-mono text-xs">
                    Cooldown: {selectedCmd.cooldownSeconds}s
                  </Badge>
                  <Badge variant="secondary" className="font-mono text-xs">
                    Limit: {selectedCmd.limitCost}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-xs">
                    Access: {selectedCmd.accessLevel}
                  </Badge>
                  {selectedCmd.minPlan && selectedCmd.minPlan !== 'FREE' ? (
                    <Badge className="border-amber-300 bg-amber-500/15 text-amber-900 text-xs">
                      {selectedCmd.minPlan === 'ULTIMATE' ? 'Khusus Max (ULTIMATE)' : 'Pro ke atas'}
                    </Badge>
                  ) : null}
                </div>

                {isAdmin ? (
                  <div className="space-y-1.5 rounded-lg border p-3">
                    <label htmlFor="cmdAccessSelect" className="text-xs font-medium">
                      Ubah Access Level
                    </label>
                    <Select
                      value={selectedCmd.accessLevel}
                      onValueChange={(val: CommandMetadata['accessLevel']) => {
                        toggleMutation.mutate({
                          name: selectedCmd.name,
                          patch: { accessLevel: val },
                        });
                        setSelectedCmd({ ...selectedCmd, accessLevel: val });
                      }}
                    >
                      <SelectTrigger id="cmdAccessSelect" className="h-8 font-mono text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="public">public (Semua User)</SelectItem>
                        <SelectItem value="registered">
                          registered (Sudah {activePrefix}register)
                        </SelectItem>
                        <SelectItem value="premium">premium (PRO / ULTIMATE)</SelectItem>
                        <SelectItem value="owner">owner (Khusus Owner)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                {selectedCmd.unavailableReason ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                    <strong>Baileys Adapter Enforcement:</strong> {selectedCmd.unavailableReason}
                  </div>
                ) : null}

                <div>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    WhatsApp {activePrefix}menu {selectedCmd.name} Preview
                  </p>
                  <pre className="whitespace-pre-wrap rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">
                    {formatCommandDetail(selectedCmd, activePrefix)}
                  </pre>
                </div>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export const Route = createFileRoute('/commands')({
  component: CommandsPage,
});
