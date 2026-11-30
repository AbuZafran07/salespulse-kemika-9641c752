// Bentuk data hasil RPC get_incentive_sales_view (tampilan tim Sales; tanpa data sensitif).
export type IncentivePeriodStatus =
  | 'open' | 'locked' | 'submitted' | 'verified' | 'hr_checked' | 'approved' | 'paid' | 'gugur';

export type ApprovalStep = 'locked' | 'submitted' | 'verified' | 'hr_checked' | 'approved' | 'paid';

export interface SalesViewPerson {
  participant_id: string;
  /** terisi setelah periode dikunci; dipakai untuk input cek HR */
  result_id: string | null;
  role_label: string;
  person_name: string;
  is_me: boolean;
  /** bruto sebelum prorata/eligibility */
  gross_amount: number;
  amount: number;
  eligible: boolean;
  prorata_factor: number;
  ineligible_reason: string | null;
}

export interface SalesViewSo {
  so_number: string | null;
  wms_so_id: string | null;
  customer: string | null;
  sales_name: string | null;
  approved_at: string;
  dpp: number;
  ppn: number;
  realisasi_incl_ppn: number;
  has_customer_po: boolean;
  original_period: string | null;
}

export interface SalesViewAdjustment {
  so_number: string | null;
  wms_so_id: string | null;
  customer: string | null;
  sales_name: string | null;
  event_type: 'adjustment' | 'cancel' | 'manual';
  event_at: string;
  dpp: number;
  ppn: number;
  realisasi_incl_ppn: number;
  has_customer_po: boolean;
  reason: string | null;
}

export interface SalesView {
  scheme: { id: string; code: string; segment: string; year: number };
  period: string;
  status: IncentivePeriodStatus;
  gugur_reason: string | null;
  view_level: 'team' | 'self';
  is_snapshot: boolean;
  target_incl_ppn: number;
  realisasi_incl_ppn: number;
  ineligible_realisasi: number;
  achievement: number;
  range_marks: number[];
  next_range: { min_achievement: number; remaining_rp: number } | null;
  net_sales_rate: number;
  sales_team_amount: number;
  people: SalesViewPerson[];
  so_list: SalesViewSo[];
  adjustments: SalesViewAdjustment[];
  approvals: Record<ApprovalStep, { name: string | null; at: string | null }>;
  deadlines: { lock: string; submit_from: string; submit_until: string };
  can_submit: boolean;
  can_lock: boolean;
  can_verify: boolean;
  can_hr_check: boolean;
  can_approve: boolean;
}

export interface MyIncentiveScheme {
  scheme_id: string;
  code: string;
  segment: string;
  year: number;
  status: 'draft' | 'active' | 'closed';
  view_level: 'team' | 'self';
  can_submit: boolean;
  can_lock: boolean;
  can_verify: boolean;
  can_hr_check: boolean;
  can_approve: boolean;
  is_super_admin: boolean;
}
