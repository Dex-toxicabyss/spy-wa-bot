import { zodResolver } from '@hookform/resolvers/zod';
import { createFileRoute } from '@tanstack/react-router';
import { FileText, Megaphone, Send, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { AdminCheckingSkeleton, AdminRequiredCard } from '@/components/admin-gate';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  useAuthSessionQuery,
  useBroadcastMutation,
  useCommandsQuery,
  useSimulatorDispatchMutation,
} from '@/lib/queries';
import { useUiStore } from '@/store/ui-store';

const SimFormSchema = z.object({
  senderPhone: z.string().min(6, 'Enter a valid WhatsApp phone number'),
  senderName: z.string().min(1, 'Sender name is required'),
  messageText: z.string().min(1, 'Enter a command or message'),
});
type SimFormValues = z.infer<typeof SimFormSchema>;

const BroadcastSchema = z.object({
  targetFilter: z.enum(['all', 'registered', 'premium']),
  message: z.string().min(3, 'Broadcast message must be at least 3 characters'),
});
type BroadcastValues = z.infer<typeof BroadcastSchema>;

const QUICK_COMMAND_TEMPLATES = [
  'menu',
  'menu sticker',
  'brat deploy jumat',
  'qr https://spybot.dev',
  'barcode SPY-2026-V21',
  'weton 1945-08-17',
  'daily',
  'tebakkata',
  'topdf Laporan|Build selesai 100%',
  'kick @6285711223344',
];

