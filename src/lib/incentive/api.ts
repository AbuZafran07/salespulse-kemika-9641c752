// Akses data modul insentif. Tabel/RPC insentif belum ada di types.ts hasil generate Supabase,
// jadi dipakai client tanpa tipe di satu tempat ini dan hasilnya diberi tipe eksplisit.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { IncentivePeriodStatus, MyIncentiveScheme, SalesView } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any, 'public', any>;

async function unwrap<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

const rpc = <T>(fn: string, args?: Record<string, unknown>) => unwrap<T>(db.rpc(fn, args));

// ───────────── tipe baris tabel (super_admin) ─────────────
export interface SchemeRow {
  id: string; code: string; segment: 'B2G' | 'B2B' | 'B2C'; year: number;
  effective_from: string; effective_to: string; annual_target: number; monthly_portion: number;
  cap_pct: number; kpi_threshold: number; ppn_rate: number; has_warehouse_share: boolean;
  sales_team_share: number; status: 'draft' | 'active' | 'closed';
}
export interface TierRow { id: string; scheme_id: string; min_achievement: number; rate: number }
export interface TargetRow { id: string; scheme_id: string; period: string; target_incl_ppn: number }
export interface ParticipantRow {
  id: string; scheme_id: string; team: 'sales' | 'warehouse'; role_label: string; person_name: string;
  user_id: string | null; share_in_team: number; kpi_share: number; active_from: string | null; active_to: string | null;
}
export interface PeriodRow {
  id: string; scheme_id: string; period: string; status: IncentivePeriodStatus; gugur_reason: string | null;
  locked_at: string | null; submitted_at: string | null; verified_at: string | null; hr_checked_at: string | null;
  approved_at: string | null; paid_at: string | null;
  locked_by: string | null; submitted_by: string | null; verified_by: string | null; hr_checked_by: string | null;
  approved_by: string | null; paid_by: string | null;
}
export interface PersonResultRow {
  id: string; period_id: string; participant_id: string; team: 'sales' | 'warehouse'; gross_amount: number;
  prorata_factor: number; eligible: boolean; ineligible_reason: string | null; final_amount: number;
}
export interface WarehouseKpiRow {
  id: string; scheme_id: string; period: string; score: number | null; payout_pct: number | null;
  held_amount: number; components: number[]; input_by: string | null;
}
export interface AnnualKpiRow {
  id: string; scheme_id: string; participant_id: string; kpi_score: number | null; allocation: number;
  paid_amount: number; status: 'draft' | 'calculated' | 'approved' | 'paid';
}
export interface AccessRow {
  id: string; user_id: string; scheme_id: string | null; view_level: 'team' | 'self';
  can_submit: boolean; can_lock: boolean; can_verify: boolean; can_hr_check: boolean; can_approve: boolean;
  granted_by: string | null;
}
export interface AdminSummaryRow {
  period: string; status: IncentivePeriodStatus; is_snapshot: boolean; target_incl_ppn: number;
  realisasi_incl_ppn: number; dpp: number; ineligible_realisasi: number; achievement: number; rate: number;
  fund: number; monthly_part: number; kpi_held: number; cap_cut: number; sales_team_amount: number;
  warehouse_team_amount: number; cap_used_before: number; wh_score: number | null; wh_payout_pct: number | null;
  wh_held_amount: number | null;
}
export interface LedgerRow {
  id: string; scheme_id: string; event_type: 'approved' | 'adjustment' | 'cancel' | 'manual'; so_number: string | null;
  wms_so_id: string | null;
  dpp: number; ppn: number; realisasi_incl_ppn: number; has_customer_po: boolean; event_at: string; period: string;
  original_period: string | null; source: string; reason: string | null;
}

// numeric dari PostgREST bisa datang sebagai string → normalisasi.
const NUMERIC_KEYS = new Set([
  'annual_target', 'monthly_portion', 'cap_pct', 'kpi_threshold', 'ppn_rate', 'sales_team_share', 'min_achievement',
  'rate', 'target_incl_ppn', 'share_in_team', 'kpi_share', 'gross_amount', 'prorata_factor', 'final_amount', 'score',
  'payout_pct', 'held_amount', 'kpi_score', 'allocation', 'paid_amount', 'realisasi_incl_ppn', 'dpp', 'ppn',
  'ineligible_realisasi', 'achievement', 'fund', 'monthly_part', 'kpi_held', 'cap_cut', 'sales_team_amount',
  'warehouse_team_amount', 'cap_used_before', 'wh_score', 'wh_payout_pct', 'wh_held_amount',
]);
function normalize<T>(rows: unknown): T {
  if (!Array.isArray(rows)) return rows as T;
  return rows.map((r) => {
    const out: Record<string, unknown> = { ...(r as Record<string, unknown>) };
    for (const k of Object.keys(out)) {
      if (NUMERIC_KEYS.has(k) && typeof out[k] === 'string') out[k] = Number(out[k]);
      if (k === 'components' && Array.isArray(out[k])) out[k] = (out[k] as unknown[]).map(Number);
    }
    return out;
  }) as T;
}

const select = async <T>(table: string, filter?: (q: ReturnType<ReturnType<typeof db.from>['select']>) => unknown) => {
  const base = db.from(table).select('*');
  const q = (filter ? filter(base) : base) as PromiseLike<{ data: unknown; error: { message: string } | null }>;
  return normalize<T>(await unwrap<unknown>(q));
};

