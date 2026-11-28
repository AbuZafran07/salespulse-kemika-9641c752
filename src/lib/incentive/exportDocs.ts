// Pembuat dokumen ekspor modul insentif (PDF via jsPDF + autotable, Excel via xlsx).
// Fungsi-fungsi di sini hanya menyusun dokumen dari data yang sudah diambil lewat RPC;
// data Versi Lengkap / Warehouse hanya diberikan oleh pemanggil untuk super_admin.
import jsPDF from 'jspdf';
import autoTable, { type CellHookData } from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { AdminSummaryRow, ParticipantRow, PersonResultRow, WarehouseKpiRow } from './api';
import { WAREHOUSE_KPI_WEIGHTS, floorMul, warehouseRelease } from './calc';
import { STATUS_LABEL, periodLabel } from './format';
import type { SalesView } from './types';

export const COMPANY_NAME = 'PT. KEMIKA KARYA PRATAMA';
const BRAND: [number, number, number] = [20, 128, 120]; // teal, selaras dengan sidebar
const MARGIN = 14;

// ───────────── format (PDF memakai tanda minus ASCII) ─────────────
const idr = (v: number | null | undefined) =>
  v == null ? '-' : `${v < 0 ? '-' : ''}Rp ${Math.abs(Math.round(v)).toLocaleString('id-ID')}`;
