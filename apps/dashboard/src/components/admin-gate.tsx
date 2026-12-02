import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { KeyRound, Lock, ShieldAlert, Unlock } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
import { Skeleton } from '@/components/ui/skeleton';
import { spyApi } from '@/lib/api';
import { useAuthSessionQuery } from '@/lib/queries';
import { useUiStore } from '@/store/ui-store';

export function AdminLoginDialog() {
  const qc = useQueryClient();
  const { adminLoginOpen, setAdminLoginOpen, setAdminKey } = useUiStore();
  const { data: auth } = useAuthSessionQuery();
  const [keyInput, setKeyInput] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setSubmitting(true);
    try {
      await spyApi.verifyAdminKey(keyInput.trim());
      setAdminKey(keyInput.trim());
      setKeyInput('');
      setAdminLoginOpen(false);
      await qc.invalidateQueries();
      toast.success('Mode Admin aktif!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Admin Key tidak valid');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={adminLoginOpen} onOpenChange={setAdminLoginOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary" />
            Admin Console Login
          </DialogTitle>
          <DialogDescription>
            Masukkan nilai <code className="font-mono text-xs">ADMIN_API_KEY</code> dari environment
            server untuk membuka panel kontrol utama & sesi WA owner.
          </DialogDescription>
        </DialogHeader>

        {auth?.authRequired && !auth.adminKeyConfigured ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <div className="mb-1 flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="size-4" />
              ADMIN_API_KEY belum diset di server
            </div>
            Tambahkan variabel <code className="font-mono">ADMIN_API_KEY</code> di Railway Variables
            milik service <strong>spy-wa-bot</strong> lalu Deploy, lalu login memakai key tersebut
            di sini.
          </div>
        ) : null}

        <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
          <Input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Masukkan ADMIN_API_KEY..."
            className="font-mono text-sm"
            autoFocus
          />
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setAdminLoginOpen(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={
                submitting ||
                !keyInput.trim() ||
                Boolean(auth?.authRequired && !auth.adminKeyConfigured)
              }
              className="gap-1.5"
            >
              <Unlock className="size-3.5" />
              {submitting ? 'Memverifikasi...' : 'Masuk Admin'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdminCheckingSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export function AdminRequiredCard({ sectionName }: { sectionName: string }) {
  const { setAdminLoginOpen } = useUiStore();
  const { data: auth } = useAuthSessionQuery();

  return (
    <Card className="mx-auto max-w-xl border-border/80 shadow-xs">
      <CardHeader>
        <div className="mb-2 flex size-11 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
          <Lock className="size-5" />
        </div>
        <CardTitle className="text-lg">Halaman {sectionName} Terkunci</CardTitle>
        <CardDescription>
          Demi keamanan akun WhatsApp dan data pengguna owner, bagian ini hanya dapat diakses oleh
          Admin. Pengunjung tetap bebas menjelajahi katalog 301 command atau membuat bot WhatsApp
          sendiri.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {auth?.authRequired && !auth.adminKeyConfigured ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <strong>Info Owner:</strong> Variabel <code className="font-mono">ADMIN_API_KEY</code>{' '}
            belum diisi di Railway Variables. Isi dulu variabel tersebut di Railway supaya kamu bisa
            login dari sini.
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAdminLoginOpen(true)} className="gap-1.5">
            <KeyRound className="size-4" />
            Login sebagai Admin
          </Button>
          <Button asChild variant="outline">
            <Link to="/bots">Buat Bot WA Sendiri</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/commands">Lihat Katalog 301 Command</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
