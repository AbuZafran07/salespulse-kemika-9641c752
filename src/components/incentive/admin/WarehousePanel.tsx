import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type SchemeRow } from '@/lib/incentive/api';
import { WAREHOUSE_KPI_WEIGHTS, floorMul, incidentScore, warehouseKpiScore, warehouseRelease } from '@/lib/incentive/calc';
import { pct, periodLabel, rp } from '@/lib/incentive/format';

type Mode = 'percent' | 'incident';
interface ComponentInput { mode: Mode; value: string }

const toScore = (c: ComponentInput) => {
  const n = Number(c.value.replace(',', '.'));
  if (!Number.isFinite(n) || c.value.trim() === '') return null;
  return c.mode === 'incident' ? incidentScore(Math.max(0, Math.floor(n))) : Math.min(1, Math.max(0, n / 100));
};

export function WarehousePanel({ scheme, period }: { scheme: SchemeRow; period: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: kpis = [] } = useQuery({ queryKey: ['incentive', 'wh-kpi', scheme.id], queryFn: () => incentiveApi.warehouseKpi(scheme.id) });
  const { data: summary = [] } = useQuery({ queryKey: ['incentive', 'admin-summary', scheme.id], queryFn: () => incentiveApi.adminSummary(scheme.id) });
  const { data: participants = [] } = useQuery({ queryKey: ['incentive', 'participants', scheme.id], queryFn: () => incentiveApi.participants(scheme.id) });
  const { data: periods = [] } = useQuery({ queryKey: ['incentive', 'periods', scheme.id], queryFn: () => incentiveApi.periods(scheme.id) });
  const periodRow = periods.find((p) => p.period === period);
  const { data: results = [] } = useQuery({
    queryKey: ['incentive', 'person-results', periodRow?.id],
    queryFn: () => incentiveApi.personResults(periodRow ? [periodRow.id] : []),
    enabled: !!periodRow,
  });

  const saved = kpis.find((k) => k.period === period);
  const month = summary.find((s) => s.period === period);
  const locked = !!periodRow && periodRow.status !== 'open';

  const [inputs, setInputs] = useState<ComponentInput[]>(() => WAREHOUSE_KPI_WEIGHTS.map(() => ({ mode: 'percent', value: '' })));
  useEffect(() => {
    setInputs(WAREHOUSE_KPI_WEIGHTS.map((_, i) => ({
      mode: 'percent', value: saved?.components?.[i] != null ? String(Math.round(saved.components[i] * 10000) / 100) : '',
    })));
  }, [saved?.id, saved?.components, period]);

  const scores = inputs.map(toScore);
  const complete = scores.every((s) => s !== null);
  const score = complete ? warehouseKpiScore(scores as number[]) : null;
  const effectiveScore = locked ? saved?.score ?? null : score ?? saved?.score ?? null;
  const team = month?.warehouse_team_amount ?? 0;
  const release = effectiveScore == null ? null : warehouseRelease(team, effectiveScore);

  const warehousePeople = participants.filter((p) => p.team === 'warehouse');
  const rows = useMemo(() => warehousePeople.map((pt) => {
    const r = results.find((x) => x.participant_id === pt.id);
    return { pt, amount: r ? r.final_amount : release ? floorMul(release.released, pt.share_in_team) : null, final: !!r };
  }), [warehousePeople, results, release]);

  const save = useMutation({
    mutationFn: () => incentiveApi.setWarehouseKpi(scheme.id, period, scores as number[]),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentive'] }); toast({ title: 'Skor KPI Warehouse disimpan' }); },
    onError: (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' }),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Skor KPI Warehouse — {periodLabel(period)}</CardTitle>
          <CardDescription>Input tanggal 1–5 bulan berikutnya, sebelum periode dikunci. Komponen insiden: 0 = 100%, 1 = 50%, ≥2 = 0%.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {inputs.map((c, i) => (
            <div key={i} className="grid grid-cols-[1fr_8rem_6rem] gap-2 items-center">
              <span className="text-sm">Komponen {i + 1} <span className="text-muted-foreground">({pct(WAREHOUSE_KPI_WEIGHTS[i], 0)})</span></span>
              <Select value={c.mode} disabled={locked}
                onValueChange={(m: Mode) => setInputs((xs) => xs.map((x, j) => (j === i ? { mode: m, value: '' } : x)))}>
                <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="percent">Persen (%)</SelectItem>
                  <SelectItem value="incident">Jumlah insiden</SelectItem>
                </SelectContent>
              </Select>
              <Input className="h-8" inputMode="decimal" disabled={locked} value={c.value}
                placeholder={c.mode === 'percent' ? '0–100' : '0, 1, 2…'}
                onChange={(e) => setInputs((xs) => xs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
            </div>
          ))}
          <div className="flex items-center justify-between pt-2">
            <div className="text-sm">
              Skor: <span className="font-semibold">{effectiveScore == null ? '–' : pct(effectiveScore)}</span>
              {release && <Badge className="ml-2" variant={release.payoutPct === 1 ? 'default' : release.payoutPct ? 'secondary' : 'destructive'}>
                Cair {pct(release.payoutPct, 0)}</Badge>}
            </div>
            <Button size="sm" onClick={() => save.mutate()} disabled={locked || !complete || save.isPending}>
              {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Simpan
            </Button>
          </div>
          {locked && <p className="text-xs text-muted-foreground">Periode sudah dikunci; skor tidak bisa diubah.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Bagian Tim Warehouse</CardTitle>
          <CardDescription>
            Bagian tim {rp(team)}{release && <> · cair {rp(release.released)} · ditahan {rp(locked ? saved?.held_amount ?? release.held : release.held)}</>}
            {!locked && ' (estimasi)'}
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Nama</TableHead><TableHead>Peran</TableHead><TableHead className="text-right">Porsi</TableHead><TableHead className="text-right">Cair</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map(({ pt, amount, final }) => (
                <TableRow key={pt.id}>
                  <TableCell className="font-medium">{pt.person_name}</TableCell>
                  <TableCell>{pt.role_label}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(pt.share_in_team, 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{amount == null ? '–' : rp(amount)}{!final && amount != null && <span className="text-muted-foreground"> *</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.some((r) => !r.final && r.amount != null) && <p className="text-xs text-muted-foreground mt-2">* estimasi, final setelah lock dan cek HR.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
