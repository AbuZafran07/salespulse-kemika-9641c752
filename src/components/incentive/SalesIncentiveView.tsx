// Tampilan Tim / Pribadi. Data hanya dari get_incentive_sales_view — tidak memuat dana total,
// atap, tarif asli, porsi, maupun data tim pendukung.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Target, Wallet, TrendingUp, Percent, Users, Loader2, Send, Lock, CheckCircle2, ShieldCheck, BadgeCheck, AlertTriangle } from 'lucide-react';
import { KPICard } from '@/components/KPICard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi } from '@/lib/incentive/api';
import { STATUS_LABEL, STATUS_ORDER, pct, periodLabel, ratePct, rp, statusVariant, wibDate, wibDateTime } from '@/lib/incentive/format';
import type { SalesView, SalesViewPerson } from '@/lib/incentive/types';
import { cn } from '@/lib/utils';

const ADJ_LABEL = { adjustment: 'Koreksi nilai', cancel: 'Batal', manual: 'Penyesuaian manual' } as const;

export function AchievementBar({ achievement, marks }: { achievement: number; marks: number[] }) {
  const max = Math.max(1.3, (marks[marks.length - 1] ?? 1.2) + 0.1, achievement + 0.05);
  const width = Math.min(100, (achievement / max) * 100);
  return (
    <div className="space-y-1">
      <div className="relative h-4 rounded-full bg-muted overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all',
            achievement >= 1 ? 'bg-emerald-500' : achievement >= 0.8 ? 'bg-amber-500' : 'bg-rose-500')}
          style={{ width: `${width}%` }}
        />
        {marks.map((m) => (
          <div key={m} className="absolute top-0 h-full w-px bg-foreground/40" style={{ left: `${(m / max) * 100}%` }} />
        ))}
      </div>
      <div className="relative h-4 text-[10px] text-muted-foreground">
        {marks.map((m) => (
          <span key={m} className="absolute -translate-x-1/2" style={{ left: `${(m / max) * 100}%` }}>{Math.round(m * 100)}%</span>
        ))}
      </div>
    </div>
  );
}

function useWorkflowAction(schemeId: string, period: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (action: 'submit' | 'lock' | 'verify' | 'hrCheck' | 'approve') => {
      const res = await incentiveApi[action](schemeId, period);
      return { action, res };
    },
    onSuccess: ({ action, res }) => {
      qc.invalidateQueries({ queryKey: ['incentive'] });
      const r = res as { status?: string; gugur_reason?: string | null };
      if (r?.status === 'gugur') {
        toast({ title: 'Periode gugur', description: r.gugur_reason ?? undefined, variant: 'destructive' });
      } else {
        toast({ title: action === 'submit' ? 'Rekap diajukan' : 'Status periode diperbarui' });
      }
    },
    onError: (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' }),
  });
}

