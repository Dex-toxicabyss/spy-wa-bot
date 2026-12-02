import { KeyRound, LogOut, QrCode, RefreshCw, Smartphone, Wifi, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useBaileysConnectMutation,
  useBaileysLogoutMutation,
  useBaileysPairingCodeMutation,
  useBaileysStatusQuery,
} from '@/lib/queries';

export function BaileysLinkerCard() {
  const { data: status } = useBaileysStatusQuery();
  const connectMut = useBaileysConnectMutation();
  const pairingMut = useBaileysPairingCodeMutation();
  const logoutMut = useBaileysLogoutMutation();
  const [phoneInput, setPhoneInput] = useState('6281234567890');
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  if (!status || status.connectionStatus === 'disabled') {
    return null;
  }

  const badgeMap = {
    connected: { label: 'CONNECTED', className: 'bg-emerald-600 text-white' },
    qr_ready: { label: 'QR READY TO SCAN', className: 'bg-amber-500 text-zinc-950' },
    connecting: { label: 'CONNECTING...', className: 'bg-secondary text-secondary-foreground' },
    disconnected: { label: 'DISCONNECTED', className: 'bg-muted text-muted-foreground' },
    error: { label: 'ERROR', className: 'bg-destructive text-white' },
    disabled: { label: 'DISABLED', className: 'bg-muted text-muted-foreground' },
  };
  const badge = badgeMap[status.connectionStatus];

  const handleRequestPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await pairingMut.mutateAsync(phoneInput);
    setPairingCode(res.code);
  };

  return (
    <Card className="border-emerald-200 bg-card shadow-xs">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Smartphone className="size-4 text-primary" />
            WhatsApp Web (Baileys) Multi-Device Link
          </CardTitle>
          <CardDescription>
            Link your WhatsApp account directly via QR scan or 8-digit pairing code (unlocks all 301
            commands including Group moderation)
          </CardDescription>
        </div>
        <Badge className={`font-mono text-[11px] ${badge.className}`}>{badge.label}</Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        {status.lastError ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            {status.lastError}
          </div>
        ) : null}

        {status.connectionStatus === 'connected' && status.connectedUser ? (
          <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-full bg-emerald-600 text-white">
                <Wifi className="size-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-emerald-950">
                  {status.connectedUser.name || 'WhatsApp Connected'}
                </div>
                <div className="font-mono text-xs text-emerald-800">{status.connectedUser.id}</div>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => logoutMut.mutate()}
              disabled={logoutMut.isPending}
              className="gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
            >
              <LogOut className="size-3.5" />
              Unlink Session
            </Button>
          </div>
        ) : (
          <Tabs defaultValue="qr" className="space-y-4">
            <TabsList>
              <TabsTrigger value="qr" className="gap-1.5">
                <QrCode className="size-3.5" />
                Scan QR Code
              </TabsTrigger>
              <TabsTrigger value="code" className="gap-1.5">
                <KeyRound className="size-3.5" />
                Pairing Code
              </TabsTrigger>
            </TabsList>

            <TabsContent value="qr" className="flex flex-col items-center gap-4 sm:flex-row">
              <div className="flex size-52 shrink-0 items-center justify-center rounded-xl border bg-white p-2 shadow-xs">
                {status.qrDataUrl ? (
                  <img
                    src={status.qrDataUrl}
                    alt="WhatsApp Baileys QR Code"
                    className="size-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
                    <WifiOff className="size-6 opacity-50" />
                    <span>
                      {status.connectionStatus === 'connecting'
                        ? 'Generating QR code...'
                        : 'Click Generate QR to link'}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-3 text-xs text-muted-foreground">
                <ol className="list-decimal space-y-1.5 pl-4 text-foreground">
                  <li>
                    Open <strong>WhatsApp</strong> on your phone.
                  </li>
                  <li>
                    Tap <strong>Settings / Menu → Linked Devices → Link a Device</strong>.
                  </li>
                  <li>Point your camera at this QR code (or scan from the API terminal).</li>
                </ol>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => connectMut.mutate()}
                    disabled={connectMut.isPending}
                    className="gap-1.5"
                  >
                    <RefreshCw
                      className={`size-3.5 ${connectMut.isPending ? 'animate-spin' : ''}`}
                    />
                    {status.qrDataUrl ? 'Refresh QR' : 'Connect & Generate QR'}
                  </Button>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="code" className="space-y-3">
              <form onSubmit={(e) => void handleRequestPairing(e)} className="flex max-w-md gap-2">
                <Input
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="6281234567890"
                  className="font-mono text-xs"
                />
                <Button type="submit" size="sm" disabled={pairingMut.isPending}>
                  Get Code
                </Button>
              </form>
              {pairingCode ? (
                <div className="inline-block rounded-lg border bg-emerald-50 px-4 py-2 font-mono text-xl font-bold tracking-widest text-emerald-900">
                  {pairingCode}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Enter your WhatsApp number (with country code, e.g. 62812...) and choose "Link
                  with phone number instead".
                </p>
              )}
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}
