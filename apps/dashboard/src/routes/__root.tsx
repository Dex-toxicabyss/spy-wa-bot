import { createRootRoute, Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  Bot,
  Command as CommandIcon,
  LayoutDashboard,
  Menu,
  MessageSquareCode,
  ScrollText,
  Search,
  Settings,
  TerminalSquare,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { Toaster } from 'sonner';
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
import { useCommandsQuery, useOverviewQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui-store';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/commands', label: '301 Commands', icon: TerminalSquare },
  { to: '/users', label: 'Users & Economy', icon: Users },
  { to: '/logs', label: 'Webhook Logs', icon: ScrollText },
  { to: '/simulator', label: 'Cloud Simulator', icon: MessageSquareCode },
  { to: '/settings', label: 'Settings & Queue', icon: Settings },
] as const;

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: overview } = useOverviewQuery();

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
            <p className="text-[11px] text-muted-foreground">Meta Cloud API Console</p>
          </div>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2.5 rounded-xl border bg-card p-3 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground">Adapter Status</span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            {overview?.botHealth.status === 'healthy' ? 'ONLINE' : 'SYNCING'}
          </span>
        </div>
        <Separator />
        <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums">
          <div className="text-muted-foreground">Cloud Ready</div>
          <div className="text-right font-semibold text-foreground">
            {overview?.metrics.cloudApiSupportedCount ?? 260}
          </div>
          <div className="text-muted-foreground">Baileys Guard</div>
          <div className="text-right font-semibold text-amber-700">
            {overview?.metrics.baileysOnlyCount ?? 41}
          </div>
          <div className="text-muted-foreground">Storage</div>
          <div className="text-right font-semibold uppercase text-foreground">
            {overview?.botHealth.storageMode ?? 'auto'}
          </div>
        </div>
      </div>
    </div>
  );
}

function RootLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { paletteOpen, setPaletteOpen, setCommandSearch } = useUiStore();
  const navigate = useNavigate();
  const { data: overview } = useOverviewQuery();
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
                  {overview?.metrics.enabledCommands ?? 301}/
                  {overview?.metrics.totalCommands ?? 301} active
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPaletteOpen(true)}
                className="h-8 gap-2 text-xs text-muted-foreground"
              >
                <Search className="size-3.5" />
                <span className="hidden sm:inline">Jump to route or command...</span>
                <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex items-center gap-0.5">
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
        <CommandInput placeholder="Search navigation or any of the 301 commands..." />
        <CommandList>
          <CommandEmpty>No matching route or command found.</CommandEmpty>
          <CommandGroup heading="Pages">
            {NAV_ITEMS.map((item) => (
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

      <Toaster position="bottom-right" richColors />
    </TooltipProvider>
  );
}

export const Route = createRootRoute({
  component: RootLayout,
});