const pctTxt = (v: number | null | undefined, d = 1) =>
  v == null ? '-' : `${(v * 100).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const rateTxt = (v: number) => `${(v * 100).toLocaleString('id-ID', { maximumFractionDigits: 3 })}%`;
const wib = (iso: string | null | undefined, withTime = true) => iso
  ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }) + (withTime ? ' WIB' : '')
  : '-';
const nowWib = () => wib(new Date().toISOString());

export const documentNumber = (v: Pick<SalesView, 'scheme' | 'period'>) => {
  const [y, m] = v.period.split('-');
  return `INS/${v.scheme.segment}/${y}/${m}`;
};

export const isOfficial = (status: SalesView['status']) => status !== 'open';

// ───────────── kerangka halaman ─────────────
export interface Logo { dataUrl: string; format: 'PNG' | 'JPEG'; ratio: number }

export async function loadLogo(url: string | null | undefined): Promise<Logo | null> {
  if (!url) return null;
  try {
    const blob = await (await fetch(url)).blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = dataUrl;
    });
    return { dataUrl, format: blob.type.includes('png') ? 'PNG' : 'JPEG', ratio: img.width / img.height || 1 };
  } catch {
    return null;
  }
}

function header(doc: jsPDF, logo: Logo | null, title: string, lines: [string, string][]) {
  const w = doc.internal.pageSize.getWidth();
  let x = MARGIN;
  if (logo) {
    const h = 14;
    doc.addImage(logo.dataUrl, logo.format, MARGIN, 10, h * logo.ratio, h);
    x = MARGIN + h * logo.ratio + 4;
  } else {
    doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...BRAND).text('KEMIKA', MARGIN, 19);
    x = MARGIN + doc.getTextWidth('KEMIKA') + 4;
  }
  doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(40).text(COMPANY_NAME, x, 15);
  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(110).text('Sales Pulse - Modul Insentif Penjualan', x, 20);
  doc.setDrawColor(...BRAND).setLineWidth(0.6).line(MARGIN, 27, w - MARGIN, 27);

  doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(20).text(title, w / 2, 36, { align: 'center' });
  autoTable(doc, {
    startY: 41,
    body: lines.map(([k, v]) => [k, v]),
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 0.8 },
    columnStyles: { 0: { cellWidth: 38, textColor: 90 }, 1: { fontStyle: 'bold' } },
    margin: { left: MARGIN, right: MARGIN },
  });
}

/** Tulis judul bagian (pindah halaman bila terlalu dekat bawah) dan kembalikan startY tabelnya. */
function sectionTitle(doc: jsPDF, text: string, gap = 7) {
  let y = lastY(doc) + gap;
  if (y > doc.internal.pageSize.getHeight() - 35) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...BRAND).text(text, MARGIN, y);
  return y + 2;
}

function lastY(doc: jsPDF) {
  return (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 40;
}

function footer(doc: jsPDF, label: string) {
  const pages = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(130);
    doc.text(`${label} - dicetak ${nowWib()}`, MARGIN, h - 8);
    doc.text(`Halaman ${i} / ${pages}`, w - MARGIN, h - 8, { align: 'right' });
  }
}

export function addEstimateWatermark(doc: jsPDF) {
  const pages = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.saveGraphicsState();
    doc.setGState(new (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState({ opacity: 0.14 }) as never);
    // jsPDF memutar teks dari titik awalnya, jadi titik awal digeser agar tengah teks = tengah halaman.
    const label = 'ESTIMASI – BUKAN DOKUMEN RESMI';
    doc.setFont('helvetica', 'bold').setFontSize(30).setTextColor(200, 30, 30);
    const half = doc.getTextWidth(label) / 2;
    const rad = Math.PI / 4;
    doc.text(label, w / 2 - half * Math.cos(rad), h / 2 + half * Math.sin(rad), { angle: 45 });
    doc.restoreGraphicsState();
  }
}

const tableBase = {
  theme: 'grid' as const,
  // Header & baris total mengikuti perataan kolom (columnStyles hanya berlaku untuk body).
  didParseCell: (data: CellHookData) => {
    if (data.section === 'body') return;
    const cs = data.table.styles.columnStyles[data.column.index];
    if (cs?.halign) data.cell.styles.halign = cs.halign;
  },
  styles: { fontSize: 8, cellPadding: 1.5 },
  headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold' as const },
  footStyles: { fillColor: [235, 245, 244] as [number, number, number], textColor: 20, fontStyle: 'bold' as const },
  margin: { left: MARGIN, right: MARGIN },
};

// ───────────── Formulir Pengajuan Insentif ─────────────
export interface FullVersionData {
  summary: AdminSummaryRow;
  warehouse?: {
    kpi: WarehouseKpiRow | null;
    participants: ParticipantRow[];
    results: PersonResultRow[];
  };
}

export function buildSubmissionForm(v: SalesView, logo: Logo | null, full?: FullVersionData): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  header(doc, logo, full ? 'FORMULIR PENGAJUAN INSENTIF - VERSI LENGKAP' : 'FORMULIR PENGAJUAN INSENTIF', [
    ['Nomor dokumen', documentNumber(v)],
    ['Skema', `${v.scheme.code} (${v.scheme.segment})`],
    ['Periode', periodLabel(v.period)],
    ['Status periode', STATUS_LABEL[v.status] + (v.status === 'gugur' && v.gugur_reason ? ` - ${v.gugur_reason}` : '')],
  ]);

  autoTable(doc, {
    ...tableBase,
    startY: sectionTitle(doc, 'Ringkasan Pencapaian'),
    head: [['Target bulan (incl PPN)', 'Realisasi (incl PPN)', 'Pencapaian', 'Tarif bersih tim Sales', v.is_snapshot ? 'Insentif tim Sales' : 'Estimasi insentif tim']],
    body: [[idr(v.target_incl_ppn), idr(v.realisasi_incl_ppn), pctTxt(v.achievement), rateTxt(v.net_sales_rate), idr(v.sales_team_amount)]],
    styles: { ...tableBase.styles, halign: 'center' },
  });

  const gross = v.people.reduce((a, p) => a + p.gross_amount, 0);
  const final = v.people.reduce((a, p) => a + p.amount, 0);
  autoTable(doc, {
    ...tableBase,
    startY: sectionTitle(doc, v.view_level === 'team' ? 'Insentif per Orang' : 'Insentif Saya'),
    head: [['No', 'Peran', 'Nama', 'Bruto', 'Prorata', 'Eligible', 'Final']],
    body: v.people.map((p, i) => [
      i + 1, p.role_label, p.person_name, idr(p.gross_amount), pctTxt(p.prorata_factor, 0),
      p.eligible ? 'Ya' : `Tidak${p.ineligible_reason ? ` (${p.ineligible_reason})` : ''}`, idr(p.amount),
    ]),
    foot: [['', '', 'Total', idr(gross), '', '', idr(final)]],
    columnStyles: { 0: { cellWidth: 9, halign: 'center' }, 3: { halign: 'right' }, 4: { halign: 'center' }, 6: { halign: 'right' } },
  });

  if (full) appendFullVersion(doc, full);
  signatureBoxes(doc, v);
  footer(doc, documentNumber(v));
  if (!isOfficial(v.status)) addEstimateWatermark(doc);
  return doc;
}

function appendFullVersion(doc: jsPDF, full: FullVersionData) {
  const s = full.summary;
  autoTable(doc, {
    ...tableBase,
    startY: sectionTitle(doc, 'Lampiran Versi Lengkap (Rahasia - Super Admin)'),
    head: [['Komponen', 'Nilai']],
    body: [
      ['DPP', idr(s.dpp)],
      ['Tarif tier', rateTxt(s.rate)],
      ['Dana (DPP x tarif)', idr(s.fund)],
      ['Bagian bulanan (setelah atap)', idr(s.monthly_part)],
      ['KPI ditahan', idr(s.kpi_held)],
      ['Potong atap', idr(s.cap_cut)],
      ['Atap terpakai sebelum bulan ini', idr(s.cap_used_before)],
      ['Bagian tim Sales', idr(s.sales_team_amount)],
      ['Bagian tim Warehouse', idr(s.warehouse_team_amount)],
    ],
    columnStyles: { 1: { halign: 'right' } },
  });
  if (!full.warehouse) return;
  const w = full.warehouse;
  const score = w.kpi?.score ?? null;
  const release = score == null ? null : warehouseRelease(s.warehouse_team_amount, score);
  autoTable(doc, {
    ...tableBase,
    startY: sectionTitle(doc, `Tim Warehouse - skor KPI ${pctTxt(score)}${release ? `, cair ${pctTxt(release.payoutPct, 0)}` : ''}`),
    head: [['Peran', 'Nama', 'Porsi', 'Bruto', 'Eligible', 'Final']],
    body: warehouseRows(w.participants, w.results, release?.released ?? null).map((r) => [
      r.role, r.name, pctTxt(r.share, 0), idr(r.gross), r.eligible, idr(r.final),
    ]),
    foot: [['', 'Ditahan', '', '', '', idr(w.kpi ? (s.wh_held_amount ?? release?.held ?? null) : null)]],
    columnStyles: { 2: { halign: 'center' }, 3: { halign: 'right' }, 5: { halign: 'right' } },
  });
}

function warehouseRows(participants: ParticipantRow[], results: PersonResultRow[], released: number | null) {
  return participants.filter((p) => p.team === 'warehouse').map((p) => {
    const r = results.find((x) => x.participant_id === p.id);
    const est = released == null ? null : floorMul(released, p.share_in_team);
    return {
      role: p.role_label, name: p.person_name, share: p.share_in_team,
      gross: r ? r.gross_amount : est, final: r ? r.final_amount : est,
      eligible: r ? (r.eligible ? 'Ya' : `Tidak${r.ineligible_reason ? ` (${r.ineligible_reason})` : ''}`) : 'Estimasi',
      isFinal: !!r,
    };
  });
}

function signatureBoxes(doc: jsPDF, v: SalesView) {
  const boxes: [string, keyof SalesView['approvals']][] = [
    ['Diajukan (SPV)', 'submitted'], ['Diverifikasi (FAT)', 'verified'], ['Diperiksa (HR)', 'hr_checked'], ['Disetujui (Direktur)', 'approved'],
  ];
  const h = doc.internal.pageSize.getHeight();
  const w = doc.internal.pageSize.getWidth();
  const boxH = 34;
  let y = lastY(doc) + 10;
  if (y + boxH > h - 14) { doc.addPage(); y = 20; }
  const boxW = (w - MARGIN * 2 - 3 * 4) / 4;
  boxes.forEach(([label, key], i) => {
    const x = MARGIN + i * (boxW + 4);
    const a = v.approvals?.[key];
    doc.setDrawColor(150).setLineWidth(0.3).rect(x, y, boxW, boxH);
    doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(40).text(label, x + boxW / 2, y + 5, { align: 'center' });
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(20);
    doc.text(a?.name ?? '(.............................)', x + boxW / 2, y + boxH - 9, { align: 'center', maxWidth: boxW - 4 });
    doc.setFontSize(7).setTextColor(100).text(a?.at ? wib(a.at) : 'Tanggal: ...............', x + boxW / 2, y + boxH - 4, { align: 'center' });
  });
}

// ───────────── Laporan SO per periode ─────────────
export interface SoReportSections {
  counted: SalesView['so_list'];
  adjustments: SalesView['adjustments'];
  ineligible: { so_number: string | null; customer: string | null; sales_name: string | null; kind: string; at: string; dpp: number; ppn: number; realisasi_incl_ppn: number; reason: string | null }[];
  subtotal: { counted: number; adjustments: number; ineligible: number };
  totalCounted: number;
  matchesCard: boolean;
}

const ADJ_LABEL: Record<string, string> = { approved: 'Disetujui', adjustment: 'Koreksi', cancel: 'Batal', manual: 'Manual' };
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export function soReportSections(v: SalesView): SoReportSections {
  const counted = v.so_list.filter((s) => s.has_customer_po);
  const adjustments = v.adjustments.filter((a) => a.has_customer_po);
  const ineligible = [
    ...v.so_list.filter((s) => !s.has_customer_po).map((s) => ({
      so_number: s.so_number, customer: s.customer, sales_name: s.sales_name, kind: 'Disetujui', at: s.approved_at,
      dpp: s.dpp, ppn: s.ppn, realisasi_incl_ppn: s.realisasi_incl_ppn, reason: 'Tanpa PO/SP/kontrak customer',
    })),
    ...v.adjustments.filter((a) => !a.has_customer_po).map((a) => ({
      so_number: a.so_number, customer: a.customer, sales_name: a.sales_name, kind: ADJ_LABEL[a.event_type], at: a.event_at,
      dpp: a.dpp, ppn: a.ppn, realisasi_incl_ppn: a.realisasi_incl_ppn, reason: a.reason,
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

export function buildSoReportPdf(v: SalesView, logo: Logo | null): jsPDF {
  const r = soReportSections(v);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  header(doc, logo, 'LAPORAN SO INSENTIF', [
    ['Skema', `${v.scheme.code} (${v.scheme.segment})`],
    ['Periode', periodLabel(v.period)],
    ['Status periode', STATUS_LABEL[v.status]],
    ['Realisasi (kartu)', idr(v.realisasi_incl_ppn)],
  ]);
  const cols = { 4: { halign: 'right' as const }, 5: { halign: 'right' as const }, 6: { halign: 'right' as const } };

  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, '1. SO Dihitung'),
    head: [['No SO', 'Customer', 'Sales', 'Tgl approve (WIB)', 'DPP', 'PPN', 'Realisasi']],
    body: r.counted.map((s) => [s.so_number ?? '-', s.customer ?? '-', s.sales_name ?? '-', wib(s.approved_at), idr(s.dpp), idr(s.ppn), idr(s.realisasi_incl_ppn)]),
    foot: [['Subtotal', '', '', '', idr(sum(r.counted, (s) => s.dpp)), idr(sum(r.counted, (s) => s.ppn)), idr(r.subtotal.counted)]],
    columnStyles: cols,
  });

  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, '2. Penyesuaian / Batal'),
    head: [['No SO', 'Jenis', 'Tanggal', 'Alasan', 'DPP', 'PPN', 'Realisasi']],
    body: r.adjustments.map((a) => [a.so_number ?? '-', ADJ_LABEL[a.event_type], wib(a.event_at), a.reason ?? '-', idr(a.dpp), idr(a.ppn), idr(a.realisasi_incl_ppn)]),
    foot: [['Subtotal', '', '', '', idr(sum(r.adjustments, (a) => a.dpp)), idr(sum(r.adjustments, (a) => a.ppn)), idr(r.subtotal.adjustments)]],
    columnStyles: cols,
  });

  autoTable(doc, {
    ...tableBase, startY: lastY(doc) + 3,
    body: [[`TOTAL DIHITUNG (1 + 2)${r.matchesCard ? ' - cocok dengan kartu Realisasi' : ' - TIDAK COCOK dengan kartu Realisasi'}`, idr(r.totalCounted)]],
    styles: { ...tableBase.styles, fontStyle: 'bold', fillColor: r.matchesCard ? [235, 245, 244] : [253, 230, 230] },
    columnStyles: { 1: { halign: 'right', cellWidth: 40 } },
  });

  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, '3. SO Tidak Memenuhi Syarat (tanpa PO/SP)'),
    head: [['No SO', 'Customer', 'Jenis', 'Tanggal', 'DPP', 'PPN', 'Realisasi']],
    body: r.ineligible.map((a) => [a.so_number ?? '-', a.customer ?? '-', a.kind, wib(a.at), idr(a.dpp), idr(a.ppn), idr(a.realisasi_incl_ppn)]),
    foot: [['Subtotal (tidak dihitung)', '', '', '', idr(sum(r.ineligible, (a) => a.dpp)), idr(sum(r.ineligible, (a) => a.ppn)), idr(r.subtotal.ineligible)]],
    columnStyles: cols,
  });

  footer(doc, `Laporan SO ${v.scheme.code} ${v.period}`);
  if (!isOfficial(v.status)) addEstimateWatermark(doc);
  return doc;
}

export function buildSoReportWorkbook(v: SalesView): XLSX.WorkBook {
  const r = soReportSections(v);
  const t = (iso: string) => wib(iso);
  const aoa: (string | number | null)[][] = [
    ['LAPORAN SO INSENTIF'], ['Skema', v.scheme.code], ['Periode', periodLabel(v.period)], ['Status', STATUS_LABEL[v.status]],
    ['Realisasi (kartu)', v.realisasi_incl_ppn], [],
    ['1. SO DIHITUNG'], ['No SO', 'Customer', 'Sales', 'Tgl approve (WIB)', 'DPP', 'PPN', 'Realisasi'],
    ...r.counted.map((s) => [s.so_number, s.customer, s.sales_name, t(s.approved_at), s.dpp, s.ppn, s.realisasi_incl_ppn]),
    ['Subtotal', '', '', '', sum(r.counted, (s) => s.dpp), sum(r.counted, (s) => s.ppn), r.subtotal.counted], [],
    ['2. PENYESUAIAN / BATAL'], ['No SO', 'Jenis', 'Customer', 'Sales', 'Tanggal (WIB)', 'Alasan', 'DPP', 'PPN', 'Realisasi'],
    ...r.adjustments.map((a) => [a.so_number, ADJ_LABEL[a.event_type], a.customer, a.sales_name, t(a.event_at), a.reason, a.dpp, a.ppn, a.realisasi_incl_ppn]),
    ['Subtotal', '', '', '', '', '', sum(r.adjustments, (a) => a.dpp), sum(r.adjustments, (a) => a.ppn), r.subtotal.adjustments], [],
    ['TOTAL DIHITUNG (1 + 2)', r.totalCounted, r.matchesCard ? 'Cocok dengan kartu Realisasi' : 'TIDAK COCOK dengan kartu Realisasi'], [],
    ['3. SO TIDAK MEMENUHI SYARAT (TANPA PO/SP)'], ['No SO', 'Customer', 'Sales', 'Jenis', 'Tanggal (WIB)', 'Keterangan', 'DPP', 'PPN', 'Realisasi'],
    ...r.ineligible.map((a) => [a.so_number, a.customer, a.sales_name, a.kind, t(a.at), a.reason, a.dpp, a.ppn, a.realisasi_incl_ppn]),
    ['Subtotal (tidak dihitung)', '', '', '', '', '', sum(r.ineligible, (a) => a.dpp), sum(r.ineligible, (a) => a.ppn), r.subtotal.ineligible],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [18, 28, 20, 20, 22, 30, 16, 16, 16].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan SO');
  return wb;
}

// ───────────── Laporan KPI Warehouse (super_admin) ─────────────
export function buildWarehouseKpiPdf(args: {
  schemeCode: string; segment: string; period: string; status: SalesView['status'];
  summary: AdminSummaryRow; kpi: WarehouseKpiRow | null; participants: ParticipantRow[]; results: PersonResultRow[]; logo: Logo | null;
}): jsPDF {
  const { summary: s, kpi } = args;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  header(doc, args.logo, 'LAPORAN KPI WAREHOUSE', [
    ['Skema', `${args.schemeCode} (${args.segment})`],
    ['Periode', periodLabel(args.period)],
    ['Status periode', STATUS_LABEL[args.status]],
  ]);
  const components = kpi?.components ?? [];
  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, 'Komponen Skor'),
    head: [['Komponen', 'Bobot', 'Skor', 'Kontribusi']],
    body: WAREHOUSE_KPI_WEIGHTS.map((w, i) => {
      const c = components[i];
      return [`Komponen ${i + 1}`, pctTxt(w, 0), c == null ? '-' : pctTxt(c), c == null ? '-' : pctTxt(c * w, 2)];
    }),
    foot: [['Skor total', '100%', '', pctTxt(kpi?.score ?? null, 2)]],
    columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });
  const release = kpi?.score == null ? null : warehouseRelease(s.warehouse_team_amount, kpi.score);
  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, 'Pencairan'),
    head: [['Bagian tim Warehouse', 'Persen cair', 'Cair', 'Dana ditahan']],
    body: [[idr(s.warehouse_team_amount), release ? pctTxt(release.payoutPct, 0) : '-', release ? idr(release.released) : '-',
      idr(s.wh_held_amount ?? release?.held ?? null)]],
    styles: { ...tableBase.styles, halign: 'center' },
  });
  const rows = warehouseRows(args.participants, args.results, release?.released ?? null);
  autoTable(doc, {
    ...tableBase, startY: sectionTitle(doc, 'Pembagian per Orang'),
    head: [['Peran', 'Nama', 'Porsi', 'Bruto', 'Eligible', 'Final']],
    body: rows.map((r) => [r.role, r.name, pctTxt(r.share, 0), idr(r.gross), r.eligible, idr(r.final)]),
    foot: [['', 'Total', '', idr(sum(rows, (r) => r.gross ?? 0)), '', idr(sum(rows, (r) => r.final ?? 0))]],
    columnStyles: { 2: { halign: 'center' }, 3: { halign: 'right' }, 5: { halign: 'right' } },
  });
  footer(doc, `KPI Warehouse ${args.schemeCode} ${args.period}`);
  if (!isOfficial(args.status)) addEstimateWatermark(doc);
  return doc;
}
