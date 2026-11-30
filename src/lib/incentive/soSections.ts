// Pembagian baris SO untuk tampilan & laporan (modul ringan, tanpa jsPDF).
import type { SalesView } from './types';

export const EVENT_LABEL: Record<string, string> = { approved: 'Disetujui', adjustment: 'Koreksi', cancel: 'Batal', manual: 'Manual' };

export interface IneligibleRow {
  so_number: string | null; wms_so_id: string | null; customer: string | null; sales_name: string | null;
  kind: string; at: string; dpp: number; ppn: number; realisasi_incl_ppn: number; reason: string | null;
}

export interface SoReportSections {
  /** SO disetujui yang memenuhi syarat dokumen */
  counted: SalesView['so_list'];
  /** koreksi/batal/manual yang memenuhi syarat dokumen */
  adjustments: SalesView['adjustments'];
  /** semua event tanpa PO/SP/kontrak customer — tidak dihitung */
  ineligible: IneligibleRow[];
  subtotal: { counted: number; adjustments: number; ineligible: number };
  totalCounted: number;
  /** total dihitung = angka kartu Realisasi */
  matchesCard: boolean;
}

const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export function soReportSections(v: SalesView): SoReportSections {
  const counted = v.so_list.filter((s) => s.has_customer_po);
  const adjustments = v.adjustments.filter((a) => a.has_customer_po);
  const ineligible: IneligibleRow[] = [
    ...v.so_list.filter((s) => !s.has_customer_po).map((s) => ({
      so_number: s.so_number, wms_so_id: s.wms_so_id ?? null, customer: s.customer, sales_name: s.sales_name,
      kind: 'Disetujui', at: s.approved_at, dpp: s.dpp, ppn: s.ppn, realisasi_incl_ppn: s.realisasi_incl_ppn,
      reason: 'Tanpa PO/SP/kontrak customer',
    })),
    ...v.adjustments.filter((a) => !a.has_customer_po).map((a) => ({
      so_number: a.so_number, wms_so_id: a.wms_so_id ?? null, customer: a.customer, sales_name: a.sales_name,
      kind: EVENT_LABEL[a.event_type], at: a.event_at, dpp: a.dpp, ppn: a.ppn, realisasi_incl_ppn: a.realisasi_incl_ppn,
      reason: a.reason,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const subtotal = {
    counted: sum(counted, (s) => s.realisasi_incl_ppn),
    adjustments: sum(adjustments, (a) => a.realisasi_incl_ppn),
    ineligible: sum(ineligible, (a) => a.realisasi_incl_ppn),
  };
  const totalCounted = subtotal.counted + subtotal.adjustments;
  return { counted, adjustments, ineligible, subtotal, totalCounted, matchesCard: Math.abs(totalCounted - v.realisasi_incl_ppn) < 0.005 };
}
