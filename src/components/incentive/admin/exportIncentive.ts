// Export Excel rekap insentif (super_admin), mengikuti pola XLSX yang dipakai halaman lain.
import * as XLSX from 'xlsx';
import { format } from 'date-fns';
import { incentiveApi, type SchemeRow } from '@/lib/incentive/api';
import { STATUS_LABEL, periodLabel } from '@/lib/incentive/format';

export async function exportIncentiveWorkbook(scheme: SchemeRow) {
  const [summary, periods, participants, annual] = await Promise.all([
    incentiveApi.adminSummary(scheme.id), incentiveApi.periods(scheme.id),
    incentiveApi.participants(scheme.id), incentiveApi.annualKpi(scheme.id),
  ]);
  const results = await incentiveApi.personResults(periods.map((p) => p.id));
  const periodById = new Map(periods.map((p) => [p.id, p]));
  const personById = new Map(participants.map((p) => [p.id, p]));

  const monthly = summary.map((r) => ({
    Bulan: periodLabel(r.period), Status: STATUS_LABEL[r.status], 'Final (snapshot)': r.is_snapshot ? 'Ya' : 'Estimasi',
    'Target (incl PPN)': r.target_incl_ppn, 'Realisasi (incl PPN)': r.realisasi_incl_ppn, DPP: r.dpp,
    'Tidak memenuhi syarat': r.ineligible_realisasi, 'Pencapaian %': Number((r.achievement * 100).toFixed(2)),
    'Tarif %': Number((r.rate * 100).toFixed(3)), Dana: r.fund, 'Bagian Bulanan': r.monthly_part,
    'KPI Ditahan': r.kpi_held, 'Potong Atap': r.cap_cut, 'Tim Sales': r.sales_team_amount,
    'Tim Warehouse': r.warehouse_team_amount, 'Skor KPI WH': r.wh_score, 'WH Ditahan': r.wh_held_amount,
  }));

  const perPersonMonthly = results
    .map((r) => ({ r, p: periodById.get(r.period_id), pt: personById.get(r.participant_id) }))
    .filter((x) => x.p && x.pt)
    .sort((a, b) => a.p!.period.localeCompare(b.p!.period) || a.pt!.team.localeCompare(b.pt!.team)
      || b.pt!.share_in_team - a.pt!.share_in_team)
    .map(({ r, p, pt }) => ({
      Bulan: periodLabel(p!.period), Status: STATUS_LABEL[p!.status], Tim: pt!.team === 'sales' ? 'Sales' : 'Warehouse',
      Peran: pt!.role_label, Nama: pt!.person_name, Bruto: r.gross_amount, Prorata: r.prorata_factor,
      Eligible: r.eligible ? 'Ya' : 'Tidak', Alasan: r.ineligible_reason ?? '', Final: r.final_amount,
    }));

  const paidStatuses = new Set(['approved', 'paid']);
  const perPersonYear = participants.map((pt) => {
    const rows = results.filter((r) => r.participant_id === pt.id);
    const sum = (filter: (s: string) => boolean) => rows
      .filter((r) => filter(periodById.get(r.period_id)?.status ?? ''))
      .reduce((a, r) => a + r.final_amount, 0);
    const kpi = annual.find((a) => a.participant_id === pt.id);
    return {
      Tim: pt.team === 'sales' ? 'Sales' : 'Warehouse', Peran: pt.role_label, Nama: pt.person_name,
      'Insentif Bulanan (disetujui/dibayar)': sum((s) => paidStatuses.has(s)),
      'Insentif Bulanan (dibayar)': sum((s) => s === 'paid'),
      'Jatah KPI Tahunan': kpi?.allocation ?? 0, 'Skor KPI': kpi?.kpi_score ?? null,
      'KPI Tahunan Dibayar': kpi?.paid_amount ?? 0,
    };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(monthly), 'Rekap Bulanan');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perPersonMonthly), 'Per Orang Bulanan');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perPersonYear), 'Per Orang Tahunan');
  XLSX.writeFile(wb, `insentif-${scheme.code}-${format(new Date(), 'yyyyMMdd-HHmm')}.xlsx`);
}
