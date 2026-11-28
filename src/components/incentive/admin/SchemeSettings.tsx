import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Loader2, Play, Save, Square, Trash2, Plus } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type ParticipantRow, type SchemeRow } from '@/lib/incentive/api';
import { periodLabel, pct, rp } from '@/lib/incentive/format';

const num = (s: string) => Number(s.replace(',', '.'));
const NO_USER = '__none__';

export function SchemeSettings({ scheme }: { scheme: SchemeRow }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const draft = scheme.status === 'draft';
  const invalidate = () => qc.invalidateQueries({ queryKey: ['incentive'] });
  const onError = (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' });
  const ok = (title: string) => () => { invalidate(); toast({ title }); };

  const { data: tiers = [] } = useQuery({ queryKey: ['incentive', 'tiers', scheme.id], queryFn: () => incentiveApi.tiers(scheme.id) });
  const { data: targets = [] } = useQuery({ queryKey: ['incentive', 'targets', scheme.id], queryFn: () => incentiveApi.targets(scheme.id) });
  const { data: participants = [] } = useQuery({ queryKey: ['incentive', 'participants', scheme.id], queryFn: () => incentiveApi.participants(scheme.id) });
  const { data: profiles = [] } = useQuery({ queryKey: ['incentive', 'profiles'], queryFn: incentiveApi.profiles });

  // ── parameter ──
  const fields = [
    ['annual_target', 'Target tahunan (incl PPN, Rp)'], ['monthly_portion', 'Porsi bulanan (0–1)'], ['cap_pct', 'Atap (% target, 0–1)'],
    ['kpi_threshold', 'Ambang KPI tahunan (0–1)'], ['ppn_rate', 'Tarif PPN (0–1)'], ['sales_team_share', 'Porsi tim Sales (0–1)'],
    ['effective_from', 'Berlaku dari'], ['effective_to', 'Berlaku sampai'],
  ] as const;
  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => {
    setForm(Object.fromEntries(fields.map(([k]) => [k, String(scheme[k])])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheme]);
  const saveParams = useMutation({
    mutationFn: () => incentiveApi.updateRow('incentive_schemes', scheme.id, Object.fromEntries(fields.map(([k]) =>
      [k, k.startsWith('effective') ? form[k] : num(form[k])]))),
    onSuccess: ok('Parameter disimpan'), onError,
  });
  const setStatus = useMutation({
    mutationFn: (status: SchemeRow['status']) => incentiveApi.updateRow('incentive_schemes', scheme.id, { status }),
    onSuccess: ok('Status skema diperbarui'), onError,
  });
  const [confirm, setConfirm] = useState<SchemeRow['status'] | null>(null);

  // ── tier & target ──
  const saveTier = useMutation({
    mutationFn: ({ id, min, rate }: { id?: string; min: number; rate: number }) => id
      ? incentiveApi.updateRow('incentive_rate_tiers', id, { min_achievement: min, rate })
      : incentiveApi.insertRow('incentive_rate_tiers', { scheme_id: scheme.id, min_achievement: min, rate }),
    onSuccess: ok('Tier disimpan'), onError,
  });
  const delTier = useMutation({ mutationFn: (id: string) => incentiveApi.deleteRow('incentive_rate_tiers', id), onSuccess: ok('Tier dihapus'), onError });
  const saveTarget = useMutation({
    mutationFn: ({ id, value }: { id: string; value: number }) => incentiveApi.updateRow('incentive_monthly_targets', id, { target_incl_ppn: value }),
    onSuccess: ok('Target disimpan'), onError,
  });

  // ── peserta ──
  const saveParticipant = useMutation({
    mutationFn: ({ id, patch }: { id?: string; patch: Partial<ParticipantRow> }) => id
      ? incentiveApi.updateRow('incentive_participants', id, patch)
      : incentiveApi.insertRow('incentive_participants', { scheme_id: scheme.id, ...patch }),
    onSuccess: ok('Peserta disimpan'), onError,
  });
  const delParticipant = useMutation({ mutationFn: (id: string) => incentiveApi.deleteRow('incentive_participants', id), onSuccess: ok('Peserta dihapus'), onError });

  const [cloneOpen, setCloneOpen] = useState(false);
  const shareSum = (team: string, key: 'share_in_team' | 'kpi_share') =>
    participants.filter((p) => p.team === team).reduce((a, p) => a + p[key], 0);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-2 flex flex-row items-start justify-between space-y-0 gap-4">
          <div>
            <CardTitle className="text-base flex items-center gap-2">{scheme.code}
              <Badge variant={scheme.status === 'active' ? 'default' : scheme.status === 'draft' ? 'outline' : 'secondary'}>{scheme.status}</Badge></CardTitle>
            <CardDescription>
              {draft ? 'Skema draft: semua pengaturan bisa diubah. SO baru hanya dicatat untuk skema aktif.'
                : 'Skema sudah aktif/ditutup: parameter, tier dan target terkunci. Buat versi baru untuk perubahan.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {scheme.status === 'draft' && <Button size="sm" onClick={() => setConfirm('active')}><Play className="mr-2 h-4 w-4" />Aktifkan</Button>}
            {scheme.status === 'active' && <Button size="sm" variant="outline" onClick={() => setConfirm('closed')}><Square className="mr-2 h-4 w-4" />Tutup</Button>}
            <Button size="sm" variant="outline" onClick={() => setCloneOpen(true)}><Copy className="mr-2 h-4 w-4" />Versi Baru</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {fields.map(([k, label]) => (
              <div key={k} className="space-y-1">
                <Label htmlFor={`sp-${k}`} className="text-xs">{label}</Label>
                <Input id={`sp-${k}`} type={k.startsWith('effective') ? 'date' : 'text'} inputMode="decimal" disabled={!draft}
                  value={form[k] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Segmen {scheme.segment} · {scheme.has_warehouse_share ? `bagian Warehouse ${pct(1 - scheme.sales_team_share, 0)}` : 'tanpa bagian Warehouse'}</span>
            {draft && <Button size="sm" onClick={() => saveParams.mutate()} disabled={saveParams.isPending}>
              {saveParams.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Simpan Parameter</Button>}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Tier Tarif</CardTitle>
            <CardDescription>Tier dipilih dari pencapaian minimum terbesar yang ≤ pencapaian bulan itu.</CardDescription></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Min. Pencapaian</TableHead><TableHead>Tarif</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {tiers.map((t) => <TierRowEditor key={t.id} min={t.min_achievement} rate={t.rate} disabled={!draft}
                  onSave={(min, rate) => saveTier.mutate({ id: t.id, min, rate })} onDelete={() => delTier.mutate(t.id)} />)}
                {draft && <TierRowEditor min={NaN} rate={NaN} disabled={false} isNew onSave={(min, rate) => saveTier.mutate({ min, rate })} />}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Target Bulanan (incl PPN)</CardTitle>
            <CardDescription>Total {rp(targets.reduce((a, t) => a + t.target_incl_ppn, 0))} dari target tahunan {rp(scheme.annual_target)}.</CardDescription></CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                {targets.map((t) => <TargetRowEditor key={t.id} period={t.period} value={t.target_incl_ppn} disabled={!draft}
                  onSave={(v) => saveTarget.mutate({ id: t.id, value: v })} />)}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Peserta</CardTitle>
          <CardDescription>
            Total porsi — Sales {pct(shareSum('sales', 'share_in_team'), 0)} (KPI {pct(shareSum('sales', 'kpi_share'), 0)})
            {scheme.has_warehouse_share && <> · Warehouse {pct(shareSum('warehouse', 'share_in_team'), 0)}</>}.
            {!draft && ' Pada skema aktif hanya nama, akun dan tanggal aktif yang bisa diubah.'}
          </CardDescription></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead>Tim</TableHead><TableHead>Peran</TableHead><TableHead>Nama</TableHead><TableHead>Akun</TableHead>
              <TableHead>Porsi</TableHead><TableHead>Porsi KPI</TableHead><TableHead>Aktif dari</TableHead><TableHead>Aktif s/d</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {participants.map((p) => <ParticipantEditor key={p.id} p={p} draft={draft} profiles={profiles} hasWarehouse={scheme.has_warehouse_share}
                onSave={(patch) => saveParticipant.mutate({ id: p.id, patch })} onDelete={() => delParticipant.mutate(p.id)} />)}
              {draft && <ParticipantEditor draft profiles={profiles} hasWarehouse={scheme.has_warehouse_share}
                onSave={(patch) => saveParticipant.mutate({ patch })} />}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'active' ? `Aktifkan ${scheme.code}?` : `Tutup ${scheme.code}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'active'
                ? 'Setelah aktif, parameter, tier dan target tidak bisa diubah lagi. SO yang disetujui dalam rentang skema mulai dicatat. Jalankan Backfill di tab Periode untuk SO yang sudah masuk sebelumnya.'
                : 'SO baru tidak lagi dicatat ke skema ini.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirm) setStatus.mutate(confirm); setConfirm(null); }}>Ya, lanjutkan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {cloneOpen && <CloneDialog scheme={scheme} onClose={() => setCloneOpen(false)} onDone={ok('Versi baru dibuat (draft)')} onError={onError} />}
    </div>
  );
}

function TierRowEditor({ min, rate, disabled, isNew, onSave, onDelete }:
  { min: number; rate: number; disabled: boolean; isNew?: boolean; onSave: (min: number, rate: number) => void; onDelete?: () => void }) {
  const [m, setM] = useState(Number.isNaN(min) ? '' : String(min * 100));
  const [r, setR] = useState(Number.isNaN(rate) ? '' : String(rate * 100));
  const changed = isNew ? m !== '' && r !== '' : num(m) / 100 !== min || num(r) / 100 !== rate;
  return (
    <TableRow>
      <TableCell><div className="flex items-center gap-1"><Input className="h-8 w-20" disabled={disabled} value={m} onChange={(e) => setM(e.target.value)} placeholder="%" />%</div></TableCell>
      <TableCell><div className="flex items-center gap-1"><Input className="h-8 w-20" disabled={disabled} value={r} onChange={(e) => setR(e.target.value)} placeholder="%" />%</div></TableCell>
      <TableCell className="text-right whitespace-nowrap">
        {!disabled && changed && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Simpan" onClick={() => { onSave(num(m) / 100, num(r) / 100); if (isNew) { setM(''); setR(''); } }}>
          {isNew ? <Plus className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}</Button>}
        {!disabled && onDelete && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Hapus" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></Button>}
      </TableCell>
    </TableRow>
  );
}

function TargetRowEditor({ period, value, disabled, onSave }: { period: string; value: number; disabled: boolean; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const n = Number(v.replace(/\./g, ''));
  return (
    <TableRow>
      <TableCell className="text-sm">{periodLabel(period)}</TableCell>
      <TableCell>{disabled ? <span className="tabular-nums">{rp(value)}</span>
        : <Input className="h-8" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />}</TableCell>
      <TableCell className="w-10">{!disabled && Number.isFinite(n) && n !== value &&
        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Simpan" onClick={() => onSave(n)}><Save className="h-3.5 w-3.5" /></Button>}</TableCell>
    </TableRow>
  );
}

function ParticipantEditor({ p, draft, profiles, hasWarehouse, onSave, onDelete }: {
  p?: ParticipantRow; draft: boolean; profiles: { user_id: string; full_name: string }[]; hasWarehouse: boolean;
  onSave: (patch: Partial<ParticipantRow>) => void; onDelete?: () => void;
}) {
  const init = () => ({
    team: p?.team ?? 'sales', role_label: p?.role_label ?? '', person_name: p?.person_name ?? '', user_id: p?.user_id ?? NO_USER,
    share_in_team: p ? String(p.share_in_team) : '', kpi_share: p ? String(p.kpi_share) : '0',
    active_from: p?.active_from ?? '', active_to: p?.active_to ?? '',
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof ReturnType<typeof init>) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const patch: Partial<ParticipantRow> = {
    person_name: f.person_name.trim(), user_id: f.user_id === NO_USER ? null : f.user_id,
    active_from: f.active_from || null, active_to: f.active_to || null,
    ...(draft ? { team: f.team as ParticipantRow['team'], role_label: f.role_label.trim(), share_in_team: num(f.share_in_team), kpi_share: num(f.kpi_share) } : {}),
  };
  const changed = JSON.stringify(f) !== JSON.stringify(init());
  const valid = f.person_name.trim() && f.role_label.trim() && Number.isFinite(num(f.share_in_team));
  return (
    <TableRow>
      <TableCell>
        <Select value={f.team} onValueChange={set('team')} disabled={!draft}>
          <SelectTrigger className="h-8 w-28"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="sales">Sales</SelectItem>{hasWarehouse && <SelectItem value="warehouse">Warehouse</SelectItem>}</SelectContent>
        </Select>
      </TableCell>
      <TableCell><Input className="h-8 w-28" disabled={!draft} value={f.role_label} onChange={(e) => set('role_label')(e.target.value)} /></TableCell>
      <TableCell><Input className="h-8 w-40" value={f.person_name} onChange={(e) => set('person_name')(e.target.value)} /></TableCell>
      <TableCell>
        <Select value={f.user_id} onValueChange={set('user_id')}>
          <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_USER}>— tanpa akun —</SelectItem>
            {profiles.map((pr) => <SelectItem key={pr.user_id} value={pr.user_id}>{pr.full_name}</SelectItem>)}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell><Input className="h-8 w-16" disabled={!draft} value={f.share_in_team} onChange={(e) => set('share_in_team')(e.target.value)} /></TableCell>
      <TableCell><Input className="h-8 w-16" disabled={!draft} value={f.kpi_share} onChange={(e) => set('kpi_share')(e.target.value)} /></TableCell>
      <TableCell><Input className="h-8 w-36" type="date" value={f.active_from} onChange={(e) => set('active_from')(e.target.value)} /></TableCell>
      <TableCell><Input className="h-8 w-36" type="date" value={f.active_to} onChange={(e) => set('active_to')(e.target.value)} /></TableCell>
      <TableCell className="text-right whitespace-nowrap">
        {changed && valid && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Simpan"
          onClick={() => { onSave(patch); if (!p) setF(init()); }}>{p ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}</Button>}
        {draft && onDelete && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Hapus" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></Button>}
      </TableCell>
    </TableRow>
  );
}

function CloneDialog({ scheme, onClose, onDone, onError }: { scheme: SchemeRow; onClose: () => void; onDone: () => void; onError: (e: Error) => void }) {
  const [code, setCode] = useState(`${scheme.code}-v2`);
  const [from, setFrom] = useState('');
  const clone = useMutation({ mutationFn: () => incentiveApi.cloneScheme(scheme.id, code, from), onSuccess: () => { onDone(); onClose(); }, onError });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Versi Baru dari {scheme.code}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Menyalin parameter, tier, target (mulai bulan berlaku) dan peserta sebagai skema draft. Setelah versi baru diaktifkan,
            SO dengan tanggal ≥ berlaku-dari masuk ke versi baru. Atap kumulatif dihitung terpisah per versi.
          </p>
          <div className="space-y-1"><Label htmlFor="cl-code">Kode</Label><Input id="cl-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="cl-from">Berlaku dari</Label><Input id="cl-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button onClick={() => clone.mutate()} disabled={!code.trim() || !from || clone.isPending}>Buat Draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
