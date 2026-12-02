/**
 * Mesin hitung Insentif Penjualan 2027 (B2G & B2B).
 *
 * Fungsi murni; semua pembulatan ke bawah per rupiah. Perhitungan memakai BigInt dengan
 * rasio desimal yang dikonversi eksak (maks. 6 digit desimal), sehingga tidak ada galat
 * floating point. Logika yang sama diimplementasikan di SQL (incentive_calc_month) untuk lock.
 */

const RATIO_SCALE = 1_000_000n; // rasio (rate, porsi, skor) maks. 6 desimal
const MONEY_SCALE = 100n; // nominal disimpan sampai sen (numeric(18,2))

export interface SchemeParams {
  annualTarget: number;
  monthlyPortion: number; // 0.80
  capPct: number; // 0.01
  kpiThreshold: number; // 0.85
  ppnRate: number; // 0.11
  hasWarehouseShare: boolean;
  salesTeamShare: number; // B2G 0.80, B2B 1.00
}

export interface RateTier {
  minAchievement: number;
  rate: number;
}

export interface MonthInput {
  targetInclPpn: number;
  realisasiInclPpn: number;
  dpp: number;
}

export interface MonthResult {
  realisasiInclPpn: number;
  dpp: number;
  achievement: number;
  rate: number;
  fund: number;
  /** monthly_part sebelum atap */
  monthlyPartRaw: number;
  /** monthly_part setelah atap */
  monthlyPart: number;
  kpiHeld: number;
  capCut: number;
  salesTeamAmount: number;
  warehouseTeamAmount: number;
  nextTier: { minAchievement: number; remainingRp: number } | null;
}

// ───────────── aritmetika eksak ─────────────

/**
 * Rasio desimal → numerator dengan skala RATIO_SCALE (dibulatkan ke 6 desimal).
 * Semua parameter skema di DB berpresisi ≤ 6 desimal, jadi konversinya eksak.
 */
export function ratio(value: number): bigint {
  return BigInt(Math.round(value * 1_000_000));
}

function money(value: number): bigint {
  return BigInt(Math.round(value * 100));
}

/** floor(a / b) untuk BigInt, benar juga untuk bilangan negatif. */
function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q;
}

/** floor(amount × r) dalam rupiah. */
export function floorMul(amount: number, r: number): number {
  return Number(floorDiv(money(amount) * ratio(r), MONEY_SCALE * RATIO_SCALE));
}

/** ceil(amount × r) dalam rupiah. */
function ceilMul(amount: number, r: number): number {
  return -Number(floorDiv(-money(amount) * ratio(r), MONEY_SCALE * RATIO_SCALE));
}

/** a ≥ min × b, dibandingkan eksak. */
function gteRatio(a: number, min: number, b: number): boolean {
  return money(a) * RATIO_SCALE >= ratio(min) * money(b);
}

// ───────────── dasar nilai SO ─────────────

/**
 * Dasar nilai SO (Pasal 8): total SO dari WMS sudah termasuk PPN dan ongkir; ongkir tidak dikurangi.
 * realisasi = total, dpp = floor(total ÷ (1 + ppnRate)), ppn = total − dpp. Identik dengan SQL incentive_split_total.
 */
export function splitTotal(totalInclPpn: number, ppnRate: number) {
  const total = money(totalInclPpn);
  const dpp = Number(floorDiv(total * RATIO_SCALE, (RATIO_SCALE + ratio(ppnRate)) * MONEY_SCALE));
  return { realisasiInclPpn: totalInclPpn, dpp, ppn: totalInclPpn - dpp };
}

/**
 * Dasar nilai dengan PPN aktual (Prompt H2): bila taxAmount valid (0 ≤ PPN ≤ total, dibulatkan ke rupiah)
 * ppn = taxAmount dan dpp = total − ppn; jika tidak, kembali ke splitTotal (÷ 1,11).
 * Identik dengan SQL incentive_split_total_actual.
 */
export function splitTotalActual(totalInclPpn: number, taxAmount: number | null | undefined, ppnRate: number) {
  const tax = taxAmount == null || !Number.isFinite(taxAmount) ? null : Math.round(taxAmount);
  if (tax !== null && tax >= 0 && tax <= totalInclPpn) {
    return { realisasiInclPpn: totalInclPpn, dpp: totalInclPpn - tax, ppn: tax, usedActual: true };
  }
  return { ...splitTotal(totalInclPpn, ppnRate), usedActual: false };
}

// ───────────── per bulan ─────────────

export function pickTier(tiers: RateTier[], realisasi: number, target: number): RateTier | null {
  if (target <= 0) return [...tiers].sort((a, b) => a.minAchievement - b.minAchievement)[0] ?? null;
  let best: RateTier | null = null;
  for (const t of tiers) {
    if (gteRatio(realisasi, t.minAchievement, target) && (!best || t.minAchievement > best.minAchievement)) best = t;
  }
  return best;
}

export function capTotal(scheme: SchemeParams): number {
  return floorMul(scheme.annualTarget, scheme.capPct);
}

export function capMonthly(scheme: SchemeParams): number {
  return floorMul(capTotal(scheme), scheme.monthlyPortion);
}

/** Tarif bersih tim Sales = rate × monthly_portion × sales_team_share (untuk tampilan). */
export function netSalesRate(scheme: SchemeParams, rate: number): number {
  return Number(ratio(rate) * ratio(scheme.monthlyPortion) * ratio(scheme.salesTeamShare)) / 1e18;
}

