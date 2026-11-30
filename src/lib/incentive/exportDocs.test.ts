// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { jsPDF } from 'jspdf';
import {
  buildSoReportPdf, buildSoReportWorkbook, buildSubmissionForm, buildWarehouseKpiPdf, documentNumber, soReportSections,
} from './exportDocs';
import type { AdminSummaryRow, ParticipantRow } from './api';
import type { SalesView } from './types';

const approvals = (names: Partial<Record<string, string>>) => Object.fromEntries(
  ['locked', 'submitted', 'verified', 'hr_checked', 'approved', 'paid'].map((k) => [k,
    { name: names[k] ?? null, at: names[k] ? '2027-04-12T03:00:00Z' : null }]),
) as SalesView['approvals'];

const view = (over: Partial<SalesView> = {}): SalesView => ({
  scheme: { id: 's1', code: 'B2G-2027', segment: 'B2G', year: 2027 },
  period: '2027-03', status: 'approved', gugur_reason: null, view_level: 'team', is_snapshot: true,
  target_incl_ppn: 3_000_000_000, realisasi_incl_ppn: 2_850_000_000, ineligible_realisasi: 111_000_000,
  achievement: 0.95, range_marks: [0.7, 0.8, 0.9, 1, 1.1, 1.2], next_range: { min_achievement: 1, remaining_rp: 150_000_000 },
  net_sales_rate: 0.00448, sales_team_amount: 11_502_701,
  people: [
    { participant_id: 'a', result_id: 'r1', role_label: 'SPV', person_name: 'Ibrahim', is_me: false, gross_amount: 4_601_080, amount: 4_601_080, eligible: true, prorata_factor: 1, ineligible_reason: null },
    { participant_id: 'b', result_id: 'r2', role_label: 'Sales', person_name: 'Fahrur Rozi', is_me: false, gross_amount: 2_875_675, amount: 0, eligible: false, prorata_factor: 1, ineligible_reason: null },
  ],
  so_list: [
    { so_number: 'SO-A', wms_so_id: 'a1b2c3d4-0000-0000-0000-000000000001', customer: 'Dinas Kesehatan', sales_name: 'Ibrahim', approved_at: '2027-03-05T03:00:00Z', dpp: 2_000_000_000, ppn: 220_000_000, realisasi_incl_ppn: 2_220_000_000, has_customer_po: true, original_period: null },
    { so_number: 'SO-B', wms_so_id: null, customer: 'Dinas Kesehatan', sales_name: 'Fahrur Rozi', approved_at: '2027-03-20T03:00:00Z', dpp: 600_000_000, ppn: 66_000_000, realisasi_incl_ppn: 666_000_000, has_customer_po: true, original_period: null },
    { so_number: 'SO-X', wms_so_id: null, customer: 'Puskesmas', sales_name: 'Fahrur Rozi', approved_at: '2027-03-21T03:00:00Z', dpp: 100_000_000, ppn: 11_000_000, realisasi_incl_ppn: 111_000_000, has_customer_po: false, original_period: null },
  ],
  adjustments: [
    { so_number: 'SO-B', wms_so_id: null, customer: 'Dinas Kesehatan', sales_name: 'Fahrur Rozi', event_type: 'adjustment', event_at: '2027-03-25T03:00:00Z', dpp: -32_432_433, ppn: -3_567_567, realisasi_incl_ppn: -36_000_000, has_customer_po: true, reason: 'Revisi qty' },
  ],
  approvals: approvals({ submitted: 'Ibrahim', verified: 'Rina FAT', hr_checked: 'Hana HR', approved: 'Direktur Utama' }),
  deadlines: { lock: '', submit_from: '', submit_until: '' },
  can_submit: false, can_lock: false, can_verify: false, can_hr_check: false, can_approve: false,
  ...over,
});

// jsPDF menulis stream tanpa kompresi secara default → teks bisa dicari di output mentah.
const text = (doc: jsPDF) => doc.output();

