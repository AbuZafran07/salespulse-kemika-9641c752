import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, Send, CheckCircle2, ShieldCheck, BadgeCheck, Banknote, Plus, RefreshCw, Pencil, ExternalLink } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type PersonResultRow, type SchemeRow } from '@/lib/incentive/api';
import { STATUS_LABEL, periodLabel, pct, rp, statusVariant, wibDateTime } from '@/lib/incentive/format';
import type { IncentivePeriodStatus } from '@/lib/incentive/types';
import { cn } from '@/lib/utils';
import { WMS_URL, openWmsSo } from '@/lib/incentive/wms';

type Step = 'lock' | 'submit' | 'verify' | 'hrCheck' | 'approve' | 'markPaid';
const STEPS: { step: Step; from: IncentivePeriodStatus; label: string; icon: typeof Lock; at: string; by: string; deadline: string }[] = [
  { step: 'lock', from: 'open', label: 'Kunci', icon: Lock, at: 'locked_at', by: 'locked_by', deadline: 'tgl 5' },
  { step: 'submit', from: 'locked', label: 'Ajukan Rekap', icon: Send, at: 'submitted_at', by: 'submitted_by', deadline: 'tgl 10–15' },
  { step: 'verify', from: 'submitted', label: 'Verifikasi', icon: CheckCircle2, at: 'verified_at', by: 'verified_by', deadline: 'tgl 16–17' },
  { step: 'hrCheck', from: 'verified', label: 'Cek HR', icon: ShieldCheck, at: 'hr_checked_at', by: 'hr_checked_by', deadline: 'tgl 18' },
  { step: 'approve', from: 'hr_checked', label: 'Setujui', icon: BadgeCheck, at: 'approved_at', by: 'approved_by', deadline: 'tgl 19' },
  { step: 'markPaid', from: 'approved', label: 'Tandai Dibayar', icon: Banknote, at: 'paid_at', by: 'paid_by', deadline: 'tgl 25' },
];
const EVENT_LABEL = { approved: 'Disetujui', adjustment: 'Koreksi', cancel: 'Batal', manual: 'Manual' } as const;