function SimulatorContent() {
  const dispatchMut = useSimulatorDispatchMutation();
  const broadcastMut = useBroadcastMutation();
  const { data: commandsData } = useCommandsQuery();
  const activePrefix = commandsData?.activePrefix || '!';
  const quickCommands = QUICK_COMMAND_TEMPLATES.map((tpl) => `${activePrefix}${tpl}`);
  const { simulatorHistory, appendSimulatorTurns, clearSimulatorHistory } = useUiStore();
  const [lastPayload, setLastPayload] = useState<unknown>(null);

  const form = useForm<SimFormValues>({
    resolver: zodResolver(SimFormSchema),
    defaultValues: {
      senderPhone: '6281234567890',
      senderName: 'Raffa',
      messageText: `${activePrefix}menu`,
    },
  });

  const broadcastForm = useForm<BroadcastValues>({
    resolver: zodResolver(BroadcastSchema),
    defaultValues: {
      targetFilter: 'all',
      message: '',
    },
  });

  const sendMessageText = async (values: SimFormValues) => {
    const now = new Date().toISOString();
    appendSimulatorTurns([
      {
        id: `in-${Date.now()}`,
        direction: 'inbound',
        senderName: values.senderName,
        text: values.messageText,
        timestamp: now,
      },
    ]);

    try {
      const result = await dispatchMut.mutateAsync({
        senderPhone: values.senderPhone,
        senderName: values.senderName,
        messageText: values.messageText,
        messageType: 'text',
      });
      setLastPayload(result.webhookPayloadSample);

      const outboundTurns = result.outboundMessages.map((msg, i) => ({
        id: `out-${Date.now()}-${i}`,
        direction: 'outbound' as const,
        senderName: 'SPY Bot',
        outbound: msg,
        status: result.executionStatus,
        latencyMs: result.latencyMs,
        webhookPayloadSample: result.webhookPayloadSample,
        timestamp: msg.timestamp,
      }));
      appendSimulatorTurns(outboundTurns);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Simulator dispatch failed');
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    await sendMessageText(values);
    form.setValue('messageText', '');
  });

  const onBroadcastSubmit = broadcastForm.handleSubmit((values) => {
    broadcastMut.mutate(values, {
      onSuccess: () => broadcastForm.reset({ targetFilter: values.targetFilter, message: '' }),
    });
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Cloud API v21.0 Simulator & Broadcast</h1>
        <p className="text-sm text-muted-foreground">
          Execute real commands through the Fastify dispatcher, preview generated WebP
          stickers/QR/PDF outputs, and inspect payloads.
        </p>
      </div>

      <Tabs defaultValue="simulator" className="space-y-4">
        <TabsList>
          <TabsTrigger value="simulator" className="gap-1.5">
            <Sparkles className="size-3.5" />
            WhatsApp Interactive Simulator
          </TabsTrigger>
          <TabsTrigger value="broadcast" className="gap-1.5">
            <Megaphone className="size-3.5" />
            Cloud API Broadcast
          </TabsTrigger>
        </TabsList>

        <TabsContent value="simulator" className="grid gap-4 lg:grid-cols-12">
          <Card className="border-border/80 shadow-xs lg:col-span-7 flex flex-col">
            <CardHeader className="flex flex-row items-center justify-between border-b bg-emerald-950 text-emerald-50 rounded-t-xl py-3">
              <div>
                <CardTitle className="text-sm font-semibold">SPY Official Cloud API Chat</CardTitle>
                <CardDescription className="text-emerald-200/80 text-xs">
                  Live Meta Graph API v21.0 Sandbox
                </CardDescription>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={clearSimulatorHistory}
                className="text-emerald-100 hover:bg-emerald-900 hover:text-white"
              >
                <Trash2 className="mr-1.5 size-3.5" />
                Clear
              </Button>
            </CardHeader>

            <ScrollArea className="h-[420px] bg-[#EFEAE2] p-4">
              <div className="space-y-3">
                {simulatorHistory.length === 0 ? (
                  <div className="mx-auto max-w-sm rounded-xl border bg-white/90 p-4 text-center text-xs text-muted-foreground shadow-xs">
                    Click a quick preset below or type{' '}
                    <code className="font-mono font-semibold text-primary">{activePrefix}menu</code>{' '}
                    to test the live command dispatcher.
                  </div>
                ) : null}

                {simulatorHistory.map((turn) =>
                  turn.direction === 'inbound' ? (
                    <div key={turn.id} className="flex justify-end">
                      <div className="max-w-[82%] rounded-xl rounded-tr-none bg-[#D9FDD3] px-3 py-2 text-xs text-zinc-900 shadow-xs">
                        <div className="font-mono whitespace-pre-wrap">{turn.text}</div>
                      </div>
                    </div>
                  ) : (
                    <div key={turn.id} className="flex justify-start">
                      <div className="max-w-[88%] space-y-2 rounded-xl rounded-tl-none bg-white px-3.5 py-2.5 text-xs text-zinc-900 shadow-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-emerald-800">SPY</span>
                          {turn.status ? (
                            <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
                              {turn.status} • {turn.latencyMs}ms
                            </Badge>
                          ) : null}
                        </div>

                        {turn.outbound?.type === 'text' ? (
                          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                            {turn.outbound.text}
                          </pre>
                        ) : null}

                        {(turn.outbound?.type === 'sticker' || turn.outbound?.type === 'image') &&
                        turn.outbound.dataUrl ? (
                          <div className="space-y-1">
                            <img
                              src={turn.outbound.dataUrl}
                              alt="Generated bot media"
                              className={
                                turn.outbound.type === 'sticker'
                                  ? 'size-40 rounded-lg border bg-zinc-50 object-contain p-1'
                                  : 'max-h-60 rounded-lg border object-contain'
                              }
                            />
                            {turn.outbound.caption ? (
                              <p className="text-[11px] text-muted-foreground">
                                {turn.outbound.caption}
                              </p>
                            ) : null}
                          </div>
                        ) : null}

                        {turn.outbound?.type === 'document' && turn.outbound.dataUrl ? (
                          <a
                            href={turn.outbound.dataUrl}
                            download={turn.outbound.filename || 'document.pdf'}
                            className="flex items-center gap-2 rounded-lg border bg-emerald-50 p-2 text-emerald-900 hover:bg-emerald-100"
                          >
                            <FileText className="size-4" />
                            <div>
                              <div className="font-mono text-xs font-semibold">
                                {turn.outbound.filename}
                              </div>
                              <div className="text-[11px] text-emerald-700">
                                {turn.outbound.caption}
                              </div>
                            </div>
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ),
                )}
              </div>
            </ScrollArea>

            <CardContent className="space-y-3 border-t bg-card p-3">
              <div className="flex flex-wrap gap-1.5">
                {quickCommands.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-6 px-2 font-mono text-[11px]"
                    onClick={() => {
                      const vals = form.getValues();
                      void sendMessageText({ ...vals, messageText: preset });
                    }}
                  >
                    {preset}
                  </Button>
                ))}
              </div>

              <form onSubmit={onSubmit} className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    {...form.register('senderPhone')}
                    placeholder="Phone (e.g. 6281234567890)"
                    className="h-8 font-mono text-xs"
                  />
                  <Input
                    {...form.register('senderName')}
                    placeholder="Sender Name"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    {...form.register('messageText')}
                    placeholder={`Type a command like ${activePrefix}menu, ${activePrefix}brat hello, ${activePrefix}weton 1945-08-17...`}
                    className="font-mono text-xs"
                  />
                  <Button type="submit" disabled={dispatchMut.isPending} className="gap-1.5">
                    <Send className="size-3.5" />
                    Send
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-border/80 shadow-xs lg:col-span-5">
            <CardHeader>
              <CardTitle className="text-base">Meta Webhook JSON Envelope</CardTitle>
              <CardDescription>
                Exact Graph API v21.0 inbound event structure passed to the dispatcher
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[460px] rounded-lg border bg-zinc-950 p-3 text-emerald-300">
                <pre className="font-mono text-[11px] leading-relaxed">
                  {JSON.stringify(
                    lastPayload ?? {
                      hint: 'Send a command in the simulator to inspect its live Meta Cloud API v21.0 payload.',
                    },
                    null,
                    2,
                  )}
                </pre>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="broadcast">
          <Card className="max-w-2xl border-border/80 shadow-xs">
            <CardHeader>
              <CardTitle className="text-base">Official Cloud API Broadcast</CardTitle>
              <CardDescription>
                Send an announcement via WhatsAppCloudAdapter to registered or premium users.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onBroadcastSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="targetFilter" className="text-xs font-medium">
                    Target Audience
                  </label>
                  <Select
                    value={broadcastForm.watch('targetFilter')}
                    onValueChange={(v) =>
                      broadcastForm.setValue('targetFilter', v as BroadcastValues['targetFilter'])
                    }
                  >
                    <SelectTrigger id="targetFilter">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Active Users (Non-Banned)</SelectItem>
                      <SelectItem value="registered">Registered Users Only</SelectItem>
                      <SelectItem value="premium">Premium Members Only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="broadcastMsg" className="text-xs font-medium">
                    Announcement Message
                  </label>
                  <Textarea
                    id="broadcastMsg"
                    rows={5}
                    placeholder="Write your announcement message..."
                    {...broadcastForm.register('message')}
                  />
                </div>
                <Button type="submit" disabled={broadcastMut.isPending} className="gap-2">
                  <Megaphone className="size-4" />
                  Send Cloud API Broadcast
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SimulatorPage() {
  const { data: auth, isLoading } = useAuthSessionQuery();
  if (isLoading) return <AdminCheckingSkeleton />;
  if (!auth?.isAdmin) return <AdminRequiredCard sectionName="Cloud Simulator & Broadcast" />;
  return <SimulatorContent />;
}

export const Route = createFileRoute('/simulator')({
  component: SimulatorPage,
});
