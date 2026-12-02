import type { LogExecutionStatus } from '@spy/shared';
import { AlertTriangle, CheckCircle2, Cloud, Cpu, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export function AdapterBadge({ cloudApiSupported }: { cloudApiSupported: boolean }) {
  if (cloudApiSupported) {
    return (
      <Badge
        variant="secondary"
        className="gap-1 bg-emerald-50 text-emerald-800 border-emerald-200 font-medium"
      >
        <Cloud className="size-3" />
        Cloud API v21
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-amber-300 bg-amber-50 text-amber-900 font-medium"
    >
      <Cpu className="size-3" />
      Baileys Only
    </Badge>
  );
}

export function LogStatusBadge({ status }: { status: LogExecutionStatus }) {
  switch (status) {
    case 'SUCCESS':
    case 'GAME_ANSWER':
    case 'ANON_RELAY':
    case 'AUTO_RESPON':
      return (
        <Badge className="bg-emerald-600/12 text-emerald-800 border-emerald-200 font-mono text-[11px]">
          {status}
        </Badge>
      );
    case 'ADAPTER_UNSUPPORTED':
      return (
        <Badge className="bg-amber-500/15 text-amber-900 border-amber-300 font-mono text-[11px]">
          {status}
        </Badge>
      );
    case 'RATE_LIMITED':
    case 'DISABLED':
    case 'INSUFFICIENT_FUNDS':
      return (
        <Badge variant="secondary" className="font-mono text-[11px]">
          {status}
        </Badge>
      );
    case 'BANNED':
    case 'ERROR':
      return (
        <Badge variant="destructive" className="font-mono text-[11px]">
          {status}
        </Badge>
      );
  }
}

export function RouteErrorFallback({
  error,
  resetErrorBoundary,
}: {
  error: unknown;
  resetErrorBoundary: () => void;
}) {
  const message = error instanceof Error ? error.message : 'Unexpected dashboard error';
  return (
    <Card className="border-destructive/30 bg-destructive/5">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base text-destructive">
          <AlertTriangle className="size-4" />
          Module Render Error
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="font-mono text-xs text-muted-foreground">{message}</p>
        <Button size="sm" variant="outline" onClick={resetErrorBoundary} className="gap-1.5">
          <RefreshCw className="size-3.5" />
          Retry
        </Button>
      </CardContent>
    </Card>
  );
}

export function HealthPill({ label, ok, detail }: { label: string; ok: boolean; detail?: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg border bg-card px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        {ok ? (
          <CheckCircle2 className="size-3.5 text-emerald-600" />
        ) : (
          <AlertTriangle className="size-3.5 text-amber-600" />
        )}
        <span className="font-medium text-foreground">{label}</span>
      </div>
      {detail ? <span className="font-mono text-muted-foreground">{detail}</span> : null}
    </div>
  );
}
