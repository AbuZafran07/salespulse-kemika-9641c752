import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAppContext } from '@/context/AppContext';
import { incentiveApi } from '@/lib/incentive/api';
import { currentPeriodWib, periodLabel, periodsOfYear } from '@/lib/incentive/format';
import { SalesIncentiveView } from '@/components/incentive/SalesIncentiveView';
import { AdminSummary } from '@/components/incentive/admin/AdminSummary';
import { WarehousePanel } from '@/components/incentive/admin/WarehousePanel';
import { PeriodPanel } from '@/components/incentive/admin/PeriodPanel';
import { SchemeSettings } from '@/components/incentive/admin/SchemeSettings';
import { AccessPanel } from '@/components/incentive/admin/AccessPanel';
import { AnnualKpiPanel } from '@/components/incentive/admin/AnnualKpiPanel';
import { IncentiveExportMenu } from '@/components/incentive/IncentiveExportMenu';

const defaultPeriod = (year: number) => {
  const now = currentPeriodWib();
  const months = periodsOfYear(year);
  if (months.includes(now)) return now;
  return now > months[11] ? months[11] : months[0];
};

export default function Incentive() {
  const { currentUser } = useAppContext();
  const isSuperAdmin = currentUser?.systemRole === 'super_admin';

  const { data: mySchemes = [], isLoading } = useQuery({ queryKey: ['incentive', 'my-schemes'], queryFn: incentiveApi.mySchemes });
  const { data: schemeRows = [] } = useQuery({ queryKey: ['incentive', 'schemes'], queryFn: incentiveApi.schemes, enabled: isSuperAdmin });

  const [schemeId, setSchemeId] = useState<string>('');
  const [period, setPeriod] = useState<string>('');
  const selected = mySchemes.find((s) => s.scheme_id === schemeId);
  const schemeRow = schemeRows.find((s) => s.id === schemeId);

  useEffect(() => {
    if (!schemeId && mySchemes.length) setSchemeId(mySchemes[0].scheme_id);
  }, [mySchemes, schemeId]);
  useEffect(() => {
    if (selected && (!period || !period.startsWith(String(selected.year)))) setPeriod(defaultPeriod(selected.year));
  }, [selected, period]);

  const periods = useMemo(() => (selected ? periodsOfYear(selected.year) : []), [selected]);

  if (isLoading) return <div className="flex justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!mySchemes.length) {
    return <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">Anda belum memiliki akses ke modul Insentif.</CardContent></Card>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><Award className="h-6 w-6" />Insentif Penjualan</h1>
          <p className="text-sm text-muted-foreground">Semua waktu dalam WIB.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={schemeId} onValueChange={(v) => { setSchemeId(v); setPeriod(''); }}>
            <SelectTrigger className="w-44"><SelectValue placeholder="Skema" /></SelectTrigger>
            <SelectContent>{mySchemes.map((s) => (
              <SelectItem key={s.scheme_id} value={s.scheme_id}>{s.code}{s.status !== 'active' ? ` (${s.status})` : ''}</SelectItem>
            ))}</SelectContent>
          </Select>
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-44"><SelectValue placeholder="Bulan" /></SelectTrigger>
            <SelectContent>{periods.map((p) => <SelectItem key={p} value={p}>{periodLabel(p)}</SelectItem>)}</SelectContent>
          </Select>
          <IncentiveExportMenu schemeId={schemeId} period={period} isSuperAdmin={isSuperAdmin} schemeRow={schemeRow} />
        </div>
      </div>

      {selected && period && (isSuperAdmin && schemeRow ? (
        <Tabs defaultValue="summary">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="summary">Ringkasan</TabsTrigger>
            <TabsTrigger value="sales">Tampilan Tim Sales</TabsTrigger>
            {schemeRow.has_warehouse_share && <TabsTrigger value="warehouse">Warehouse</TabsTrigger>}
            <TabsTrigger value="period">Periode</TabsTrigger>
            <TabsTrigger value="annual">KPI Akhir Tahun</TabsTrigger>
            <TabsTrigger value="scheme">Pengaturan Skema</TabsTrigger>
            <TabsTrigger value="access">Akses</TabsTrigger>
          </TabsList>
          <TabsContent value="summary"><AdminSummary scheme={schemeRow} /></TabsContent>
          <TabsContent value="sales"><SalesIncentiveView schemeId={schemeId} period={period} /></TabsContent>
          {schemeRow.has_warehouse_share && <TabsContent value="warehouse"><WarehousePanel scheme={schemeRow} period={period} /></TabsContent>}
          <TabsContent value="period"><PeriodPanel scheme={schemeRow} period={period} /></TabsContent>
          <TabsContent value="annual"><AnnualKpiPanel scheme={schemeRow} /></TabsContent>
          <TabsContent value="scheme"><SchemeSettings scheme={schemeRow} /></TabsContent>
          <TabsContent value="access"><AccessPanel schemes={schemeRows} /></TabsContent>
        </Tabs>
      ) : (
        <SalesIncentiveView schemeId={schemeId} period={period} />
      ))}
    </div>
  );
}
