import type { SchemeRow } from '@/lib/incentive/api';
import type { SchemeParams } from '@/lib/incentive/calc';

export const toSchemeParams = (s: SchemeRow): SchemeParams => ({
  annualTarget: s.annual_target,
  monthlyPortion: s.monthly_portion,
  capPct: s.cap_pct,
  kpiThreshold: s.kpi_threshold,
  ppnRate: s.ppn_rate,
  hasWarehouseShare: s.has_warehouse_share,
  salesTeamShare: s.sales_team_share,
});
