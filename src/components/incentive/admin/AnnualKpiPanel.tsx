import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Banknote, Loader2, Save } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type AnnualKpiRow, type SchemeRow } from '@/lib/incentive/api';
import { pct, rp } from '@/lib/incentive/format';

export function AnnualKpiPanel({ scheme }: { scheme: SchemeRow }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: rows = [] } = useQuery({ queryKey: ['incentive', 'annual-kpi', scheme.id], queryFn: () => incentiveApi.annualKpi(scheme.id) });
  const { data: participants = [] } = useQuery({ queryKey: ['incentive', 'participants', scheme.id], queryFn: () => incentiveApi.participants(scheme.id) });
  const [fund, setFund] = useState<{ kpi_held_total: number; monthly_paid_total: number; kpi_fund: number } | null>(null);
  const onError = (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['incentive'] });

  const calc = useMutation({ mutationFn: () => incentiveApi.calcAnnualKpi(scheme.id), onSuccess: (r) => { setFund(r); invalidate(); }, onError });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<AnnualKpiRow> }) => incentiveApi.updateRow('incentive_annual_kpi', id, patch),
    onSuccess: () => { invalidate(); toast({ title: 'Disimpan' }); }, onError,
  });

  const people = participants.filter((p) => p.kpi_share > 0);
  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-start justify-between space-y-0 gap-4">
        <div>
          <CardTitle className="text-base">KPI Akhir Tahun — {scheme.code}</CardTitle>
          <CardDescription>
            Dana KPI = min(Σ KPI ditahan periode terkunci non-gugur, atap tahunan − Σ bagian bulanan periode dibayar).
            Dibayar jatah × min(skor, 1) jika skor ≥ {pct(scheme.kpi_threshold, 0)}. Isi skor lalu tekan Hitung.
          </CardDescription>
        </div>
        <Button size="sm" onClick={() => calc.mutate()} disabled={calc.isPending}>
          {calc.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />}Hitung
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 overflow-x-auto">
        {fund && (
          <p className="text-sm">KPI ditahan {rp(fund.kpi_held_total)} · bulanan dibayar {rp(fund.monthly_paid_total)} ·
            <span className="font-semibold"> dana KPI {rp(fund.kpi_fund)}</span></p>
        )}
        <Table>
          <TableHeader><TableRow>
            <TableHead>Nama</TableHead><TableHead>Peran</TableHead><TableHead className="text-right">Porsi KPI</TableHead>
            <TableHead className="text-right">Jatah</TableHead><TableHead>Skor (%)</TableHead><TableHead className="text-right">Dibayar</TableHead>
            <TableHead>Status</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {people.map((pt) => {
              const r = rows.find((x) => x.participant_id === pt.id);
              return <AnnualRow key={pt.id} name={pt.person_name} role={pt.role_label} share={pt.kpi_share} row={r}
                onScore={(score) => r && update.mutate({ id: r.id, patch: { kpi_score: score } })}
                onPaid={() => r && update.mutate({ id: r.id, patch: { status: 'paid' } })} />;
            })}
          </TableBody>
        </Table>
        {rows.length === 0 && <p className="text-xs text-muted-foreground">Tekan Hitung sekali untuk membuat baris jatah, lalu isi skor dan hitung ulang.</p>}
      </CardContent>
    </Card>
  );
}

function AnnualRow({ name, role, share, row, onScore, onPaid }: {
  name: string; role: string; share: number; row?: AnnualKpiRow; onScore: (s: number) => void; onPaid: () => void;
}) {
  const [score, setScore] = useState(row?.kpi_score != null ? String(row.kpi_score * 100) : '');
  const n = Number(score.replace(',', '.')) / 100;
  const locked = row?.status === 'paid' || row?.status === 'approved';
  return (
    <TableRow>
      <TableCell className="font-medium">{name}</TableCell>
      <TableCell>{role}</TableCell>
      <TableCell className="text-right tabular-nums">{pct(share, 0)}</TableCell>
      <TableCell className="text-right tabular-nums">{row ? rp(row.allocation) : '–'}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <Input className="h-8 w-20" inputMode="decimal" disabled={!row || locked} value={score} onChange={(e) => setScore(e.target.value)} />
          {row && !locked && score !== '' && Number.isFinite(n) && n !== row.kpi_score &&
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Simpan skor" onClick={() => onScore(n)}><Save className="h-3.5 w-3.5" /></Button>}
        </div>
      </TableCell>
      <TableCell className="text-right tabular-nums font-medium">{row ? rp(row.paid_amount) : '–'}</TableCell>
      <TableCell>{row && <Badge variant={row.status === 'paid' ? 'default' : 'outline'}>{row.status}</Badge>}</TableCell>
      <TableCell className="text-right">{row?.status === 'calculated' &&
        <Button size="sm" variant="outline" onClick={onPaid}><Banknote className="mr-2 h-4 w-4" />Dibayar</Button>}</TableCell>
    </TableRow>
  );
}