/**
 * Hitung satu bulan.
 * @param cumulativeMonthlyBefore Σ monthly_part (setelah atap) bulan-bulan sebelumnya dalam skema.
 */
export function calcMonth(
  scheme: SchemeParams,
  tiers: RateTier[],
  input: MonthInput,
  cumulativeMonthlyBefore = 0,
): MonthResult {
  const { targetInclPpn: target, realisasiInclPpn: realisasi, dpp } = input;
  const achievement = target > 0 ? realisasi / target : 0;
  const tier = target > 0 ? pickTier(tiers, realisasi, target) : null;
  const rate = tier?.rate ?? 0;

  const fund = dpp > 0 ? floorMul(dpp, rate) : 0;
  const monthlyPartRaw = floorMul(fund, scheme.monthlyPortion);
  const kpiHeld = fund - monthlyPartRaw;

  const remainingCap = Math.max(0, capMonthly(scheme) - cumulativeMonthlyBefore);
  const monthlyPart = Math.min(monthlyPartRaw, remainingCap);
  const capCut = monthlyPartRaw - monthlyPart;

  // Dihitung terpisah (bukan pengurangan) agar tidak lebih 1 rupiah; sisa pembulatan ke perusahaan.
  const salesTeamAmount = floorMul(monthlyPart, scheme.salesTeamShare);
  const warehouseTeamAmount = scheme.hasWarehouseShare ? floorMul(monthlyPart, 1 - scheme.salesTeamShare) : 0;

  const next = [...tiers]
    .sort((a, b) => a.minAchievement - b.minAchievement)
    .find((t) => t.minAchievement > (tier?.minAchievement ?? -1));
  const nextTier = next && target > 0
    ? { minAchievement: next.minAchievement, remainingRp: Math.max(0, ceilMul(target, next.minAchievement) - Math.ceil(realisasi)) }
    : null;

  return {
    realisasiInclPpn: realisasi, dpp, achievement, rate, fund, monthlyPartRaw, monthlyPart,
    kpiHeld, capCut, salesTeamAmount, warehouseTeamAmount, nextTier,
  };
}

/** Hitung beberapa bulan berurutan dengan atap kumulatif. */
export function calcYear(scheme: SchemeParams, tiers: RateTier[], months: MonthInput[]): MonthResult[] {
  let cumulative = 0;
  return months.map((m) => {
    const r = calcMonth(scheme, tiers, m, cumulative);
    cumulative += r.monthlyPart;
    return r;
  });
}

// ───────────── per orang ─────────────

export interface PersonInput {
  shareInTeam: number;
  prorataFactor?: number;
  eligible?: boolean;
}

export interface PersonAmount {
  gross: number;
  final: number;
}

/** floor(team × share) lalu × prorata (dibulatkan ke bawah); 0 jika tidak eligible. */
export function personAmount(teamAmount: number, p: PersonInput): PersonAmount {
  const gross = floorMul(teamAmount, p.shareInTeam);
  const final = p.eligible === false ? 0 : floorMul(gross, p.prorataFactor ?? 1);
  return { gross, final };
}

// ───────────── Warehouse (B2G) ─────────────

export const WAREHOUSE_KPI_WEIGHTS = [0.30, 0.25, 0.20, 0.15, 0.10] as const;

/** Skor komponen insiden: 0 insiden = 100%, 1 = 50%, ≥2 = 0%. */
export function incidentScore(incidents: number): number {
  if (incidents <= 0) return 1;
  if (incidents === 1) return 0.5;
  return 0;
}

/** Skor KPI Warehouse dari 5 komponen (masing-masing 0–1) dengan bobot 30/25/20/15/10. */
export function warehouseKpiScore(components: readonly number[]): number {
  if (components.length !== WAREHOUSE_KPI_WEIGHTS.length) throw new Error('KPI Warehouse butuh 5 komponen');
  const sum = components.reduce(
    (acc, c, i) => acc + ratio(Math.min(1, Math.max(0, c))) * ratio(WAREHOUSE_KPI_WEIGHTS[i]),
    0n,
  );
  return Number(sum) / 1e12;
}

/** ≥ 0,90 → 100%; 0,80–<0,90 → 50%; < 0,80 → 0%. */
export function warehousePayoutPct(score: number): 0 | 0.5 | 1 {
  if (score >= 0.9) return 1;
  if (score >= 0.8) return 0.5;
  return 0;
}

export function warehouseRelease(teamAmount: number, score: number) {
  const payoutPct = warehousePayoutPct(score);
  const released = floorMul(teamAmount, payoutPct);
  return { payoutPct, released, held: teamAmount - released };
}

// ───────────── KPI akhir tahun ─────────────

export function annualKpiFund(scheme: SchemeParams, totalKpiHeld: number, totalMonthlyPaid: number): number {
  return Math.max(0, Math.min(totalKpiHeld, capTotal(scheme) - totalMonthlyPaid));
}

export function annualKpiPayout(scheme: SchemeParams, kpiFund: number, kpiShare: number, score: number) {
  const allocation = floorMul(kpiFund, kpiShare);
  const paid = score >= scheme.kpiThreshold ? floorMul(allocation, Math.min(score, 1)) : 0;
  return { allocation, paid };
}
