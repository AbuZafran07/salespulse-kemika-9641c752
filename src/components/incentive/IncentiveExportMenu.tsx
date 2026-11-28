// Menu "Cetak / Ekspor" halaman Insentif. Non-super_admin hanya mendapat dokumen dari
// get_incentive_sales_view; Versi Lengkap dan KPI Warehouse hanya untuk super_admin.
// Setiap ekspor dicatat dulu (download_history + audit log); bila pencatatan ditolak, file tidak dibuat.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import { FileDown, FileSpreadsheet, FileText, Loader2, Printer, ShieldCheck, Warehouse } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { incentiveApi, type SchemeRow } from '@/lib/incentive/api';
import {
  buildSoReportPdf, buildSoReportWorkbook, buildSubmissionForm, buildWarehouseKpiPdf, loadLogo, soReportSections,
  type FullVersionData,
} from '@/lib/incentive/exportDocs';

type DocKey = 'form' | 'form_full' | 'so_xlsx' | 'so_pdf' | 'wh_pdf';

export function IncentiveExportMenu({ schemeId, period, isSuperAdmin, schemeRow }: {
  schemeId: string; period: string; isSuperAdmin: boolean; schemeRow?: SchemeRow;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<DocKey | null>(null);

  const salesView = () => qc.fetchQuery({
    queryKey: ['incentive', 'sales-view', schemeId, period],
    queryFn: () => incentiveApi.salesView(schemeId, period),
  });
  const logo = async () => loadLogo(await incentiveApi.companyLogoUrl().catch(() => null));

  const fullData = async (): Promise<FullVersionData> => {
    const [summary, periods, participants, kpis] = await Promise.all([
      incentiveApi.adminSummary(schemeId), incentiveApi.periods(schemeId),
      incentiveApi.participants(schemeId), incentiveApi.warehouseKpi(schemeId),
    ]);
    const month = summary.find((s) => s.period === period);
    if (!month) throw new Error('Ringkasan periode tidak ditemukan');
    const p = periods.find((x) => x.period === period);
    const results = await incentiveApi.personResults(p ? [p.id] : []);
    return {
      summary: month,
      warehouse: schemeRow?.has_warehouse_share
        ? { kpi: kpis.find((k) => k.period === period) ?? null, participants, results }
        : undefined,
    };
  };

  const run = async (key: DocKey) => {
    setBusy(key);
    try {
      const v = await salesView();
      const base = `${v.scheme.code}_${v.period}`;
      if (key === 'form' || key === 'form_full') {
        const full = key === 'form_full' ? await fullData() : undefined;
        const fileName = `Formulir-Insentif${full ? '-Lengkap' : ''}_${base}.pdf`;
        const doc = buildSubmissionForm(v, await logo(), full);
        await incentiveApi.logExport({ docType: 'submission_form', schemeId, period, variant: full ? 'full' : 'standard',
          fileFormat: 'pdf', fileName, recordCount: v.people.length });
        doc.save(fileName);
      } else if (key === 'so_xlsx' || key === 'so_pdf') {
        const r = soReportSections(v);
        const count = r.counted.length + r.adjustments.length + r.ineligible.length;
        const fileName = `Laporan-SO-Insentif_${base}.${key === 'so_xlsx' ? 'xlsx' : 'pdf'}`;
        if (key === 'so_xlsx') {
          const wb = buildSoReportWorkbook(v);
          await incentiveApi.logExport({ docType: 'so_report', schemeId, period, variant: 'standard', fileFormat: 'xlsx', fileName, recordCount: count });
          XLSX.writeFile(wb, fileName);
        } else {
          const doc = buildSoReportPdf(v, await logo());
          await incentiveApi.logExport({ docType: 'so_report', schemeId, period, variant: 'standard', fileFormat: 'pdf', fileName, recordCount: count });
          doc.save(fileName);
        }
        if (!r.matchesCard) {
          toast({ title: 'Perhatian', description: 'Total SO dihitung tidak sama dengan kartu Realisasi.', variant: 'destructive' });
        }
      } else {
        const full = await fullData();
        if (!full.warehouse) throw new Error('Skema ini tidak memiliki bagian Warehouse');
        const fileName = `KPI-Warehouse_${base}.pdf`;
        const doc = buildWarehouseKpiPdf({
          schemeCode: v.scheme.code, segment: v.scheme.segment, period, status: v.status, summary: full.summary,
          kpi: full.warehouse.kpi, participants: full.warehouse.participants, results: full.warehouse.results, logo: await logo(),
        });
        await incentiveApi.logExport({ docType: 'warehouse_kpi', schemeId, period, variant: 'standard', fileFormat: 'pdf',
          fileName, recordCount: full.warehouse.participants.filter((p) => p.team === 'warehouse').length });
        doc.save(fileName);
      }
      toast({ title: 'Dokumen dibuat', description: 'Tercatat di Download Manager dan Audit Log.' });
    } catch (e) {
      toast({ title: 'Ekspor gagal', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const item = (key: DocKey, label: string, Icon: typeof FileText) => (
    <DropdownMenuItem disabled={!!busy} onSelect={(e) => { e.preventDefault(); void run(key); }}>
      {busy === key ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Icon className="mr-2 h-4 w-4" />}{label}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={!schemeId || !period}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}Cetak / Ekspor
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Formulir</DropdownMenuLabel>
        {item('form', 'Formulir Pengajuan (PDF)', FileText)}
        {isSuperAdmin && item('form_full', 'Formulir - Versi Lengkap (PDF)', ShieldCheck)}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Laporan SO</DropdownMenuLabel>
        {item('so_xlsx', 'Laporan SO (Excel)', FileSpreadsheet)}
        {item('so_pdf', 'Laporan SO (PDF)', FileDown)}
        {isSuperAdmin && schemeRow?.has_warehouse_share && (
          <>
            <DropdownMenuSeparator />
            {item('wh_pdf', 'Laporan KPI Warehouse (PDF)', Warehouse)}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