describe('incentive export documents', () => {
  it('submission form: document number, people, signatures, no sensitive data for the standard version', () => {
    const v = view();
    expect(documentNumber(v)).toBe('INS/B2G/2027/03');
    const pdf = text(buildSubmissionForm(v, null));
    // Di dalam PDF tanda kurung ditulis ter-escape: "(" → "\\(".
    for (const s of ['INS/B2G/2027/03', 'FORMULIR PENGAJUAN INSENTIF', 'Ibrahim', 'Rp 4.601.080', 'Rp 2.875.675',
      'Diajukan \\(SPV\\)', 'Diverifikasi \\(FAT\\)', 'Diperiksa \\(HR\\)', 'Disetujui \\(Direktur\\)',
      'Direktur Utama', 'Rina FAT', 'Hana HR']) {
      expect(pdf).toContain(s);
    }
    for (const forbidden of ['Warehouse', 'WAREHOUSE', 'Dana', 'KPI ditahan', 'Potong atap', 'Porsi', 'Tarif tier', 'ESTIMASI']) {
      expect(pdf, forbidden).not.toContain(forbidden);
    }
  });

  it('submission form adds a diagonal ESTIMASI watermark while the period is not locked', () => {
    const pdf = text(buildSubmissionForm(view({ status: 'open', is_snapshot: false }), null));
    expect(pdf).toContain('ESTIMASI');
    expect(pdf).toMatch(/BUKAN DOKUMEN RESMI/);
  });

  it('full version adds fund, KPI held, cap cut and the Warehouse share', () => {
    const summary = {
      period: '2027-03', status: 'approved', is_snapshot: true, target_incl_ppn: 3e9, realisasi_incl_ppn: 2.85e9, dpp: 2_567_567_567,
      ineligible_realisasi: 0, achievement: 0.95, rate: 0.007, fund: 17_972_972, monthly_part: 14_378_377, kpi_held: 3_594_595,
      cap_cut: 0, sales_team_amount: 11_502_701, warehouse_team_amount: 2_875_675, cap_used_before: 0, wh_score: 0.855,
      wh_payout_pct: 0.5, wh_held_amount: 1_437_838,
    } as AdminSummaryRow;
    const participants = [
      { id: 'w1', scheme_id: 's1', team: 'warehouse', role_label: 'Head WH', person_name: 'Sunarso', user_id: null, share_in_team: 0.35, kpi_share: 0, active_from: null, active_to: null },
    ] as ParticipantRow[];
    const kpi = { id: 'k', scheme_id: 's1', period: '2027-03', score: 0.855, payout_pct: 0.5, held_amount: 1_437_838, components: [0.8, 0.9, 1, 0.6, 1], input_by: null };
    const pdf = text(buildSubmissionForm(view(), null, { summary, warehouse: { kpi, participants, results: [] } }));
    for (const s of ['VERSI LENGKAP', 'Rp 17.972.972', 'Rp 3.594.595', 'Potong atap', 'Tim Warehouse', 'Sunarso', 'Rp 503.242', 'Rp 1.437.838']) {
      expect(pdf).toContain(s);
    }

    const wh = text(buildWarehouseKpiPdf({ schemeCode: 'B2G-2027', segment: 'B2G', period: '2027-03', status: 'approved',
      summary, kpi, participants, results: [], logo: null }));
    for (const s of ['LAPORAN KPI WAREHOUSE', 'Komponen 5', '85,50%', 'Rp 1.437.837', 'Rp 1.437.838', 'Rp 503.242']) {
      expect(wh).toContain(s);
    }
  });

  it('SO report: three sections with subtotals; counted total equals the Realisasi card', () => {
    const v = view();
    const r = soReportSections(v);
    expect(r.counted.map((s) => s.so_number)).toEqual(['SO-A', 'SO-B']);
    expect(r.adjustments).toHaveLength(1);
    expect(r.ineligible.map((s) => s.so_number)).toEqual(['SO-X']);
    expect(r.subtotal).toEqual({ counted: 2_886_000_000, adjustments: -36_000_000, ineligible: 111_000_000 });
    expect(r.totalCounted).toBe(v.realisasi_incl_ppn);
    expect(r.matchesCard).toBe(true);
    expect(r.subtotal.ineligible).toBe(v.ineligible_realisasi);
    expect(soReportSections(view({ realisasi_incl_ppn: 1 })).matchesCard).toBe(false);

    const pdf = text(buildSoReportPdf(v, null));
    for (const s of ['1. SO Dihitung', '2. Penyesuaian / Batal', '3. SO Tidak Memenuhi Syarat', '-Rp 36.000.000', 'Revisi qty',
      'cocok dengan kartu Realisasi', 'Rp 2.850.000.000']) {
      expect(pdf).toContain(s);
    }

    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(buildSoReportWorkbook(v).Sheets['Laporan SO'], { header: 1 });
    const total = rows.find((row) => row[0] === 'TOTAL DIHITUNG (1 + 2)');
    expect(total?.[1]).toBe(2_850_000_000);
    expect(rows.find((row) => row[0] === 'Subtotal (tidak dihitung)')?.[8]).toBe(111_000_000);
  });
});
