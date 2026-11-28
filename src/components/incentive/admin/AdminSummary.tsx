import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2, Wallet, ShieldAlert, Landmark, PiggyBank } from 'lucide-react';
import { KPICard } from '@/components/KPICard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type SchemeRow } from '@/lib/incentive/api';
import { capMonthly, capTotal } from '@/lib/incentive/calc';
import { STATUS_LABEL, pct, periodLabel, ratePct, rp, statusVariant } from '@/lib/incentive/format';
import { toSchemeParams } from './schemeParams';
import { exportIncentiveWorkbook } from './exportIncentive';

export function AdminSummary({ scheme }: { scheme: SchemeRow }) {
  const { toast } = useToast();
  const [exporting, setExporting] = useState(false);
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['incentive', 'admin-summary', scheme.id],
    queryFn: () => incentiveApi.adminSummary(scheme.id),
  });
  const params = toSchemeParams(scheme);
  const total = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const monthlyUsed = total('monthly_part');

  const doExport = async () => {
    setExporting(true);
    try { await exportIncentiveWorkbook(scheme); }
    catch (e) { toast({ title: 'Export gagal', description: (e as Error).message, variant: 'destructive' }); }
    finally { setExporting(false); }
  };

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KPICard label="Atap Tahunan" value={rp(capTotal(params))} icon={Landmark} autoFitText className="bg-gradient-to-br from-slate-700 to-slate-600"
          tooltip={`${pct(scheme.cap_pct, 2)} × target tahunan ${rp(scheme.annual_target)}`} />
        <KPICard label="Atap Bagian Bulanan" value={rp(capMonthly(params))} icon={ShieldAlert} autoFitText className="bg-gradient-to-br from-slate-700 to-slate-600"
          tooltip={`Terpakai ${rp(monthlyUsed)} (${pct(capMonthly(params) ? monthlyUsed / capMonthly(params) : 0)})`} />
        <KPICard label="Total Dana" value={rp(total('fund'))} icon={Wallet} autoFitText className="bg-gradient-to-br from-emerald-600 to-emerald-500" />
        <KPICard label="KPI Ditahan" value={rp(total('kpi_held'))} icon={PiggyBank} autoFitText className="bg-gradient-to-br from-amber-500 to-amber-400" tooltip="Akumulasi dana KPI akhir tahun." />
      </div>

      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Ringkasan per Bulan — {scheme.code}</CardTitle>
          <Button size="sm" variant="outline" onClick={doExport} disabled={exporting}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Export Excel
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead>Bulan</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Target</TableHead>
              <TableHead className="text-right">Realisasi</TableHead><TableHead className="text-right">Capai</TableHead>
              <TableHead className="text-right">Tarif</TableHead><TableHead className="text-right">Dana</TableHead>
              <TableHead className="text-right">Bulanan</TableHead><TableHead className="text-right">KPI Ditahan</TableHead>
              <TableHead className="text-right">Potong Atap</TableHead><TableHead className="text-right">Tim Sales</TableHead>
              {scheme.has_warehouse_share && <>
                <TableHead className="text-right">Warehouse</TableHead><TableHead className="text-right">Skor WH</TableHead>
                <TableHead className="text-right">WH Ditahan</TableHead>
              </>}
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.period}>
                  <TableCell className="whitespace-nowrap">{periodLabel(r.period)}{!r.is_snapshot && <span className="text-muted-foreground"> (est.)</span>}</TableCell>
                  <TableCell><Badge variant={statusVariant(r.status)} className="text-[10px]">{STATUS_LABEL[r.status]}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.target_incl_ppn)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.realisasi_incl_ppn)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(r.achievement)}</TableCell>
                  <TableCell className="text-right tabular-nums">{ratePct(r.rate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.fund)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.monthly_part)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.kpi_held)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.cap_cut ? rp(r.cap_cut) : '–'}</TableCell>
                  <TableCell className="text-right tabular-nums">{rp(r.sales_team_amount)}</TableCell>
                  {scheme.has_warehouse_share && <>
                    <TableCell className="text-right tabular-nums">{rp(r.warehouse_team_amount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.wh_score == null ? '–' : pct(r.wh_score)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.wh_held_amount == null ? '–' : rp(r.wh_held_amount)}</TableCell>
                  </>}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter><TableRow className="font-semibold">
              <TableCell colSpan={2}>Total</TableCell>
              <TableCell className="text-right tabular-nums">{rp(total('target_incl_ppn'))}</TableCell>
              <TableCell className="text-right tabular-nums">{rp(total('realisasi_incl_ppn'))}</TableCell>
              <TableCell /><TableCell />
              <TableCell className="text-right tabular-nums">{rp(total('fund'))}</TableCell>
              <TableCell className="text-right tabular-nums">{rp(monthlyUsed)}</TableCell>
              <TableCell className="text-right tabular-nums">{rp(total('kpi_held'))}</TableCell>
              <TableCell className="text-right tabular-nums">{rp(total('cap_cut'))}</TableCell>
              <TableCell className="text-right tabular-nums">{rp(total('sales_team_amount'))}</TableCell>
              {scheme.has_warehouse_share && <>
                <TableCell className="text-right tabular-nums">{rp(total('warehouse_team_amount'))}</TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums">{rp(total('wh_held_amount'))}</TableCell>
              </>}
            </TableRow></TableFooter>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