export const incentiveApi = {
  // semua user
  mySchemes: () => rpc<MyIncentiveScheme[]>('get_my_incentive_schemes'),
  salesView: (schemeId: string, period: string) =>
    rpc<SalesView>('get_incentive_sales_view', { _scheme_id: schemeId, _period: period }),
  hasOwnAccess: async (userId: string) => {
    const rows = await select<AccessRow[]>('incentive_access', (q) => q.eq('user_id', userId).limit(1));
    return rows.length > 0;
  },

  /** Catat ekspor ke download_history + audit log. Ditolak DB bila dokumen tidak boleh untuk user ini. */
  logExport: (args: { docType: 'submission_form' | 'so_report' | 'warehouse_kpi'; schemeId: string; period: string;
    variant: 'standard' | 'full'; fileFormat: 'pdf' | 'xlsx'; fileName: string; recordCount: number }) =>
    rpc<string>('log_incentive_export', {
      _doc_type: args.docType, _scheme_id: args.schemeId, _period: args.period, _variant: args.variant,
      _file_format: args.fileFormat, _file_name: args.fileName, _record_count: args.recordCount,
    }),
  /** Logo perusahaan dari template quotation (boleh dibaca semua user login). */
  companyLogoUrl: async () => {
    const { data } = await db.from('quotation_templates').select('logo_url').eq('id', 'default').maybeSingle();
    return (data as { logo_url: string | null } | null)?.logo_url ?? null;
  },

  // alur persetujuan (izin diperiksa di DB)
  lock: (schemeId: string, period: string) => rpc('incentive_lock_period', { _scheme_id: schemeId, _period: period }),
  submit: (schemeId: string, period: string) =>
    rpc<{ status: IncentivePeriodStatus; gugur_reason: string | null }>('incentive_submit_period', { _scheme_id: schemeId, _period: period }),
  verify: (schemeId: string, period: string) => rpc('incentive_verify_period', { _scheme_id: schemeId, _period: period }),
  hrCheck: (schemeId: string, period: string) => rpc('incentive_hr_check_period', { _scheme_id: schemeId, _period: period }),
  approve: (schemeId: string, period: string) => rpc('incentive_approve_period', { _scheme_id: schemeId, _period: period }),
  markPaid: (schemeId: string, period: string) => rpc('incentive_mark_paid', { _scheme_id: schemeId, _period: period }),
  setPersonResult: (resultId: string, eligible: boolean, prorata: number, reason: string | null) =>
    rpc('incentive_set_person_result', {
      _person_result_id: resultId, _eligible: eligible, _prorata_factor: prorata, _ineligible_reason: reason,
    }),

  // super_admin
  adminSummary: async (schemeId: string) =>
    normalize<AdminSummaryRow[]>(await rpc<unknown>('get_incentive_admin_summary', { _scheme_id: schemeId })),
  schemes: () => select<SchemeRow[]>('incentive_schemes', (q) => q.order('year', { ascending: false }).order('code')),
  tiers: (schemeId: string) => select<TierRow[]>('incentive_rate_tiers', (q) => q.eq('scheme_id', schemeId).order('min_achievement')),
  targets: (schemeId: string) => select<TargetRow[]>('incentive_monthly_targets', (q) => q.eq('scheme_id', schemeId).order('period')),
  participants: (schemeId: string) =>
    select<ParticipantRow[]>('incentive_participants', (q) => q.eq('scheme_id', schemeId).order('team').order('share_in_team', { ascending: false })),
  periods: (schemeId: string) => select<PeriodRow[]>('incentive_periods', (q) => q.eq('scheme_id', schemeId).order('period')),
  personResults: (periodIds: string[]) => periodIds.length === 0
    ? Promise.resolve([] as PersonResultRow[])
    : select<PersonResultRow[]>('incentive_person_results', (q) => q.in('period_id', periodIds)),
  warehouseKpi: (schemeId: string) => select<WarehouseKpiRow[]>('incentive_warehouse_kpi', (q) => q.eq('scheme_id', schemeId).order('period')),
  annualKpi: (schemeId: string) => select<AnnualKpiRow[]>('incentive_annual_kpi', (q) => q.eq('scheme_id', schemeId)),
  access: () => select<AccessRow[]>('incentive_access', (q) => q.order('created_at')),
  ledger: (schemeId: string, period: string) =>
    select<LedgerRow[]>('incentive_so_events', (q) => q.eq('scheme_id', schemeId).eq('period', period).order('event_at')),
  profiles: async () =>
    unwrap<{ user_id: string; full_name: string; email: string }[]>(
      db.from('profiles').select('user_id, full_name, email').order('full_name')),

  setWarehouseKpi: (schemeId: string, period: string, components: number[]) =>
    rpc('incentive_set_warehouse_kpi', { _scheme_id: schemeId, _period: period, _components: components }),
  addManualAdjustment: (args: { schemeId: string; dpp: number; reason: string; ppn?: number | null; soNumber?: string | null }) =>
    rpc<string>('add_manual_incentive_adjustment', {
      _scheme_id: args.schemeId, _dpp: args.dpp, _reason: args.reason, _ppn: args.ppn ?? null, _so_number: args.soNumber ?? null,
    }),
  backfill: () => rpc<Record<string, number>>('incentive_backfill_from_wms_log'),
  calcAnnualKpi: (schemeId: string) =>
    rpc<{ kpi_held_total: number; monthly_paid_total: number; kpi_fund: number }>('incentive_calc_annual_kpi', { _scheme_id: schemeId }),
  cloneScheme: (schemeId: string, code: string, effectiveFrom: string) =>
    rpc<string>('incentive_clone_scheme', { _scheme_id: schemeId, _code: code, _effective_from: effectiveFrom }),

  updateRow: async (table: string, id: string, patch: Record<string, unknown>) =>
    unwrap(db.from(table).update(patch).eq('id', id).select('id')),
  insertRow: async (table: string, row: Record<string, unknown>) => unwrap(db.from(table).insert(row).select('id')),
  deleteRow: async (table: string, id: string) => unwrap(db.from(table).delete().eq('id', id).select('id')),
};
