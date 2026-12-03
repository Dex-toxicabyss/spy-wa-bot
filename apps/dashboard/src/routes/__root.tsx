import { useQueryClient } from '@tanstack/react-query';
import { createRootRoute, Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  Bot,
  Command as CommandIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquareCode,
  ScrollText,
  Search,
  Settings,
  Smartphone,
  TerminalSquare,
  Trophy,
  Unlock,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { Toaster, toast } from 'sonner';
import { AdminLoginDialog } from '@/components/admin-gate';
import { RouteErrorFallback } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuthSessionQuery, useCommandsQuery, useOverviewQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui-store';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, adminOnly: false },
  { to: '/bots', label: 'Create Your Bot', icon: Smartphone, adminOnly: false },
  { to: '/commands', label: 'Commands', icon: TerminalSquare, adminOnly: false },
  { to: '/rpg', label: 'RPG & Queues', icon: Trophy, adminOnly: false },
  { to: '/users', label: 'Users & Economy', icon: Users, adminOnly: true },
  { to: '/logs', label: 'Webhook Logs', icon: ScrollText, adminOnly: true },
  { to: '/simulator', label: 'Cloud Simulator', icon: MessageSquareCode, adminOnly: true },
  { to: '/settings', label: 'Settings & Queue', icon: Settings, adminOnly: true },
] as const;

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const qc = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: auth } = useAuthSessionQuery();
  const isAdmin = Boolean(auth?.isAdmin);
  const { data: overview } = useOverviewQuery(isAdmin);
  const { setAdminLoginOpen, clearAdminKey } = useUiStore();

  const handleLogoutAdmin = () => {
    clearAdminKey();
    void qc.invalidateQueries();
    toast.success('Keluar dari mode Admin');
  };

  return (
    <div className="flex h-full flex-col justify-between bg-sidebar p-4">
      <div className="space-y-6">
        <div className="flex items-center gap-3 px-1">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
            <Bot className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-foreground">SPY WA Bot</span>
              <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[10px]">
                v21.0
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {isAdmin ? 'Admin Console' : 'Bot Studio & Showcase'}
            </p>
          </div>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.to;
            const locked = item.adminOnly && !isAdmin;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="size-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {locked ? <Lock className="size-3.5 opacity-60" /> : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3">
        <div className="space-y-2 rounded-xl border bg-card p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">Access Mode</span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700">
              {isAdmin ? <Unlock className="size-3" /> : <Lock className="size-3 text-amber-600" />}
              {isAdmin ? 'ADMIN' : 'PUBLIC'}
            </span>
          </div>
          <Separator />
          {isAdmin ? (
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums">
              <div className="text-muted-foreground">Cloud Ready</div>
              <div className="text-right font-semibold text-foreground">
                {overview?.metrics.cloudApiSupportedCount ?? 260}
              </div>
              <div className="text-muted-foreground">Baileys Guard</div>
              <div className="text-right font-semibold text-amber-700">
                {overview?.metrics.baileysOnlyCount ?? 41}
              </div>
              <div className="text-muted-foreground">User Bots</div>
              <div className="text-right font-semibold text-foreground">
                {auth?.activeUserBots ?? 0}/{auth?.maxUserBots ?? 5}
              </div>
            </div>
          ) : (
            <div className="space-y-1 text-[11px] text-muted-foreground">
              <p>
                Mode publik aktif. Pengunjung bisa jelajahi katalog command, leaderboard RPG, & buat
                bot WA sendiri.
              </p>
              <p className="font-mono text-foreground">
                Hosted Slots: {auth?.activeUserBots ?? 0}/{auth?.maxUserBots ?? 20}
              </p>
            </div>
          )}

          {auth?.authRequired ? (
            isAdmin ? (
              <Button
                size="sm"
                variant="outline"
                onClick={handleLogoutAdmin}
                className="w-full gap-1.5 text-xs"
              >
                <LogOut className="size-3.5" />
                Keluar Admin
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => setAdminLoginOpen(true)}
                className="w-full gap-1.5 text-xs"
              >
                <KeyRound className="size-3.5" />
                Admin Login
              </Button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RootLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { paletteOpen, setPaletteOpen, setCommandSearch, setAdminLoginOpen } = useUiStore();
  const navigate = useNavigate();
  const { data: auth } = useAuthSessionQuery();
  const isAdmin = Boolean(auth?.isAdmin);
  const { data: overview } = useOverviewQuery(isAdmin);
  const { data: commandsData } = useCommandsQuery();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, setPaletteOpen]);

  return (
    <TooltipProvider>
      <div className="flex min-h-screen bg-background text-foreground">
        <aside className="hidden w-64 shrink-0 border-r bg-sidebar lg:block">
          <div className="sticky top-0 h-screen">
            <SidebarContent />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-card/90 px-4 backdrop-blur-sm lg:px-6">
            <div className="flex items-center gap-3">
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="lg:hidden"
                    aria-label="Open menu"
                  >
                    <Menu className="size-4" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-64 p-0">
                  <SidebarContent onNavigate={() => setMobileOpen(false)} />
                </SheetContent>
              </Sheet>

              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Activity className="size-3.5 text-primary" />
                <span className="hidden sm:inline">
                  Graph API {overview?.botHealth.graphVersion ?? 'v21.0'}
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="font-mono tabular-nums text-foreground">
                  {overview?.metrics.enabledCommands ?? commandsData?.total ?? 469} commands
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {auth?.authRequired && !isAdmin ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAdminLoginOpen(true)}
                  className="h-8 gap-1.5 text-xs"
                >
                  <KeyRound className="size-3.5" />
                  <span className="hidden sm:inline">Admin Login</span>
                </Button>
              ) : null}

              <Button
                variant="outline"
                size="sm"
                onClick={() => setPaletteOpen(true)}
                className="h-8 gap-2 text-xs text-muted-foreground"
              >
                <Search className="size-3.5" />
                <span className="hidden sm:inline">Jump to route or command...</span>
                <kbd className="hidden items-center gap-0.5 rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex">
                  <CommandIcon className="size-2.5" />K
                </kbd>
              </Button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">
            <ErrorBoundary FallbackComponent={RouteErrorFallback}>
              <Outlet />
            </ErrorBoundary>
          </main>
        </div>
      </div>

      <CommandDialog open={paletteOpen} onOpenChange={setPaletteOpen}>
        <CommandInput placeholder="Search navigation or any command..." />
        <CommandList>
          <CommandEmpty>No matching route or command found.</CommandEmpty>
          <CommandGroup heading="Pages">
            {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => (
              <CommandItem
                key={item.to}
                onSelect={() => {
                  void navigate({ to: item.to });
                  setPaletteOpen(false);
                }}
              >
                <item.icon className="mr-2 size-4" />
                <span>{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Commands">
            {(commandsData?.items ?? []).slice(0, 25).map((cmd) => (
              <CommandItem
                key={cmd.name}
                value={`${cmd.name} ${cmd.category} ${cmd.description}`}
                onSelect={() => {
                  setCommandSearch(cmd.name);
                  void navigate({ to: '/commands' });
                  setPaletteOpen(false);
                }}
              >
                <span className="font-mono text-xs font-semibold text-primary">!{cmd.name}</span>
                <span className="ml-2 truncate text-xs text-muted-foreground">
                  [{cmd.category}] {cmd.description}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <AdminLoginDialog />
      <Toaster position="bottom-right" richColors />
    </TooltipProvider>
  );
}

export const Route = createRootRoute({
  component: RootLayout,
});
