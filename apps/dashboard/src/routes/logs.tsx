import type { MessageLogDto } from '@spy/shared';
import { createFileRoute } from '@tanstack/react-router';
import { RefreshCw, ScrollText } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AdminCheckingSkeleton, AdminRequiredCard } from '@/components/admin-gate';
import { AdapterBadge, LogStatusBadge } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuthSessionQuery, useLogsQuery } from '@/lib/queries';

function LogsContent() {
  const { data, isLoading, refetch, isFetching } = useLogsQuery();
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [selectedLog, setSelectedLog] = useState<MessageLogDto | null>(null);

  const items = useMemo(() => {
    const list = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((log) => {
      if (statusFilter !== 'ALL' && log.status !== statusFilter) return false;
      if (!q) return true;
      return (
        log.rawText.toLowerCase().includes(q) ||
        log.senderName.toLowerCase().includes(q) ||
        log.senderPhone.includes(q) ||
        (log.commandName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [data?.items, statusFilter, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Webhook & Execution Logs</h1>
          <p className="text-sm text-muted-foreground">
            Click any row to inspect the Meta WhatsApp Cloud API v21.0 webhook payload and response
            trace.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="gap-1.5"
        >
          <RefreshCw className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh Logs
        </Button>
      </div>

      <Card className="border-border/80 shadow-xs">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Recent Events ({items.length})</CardTitle>
            <CardDescription>Auto-polls every 8 seconds</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter logs by command or user..."
              className="w-64 font-mono text-xs"
            />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-44 text-xs">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="SUCCESS">SUCCESS</SelectItem>
                <SelectItem value="ADAPTER_UNSUPPORTED">ADAPTER_UNSUPPORTED</SelectItem>
                <SelectItem value="ANON_RELAY">ANON_RELAY</SelectItem>
                <SelectItem value="GAME_ANSWER">GAME_ANSWER</SelectItem>
                <SelectItem value="RATE_LIMITED">RATE_LIMITED</SelectItem>
                <SelectItem value="BANNED">BANNED</SelectItem>
                <SelectItem value="ERROR">ERROR</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {['l1', 'l2', 'l3', 'l4', 'l5', 'l6'].map((id) => (
                <Skeleton key={id} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Sender</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead>Adapter</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((log) => (
                  <TableRow
                    key={log.id}
                    className="cursor-pointer hover:bg-muted/40"
                    onClick={() => setSelectedLog(log)}
                  >
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium">{log.senderName}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {log.senderPhone}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate font-mono text-xs text-primary">
                      {log.rawText}
                    </TableCell>
                    <TableCell>
                      <AdapterBadge cloudApiSupported={log.status !== 'ADAPTER_UNSUPPORTED'} />
                    </TableCell>
                    <TableCell>
                      <LogStatusBadge status={log.status} />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {log.latencyMs}ms
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Sheet open={Boolean(selectedLog)} onOpenChange={(open) => !open && setSelectedLog(null)}>
        <SheetContent className="w-full sm:max-w-xl">
          {selectedLog ? (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2 text-base">
                  <ScrollText className="size-4 text-primary" />
                  Webhook Event Payload
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">
                  {selectedLog.waMessageId ?? selectedLog.id}
                </SheetDescription>
              </SheetHeader>
              <div className="mt-5 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <LogStatusBadge status={selectedLog.status} />
                  <Badge variant="outline" className="font-mono text-xs">
                    {selectedLog.adapterUsed}
                  </Badge>
                  <Badge variant="secondary" className="font-mono text-xs">
                    {selectedLog.latencyMs}ms
                  </Badge>
                </div>

                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Response Preview
                  </p>
                  <div className="rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                    {selectedLog.responsePreview ?? '-'}
                  </div>
                </div>

                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    JSON Webhook Payload
                  </p>
                  <ScrollArea className="h-80 rounded-lg border bg-zinc-950 p-3 text-emerald-300">
                    <pre className="font-mono text-[11px] leading-relaxed">
                      {JSON.stringify(selectedLog.payloadJson ?? {}, null, 2)}
                    </pre>
                  </ScrollArea>
                </div>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function LogsPage() {
  const { data: auth, isLoading } = useAuthSessionQuery();
  if (isLoading) return <AdminCheckingSkeleton />;
  if (!auth?.isAdmin) return <AdminRequiredCard sectionName="Webhook Logs" />;
  return <LogsContent />;
}

export const Route = createFileRoute('/logs')({
  component: LogsPage,
});