export function PeriodPanel({ scheme, period }: { scheme: SchemeRow; period: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const invalidate = () => qc.invalidateQueries({ queryKey: ['incentive'] });
  const onError = (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' });

  const { data: periods = [] } = useQuery({ queryKey: ['incentive', 'periods', scheme.id], queryFn: () => incentiveApi.periods(scheme.id) });
  const { data: participants = [] } = useQuery({ queryKey: ['incentive', 'participants', scheme.id], queryFn: () => incentiveApi.participants(scheme.id) });
  const { data: profiles = [] } = useQuery({ queryKey: ['incentive', 'profiles'], queryFn: incentiveApi.profiles });
  const { data: ledger = [] } = useQuery({ queryKey: ['incentive', 'ledger', scheme.id, period], queryFn: () => incentiveApi.ledger(scheme.id, period) });
  const p = periods.find((x) => x.period === period);
  const { data: results = [] } = useQuery({
    queryKey: ['incentive', 'person-results', p?.id], queryFn: () => incentiveApi.personResults(p ? [p.id] : []), enabled: !!p,
  });
  const status: IncentivePeriodStatus = p?.status ?? 'open';
  const nameOf = (uid: string | null | undefined) => profiles.find((x) => x.user_id === uid)?.full_name ?? (uid ? '—' : '');

  const step = useMutation({
    mutationFn: (s: Step) => incentiveApi[s](scheme.id, period),
    onSuccess: (res) => {
      invalidate();
      const r = res as { status?: string; gugur_reason?: string | null };
      toast(r?.status === 'gugur'
        ? { title: 'Periode gugur', description: r.gugur_reason ?? undefined, variant: 'destructive' }
        : { title: 'Status periode diperbarui' });
    },
    onError,
  });

  const [editing, setEditing] = useState<PersonResultRow | null>(null);
  const [adjOpen, setAdjOpen] = useState(false);
  const backfill = useMutation({
    mutationFn: incentiveApi.backfill,
    onSuccess: (r) => { invalidate(); toast({ title: 'Backfill selesai', description: `Approved ${r.approved}, koreksi ${r.adjusted}, batal ${r.cancelled}, dilewati ${r.skipped}` }); },
    onError,
  });
  const canEditPeople = ['locked', 'submitted', 'verified'].includes(status);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">Periode {periodLabel(period)}
            <Badge variant={statusVariant(status)}>{STATUS_LABEL[status]}</Badge></CardTitle>
          <CardDescription>
            Setiap langkah memeriksa izin di Akses (termasuk untuk super admin). Pengaju tidak boleh memverifikasi atau menyetujui periode yang sama.
            {p?.gugur_reason && <span className="block text-destructive mt-1">{p.gugur_reason}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Langkah</TableHead><TableHead>Batas</TableHead><TableHead>Oleh</TableHead><TableHead>Waktu</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {STEPS.map((s) => {
                const rec = p as unknown as Record<string, string | null> | undefined;
                const at = rec?.[s.at];
                return (
                  <TableRow key={s.step}>
                    <TableCell className="font-medium"><s.icon className="inline mr-2 h-4 w-4" />{s.label}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{s.deadline}</TableCell>
                    <TableCell className="text-sm">{nameOf(rec?.[s.by])}</TableCell>
                    <TableCell className="text-xs">{at ? wibDateTime(at) : ''}</TableCell>
                    <TableCell className="text-right">
                      {status === s.from && (
                        <Button size="sm" onClick={() => step.mutate(s.step)} disabled={step.isPending}>
                          {step.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{s.label}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Hasil per Orang</CardTitle>
          <CardDescription>{p && status !== 'open' ? 'Snapshot saat lock. Eligibility dan prorata bisa diubah sampai cek HR selesai.' : 'Tersedia setelah periode dikunci.'}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Tim</TableHead><TableHead>Nama</TableHead><TableHead>Peran</TableHead><TableHead className="text-right">Bruto</TableHead>
              <TableHead className="text-right">Prorata</TableHead><TableHead>Eligible</TableHead><TableHead className="text-right">Final</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {results.map((r) => {
                const pt = participants.find((x) => x.id === r.participant_id);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs">{r.team === 'sales' ? 'Sales' : 'Warehouse'}</TableCell>
                    <TableCell className="font-medium">{pt?.person_name}</TableCell>
                    <TableCell>{pt?.role_label}</TableCell>
                    <TableCell className="text-right tabular-nums">{rp(r.gross_amount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(r.prorata_factor, 0)}</TableCell>
                    <TableCell>{r.eligible ? 'Ya' : <span className="text-destructive">Tidak — {r.ineligible_reason}</span>}</TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{rp(r.final_amount)}</TableCell>
                    <TableCell className="text-right">{canEditPeople &&
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditing(r)} aria-label="Ubah"><Pencil className="h-3.5 w-3.5" /></Button>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Ledger SO {periodLabel(period)}</CardTitle>
            <CardDescription>Append-only. Koreksi selalu dicatat sebagai baris baru di bulan berjalan.</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => backfill.mutate()} disabled={backfill.isPending}>
              {backfill.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Backfill dari WMS
            </Button>
            <Button size="sm" onClick={() => setAdjOpen(true)}><Plus className="mr-2 h-4 w-4" />Penyesuaian Manual</Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead>Waktu</TableHead><TableHead>Jenis</TableHead><TableHead>No SO</TableHead><TableHead className="text-right">DPP</TableHead>
              <TableHead className="text-right">PPN</TableHead><TableHead className="text-right">Realisasi</TableHead><TableHead>Dok.</TableHead>
              <TableHead>Sumber</TableHead><TableHead>Keterangan</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {ledger.map((e) => (
                <TableRow key={e.id} className={cn(WMS_URL && e.so_number && 'cursor-pointer hover:bg-accent/40')}
                  title={WMS_URL && e.so_number ? 'Buka SO di WMS (perlu login WMS)' : undefined}
                  onClick={() => WMS_URL && openWmsSo(e.so_number, e.wms_so_id)}>
                  <TableCell className="whitespace-nowrap">{wibDateTime(e.event_at)}</TableCell>
                  <TableCell>{EVENT_LABEL[e.event_type]}</TableCell>
                  <TableCell className="font-mono whitespace-nowrap">{e.so_number ?? '–'}
                    {WMS_URL && e.so_number && <ExternalLink className="inline ml-1 h-3 w-3 text-primary" />}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', e.dpp < 0 && 'text-destructive')}>{rp(e.dpp)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', e.ppn < 0 && 'text-destructive')}>{rp(e.ppn)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', e.realisasi_incl_ppn < 0 && 'text-destructive')}>{rp(e.realisasi_incl_ppn)}</TableCell>
                  <TableCell>{e.has_customer_po ? '✓' : <span className="text-destructive">✗</span>}</TableCell>
                  <TableCell>{e.source}</TableCell>
                  <TableCell className="text-muted-foreground">{[e.reason, e.original_period && `asal ${periodLabel(e.original_period)}`].filter(Boolean).join(' · ')}</TableCell>
                </TableRow>
              ))}
              {ledger.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-6">Belum ada event.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {editing && <PersonDialog row={editing} name={participants.find((x) => x.id === editing.participant_id)?.person_name ?? ''}
        onClose={() => setEditing(null)} onSaved={invalidate} onError={onError} />}
      {adjOpen && <ManualAdjustmentDialog scheme={scheme} onClose={() => setAdjOpen(false)} onSaved={invalidate} onError={onError} />}
    </div>
  );
}

function PersonDialog({ row, name, onClose, onSaved, onError }:
  { row: PersonResultRow; name: string; onClose: () => void; onSaved: () => void; onError: (e: Error) => void }) {
  const [eligible, setEligible] = useState(row.eligible);
  const [prorata, setProrata] = useState(String(row.prorata_factor));
  const [reason, setReason] = useState(row.ineligible_reason ?? '');
  const save = useMutation({
    mutationFn: () => incentiveApi.setPersonResult(row.id, eligible, Number(prorata), eligible ? null : reason),
    onSuccess: () => { onSaved(); onClose(); },
    onError,
  });
  const n = Number(prorata);
  const invalid = !Number.isFinite(n) || n < 0 || n > 1 || (!eligible && !reason.trim());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Cek HR — {name}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between"><Label htmlFor="pr-el">Memenuhi syarat</Label>
            <Switch id="pr-el" checked={eligible} onCheckedChange={setEligible} /></div>
          {!eligible && <div className="space-y-1"><Label htmlFor="pr-rs">Alasan (SP2/SP3/lalai)</Label>
            <Input id="pr-rs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
          <div className="space-y-1"><Label htmlFor="pr-pf">Faktor prorata (0–1)</Label>
            <Input id="pr-pf" inputMode="decimal" value={prorata} onChange={(e) => setProrata(e.target.value.replace(',', '.'))} /></div>
          <p className="text-xs text-muted-foreground">Final = bruto {rp(row.gross_amount)} × prorata, dibulatkan ke bawah; 0 jika tidak eligible.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button onClick={() => save.mutate()} disabled={invalid || save.isPending}>Simpan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManualAdjustmentDialog({ scheme, onClose, onSaved, onError }:
  { scheme: SchemeRow; onClose: () => void; onSaved: () => void; onError: (e: Error) => void }) {
  const [dpp, setDpp] = useState('');
  const [ppn, setPpn] = useState('');
  const [so, setSo] = useState('');
  const [reason, setReason] = useState('');
  const dppNum = Number(dpp.replace(/\./g, '').replace(',', '.'));
  const ppnNum = ppn.trim() === '' ? null : Number(ppn.replace(/\./g, '').replace(',', '.'));
  const save = useMutation({
    mutationFn: () => incentiveApi.addManualAdjustment({ schemeId: scheme.id, dpp: dppNum, ppn: ppnNum, reason, soNumber: so.trim() || null }),
    onSuccess: () => { onSaved(); onClose(); },
    onError,
  });
  const invalid = !Number.isFinite(dppNum) || dpp.trim() === '' || (ppnNum !== null && !Number.isFinite(ppnNum)) || !reason.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Penyesuaian Manual — {scheme.code}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">Dicatat di bulan berjalan. Nilai negatif untuk mengurangi.</p>
          <div className="space-y-1"><Label htmlFor="ma-dpp">DPP (Rp)</Label><Input id="ma-dpp" inputMode="numeric" value={dpp} onChange={(e) => setDpp(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="ma-ppn">PPN (Rp, kosong = {pct(scheme.ppn_rate, 0)} × DPP)</Label><Input id="ma-ppn" inputMode="numeric" value={ppn} onChange={(e) => setPpn(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="ma-so">No SO (opsional)</Label><Input id="ma-so" value={so} onChange={(e) => setSo(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="ma-rs">Alasan (wajib)</Label><Textarea id="ma-rs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button onClick={() => save.mutate()} disabled={invalid || save.isPending}>Simpan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