function HrDialog({ person, onClose }: { person: SalesViewPerson; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [eligible, setEligible] = useState(person.eligible);
  const [prorata, setProrata] = useState(String(person.prorata_factor ?? 1));
  const [reason, setReason] = useState(person.ineligible_reason ?? '');
  const save = useMutation({
    mutationFn: () => incentiveApi.setPersonResult(person.result_id!, eligible, Number(prorata), eligible ? null : reason),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentive'] }); toast({ title: 'Data HR disimpan' }); onClose(); },
    onError: (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' }),
  });
  const prorataNum = Number(prorata);
  const invalid = !Number.isFinite(prorataNum) || prorataNum < 0 || prorataNum > 1 || (!eligible && !reason.trim());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Cek HR — {person.person_name}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <Label htmlFor="hr-eligible">Memenuhi syarat (tidak SP2/SP3/lalai)</Label>
            <Switch id="hr-eligible" checked={eligible} onCheckedChange={setEligible} />
          </div>
          {!eligible && (
            <div className="space-y-1">
              <Label htmlFor="hr-reason">Alasan</Label>
              <Input id="hr-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: SP2 bulan Maret" />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="hr-prorata">Faktor prorata (0–1)</Label>
            <Input id="hr-prorata" inputMode="decimal" value={prorata} onChange={(e) => setProrata(e.target.value.replace(',', '.'))} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button onClick={() => save.mutate()} disabled={invalid || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SalesIncentiveView({ schemeId, period }: { schemeId: string; period: string }) {
  const { data: v, isLoading, error } = useQuery({
    queryKey: ['incentive', 'sales-view', schemeId, period],
    queryFn: () => incentiveApi.salesView(schemeId, period),
  });
  const action = useWorkflowAction(schemeId, period);
  const [hrPerson, setHrPerson] = useState<SalesViewPerson | null>(null);

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (error || !v) return <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{(error as Error)?.message ?? 'Data tidak tersedia'}</CardContent></Card>;

  const canEditHr = v.can_hr_check && ['locked', 'submitted', 'verified'].includes(v.status);
  const me = v.people.find((p) => p.is_me);

  return (
    <div className="space-y-6">
      <StatusCard v={v} pending={action.isPending} onAction={(a) => action.mutate(a)} />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <KPICard label="Target Bulan" value={rp(v.target_incl_ppn)} icon={Target} autoFitText className="bg-gradient-to-br from-indigo-600 to-indigo-500" tooltip="Target bulan ini, termasuk PPN." />
        <KPICard label="Realisasi" value={rp(v.realisasi_incl_ppn)} icon={TrendingUp} autoFitText className="bg-gradient-to-br from-teal-600 to-teal-500"
          tooltip="Nilai SO yang disetujui di bulan ini (termasuk PPN), sudah termasuk koreksi dan pembatalan." />
        <KPICard label="Pencapaian" value={pct(v.achievement)} icon={Percent} className="bg-gradient-to-br from-sky-600 to-sky-500"
          status={v.achievement >= 1 ? 'green' : v.achievement >= 0.8 ? 'yellow' : 'red'} />
        <KPICard label="Tarif Bersih Tim Sales" value={ratePct(v.net_sales_rate)} icon={Percent} className="bg-gradient-to-br from-violet-600 to-violet-500"
          tooltip="Persentase dari DPP yang menjadi insentif bulanan tim Sales pada range saat ini." />
        <KPICard label={v.is_snapshot ? 'Insentif Tim Sales' : 'Estimasi Insentif Tim'} value={rp(v.sales_team_amount)} icon={Wallet} autoFitText className="bg-gradient-to-br from-emerald-600 to-emerald-500"
          tooltip={v.is_snapshot ? 'Angka final saat periode dikunci.' : 'Estimasi berjalan; angka final ditetapkan saat periode dikunci.'} />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Pencapaian {periodLabel(v.period)}</CardTitle>
          <CardDescription>
            {v.next_range
              ? <>Sisa <span className="font-semibold text-foreground">{rp(v.next_range.remaining_rp)}</span> lagi untuk naik ke range {pct(v.next_range.min_achievement, 0)}.</>
              : 'Sudah di range tertinggi.'}
          </CardDescription>
        </CardHeader>
        <CardContent><AchievementBar achievement={v.achievement} marks={v.range_marks} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><Users className="h-4 w-4" />
            {v.view_level === 'team' ? 'Insentif per Orang' : 'Insentif Saya'}
          </CardTitle>
          {v.view_level === 'self' && !me && (
            <CardDescription>Akun Anda belum ditautkan ke peserta skema ini. Hubungi super admin.</CardDescription>
          )}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Nama</TableHead><TableHead>Peran</TableHead><TableHead className="text-right">Insentif</TableHead>
              <TableHead>Keterangan</TableHead>{canEditHr && <TableHead />}
            </TableRow></TableHeader>
            <TableBody>
              {v.people.map((p) => (
                <TableRow key={p.participant_id} className={p.is_me ? 'bg-accent/30' : undefined}>
                  <TableCell className="font-medium">{p.person_name}{p.is_me && <Badge variant="outline" className="ml-2 text-[10px]">Saya</Badge>}</TableCell>
                  <TableCell>{p.role_label}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(p.amount)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {!p.eligible ? <span className="text-destructive">Tidak memenuhi syarat{p.ineligible_reason ? ` — ${p.ineligible_reason}` : ''}</span>
                      : p.prorata_factor < 1 ? `Prorata ${pct(p.prorata_factor, 0)}` : ''}
                  </TableCell>
                  {canEditHr && (
                    <TableCell className="text-right">
                      {p.result_id && <Button size="sm" variant="outline" onClick={() => setHrPerson(p)}>Cek HR</Button>}
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {v.people.length === 0 && (
                <TableRow><TableCell colSpan={5} className="text-center text-sm text-muted-foreground py-6">Belum ada data.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">SO yang Dihitung</CardTitle>
          {v.ineligible_realisasi > 0 && (
            <CardDescription className="flex items-center gap-1 text-amber-600">
              <AlertTriangle className="h-3.5 w-3.5" />
              {rp(v.ineligible_realisasi)} belum dihitung karena dokumen PO/SP/kontrak customer belum ada.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>No SO</TableHead><TableHead>Customer</TableHead><TableHead>Disetujui</TableHead>
              <TableHead className="text-right">DPP</TableHead><TableHead className="text-right">Realisasi</TableHead><TableHead>Syarat Dokumen</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {v.so_list.map((s) => (
                <TableRow key={`${s.so_number}-${s.approved_at}`}>
                  <TableCell className="font-mono text-xs">{s.so_number}</TableCell>
                  <TableCell>{s.customer ?? '–'}</TableCell>
                  <TableCell className="text-xs">{wibDateTime(s.approved_at)}
                    {s.original_period && <div className="text-muted-foreground">dipindah dari {periodLabel(s.original_period)}</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{rp(s.dpp)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(s.realisasi_incl_ppn)}</TableCell>
                  <TableCell>{s.has_customer_po
                    ? <Badge variant="secondary">Lengkap</Badge>
                    : <Badge variant="destructive">Tidak memenuhi syarat</Badge>}</TableCell>
                </TableRow>
              ))}
              {v.so_list.length === 0 && (
                <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-6">Belum ada SO disetujui di bulan ini.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {v.adjustments.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Penyesuaian (Batal / Koreksi)</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>No SO</TableHead><TableHead>Jenis</TableHead><TableHead>Tanggal</TableHead>
                <TableHead className="text-right">DPP</TableHead><TableHead className="text-right">Realisasi</TableHead><TableHead>Keterangan</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {v.adjustments.map((a, i) => (
                  <TableRow key={`${a.so_number}-${a.event_at}-${i}`}>
                    <TableCell className="font-mono text-xs">{a.so_number ?? '–'}</TableCell>
                    <TableCell>{ADJ_LABEL[a.event_type]}</TableCell>
                    <TableCell className="text-xs">{wibDate(a.event_at)}</TableCell>
                    <TableCell className={cn('text-right tabular-nums', a.dpp < 0 && 'text-destructive')}>{rp(a.dpp)}</TableCell>
                    <TableCell className={cn('text-right tabular-nums', a.realisasi_incl_ppn < 0 && 'text-destructive')}>{rp(a.realisasi_incl_ppn)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{a.reason ?? ''}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {hrPerson && <HrDialog person={hrPerson} onClose={() => setHrPerson(null)} />}
    </div>
  );
}

type Action = 'submit' | 'lock' | 'verify' | 'hrCheck' | 'approve';

function StatusCard({ v, pending, onAction }: { v: SalesView; pending: boolean; onAction: (a: Action) => void }) {
  const now = Date.now();
  const submitOpen = now >= Date.parse(v.deadlines.submit_from) && now <= Date.parse(v.deadlines.submit_until);
  const buttons: { show: boolean; action: Action; label: string; icon: typeof Send }[] = [
    { show: v.can_lock && v.status === 'open', action: 'lock', label: 'Kunci Periode', icon: Lock },
    { show: v.can_submit && v.status === 'locked', action: 'submit', label: 'Ajukan Rekap', icon: Send },
    { show: v.can_verify && v.status === 'submitted', action: 'verify', label: 'Verifikasi', icon: CheckCircle2 },
    { show: v.can_hr_check && v.status === 'verified', action: 'hrCheck', label: 'Selesai Cek HR', icon: ShieldCheck },
    { show: v.can_approve && v.status === 'hr_checked', action: 'approve', label: 'Setujui', icon: BadgeCheck },
  ];
  const stepIndex = STATUS_ORDER.indexOf(v.status);
  return (
    <Card>
      <CardContent className="pt-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Status periode</span>
            <Badge variant={statusVariant(v.status)}>{STATUS_LABEL[v.status]}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {buttons.filter((b) => b.show).map((b) => (
              <Button key={b.action} size="sm" disabled={pending || (b.action === 'submit' && !submitOpen)} onClick={() => onAction(b.action)}>
                {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <b.icon className="mr-2 h-4 w-4" />}{b.label}
              </Button>
            ))}
          </div>
        </div>
        {v.status === 'gugur' ? (
          <p className="text-sm text-destructive">{v.gugur_reason}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {STATUS_ORDER.map((s, i) => (
              <span key={s} className={cn('text-[11px] rounded-full px-2 py-0.5 border',
                i <= stepIndex ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground')}>
                {STATUS_LABEL[s]}
              </span>
            ))}
          </div>
        )}
        {v.status === 'locked' && v.can_submit && (
          <p className="text-xs text-muted-foreground">
            Pengajuan rekap dibuka {wibDateTime(v.deadlines.submit_from)} sampai {wibDateTime(v.deadlines.submit_until)}.
            Lewat batas itu periode otomatis gugur.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
