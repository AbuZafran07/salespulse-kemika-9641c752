import { describe, expect, it } from 'vitest';
import {
  annualKpiFund, annualKpiPayout, calcMonth, calcYear, capMonthly, capTotal, incidentScore,
  netSalesRate, personAmount, splitTotal, splitTotalActual, warehouseKpiScore, warehouseRelease, type RateTier, type SchemeParams,
} from './calc';

const TIERS: RateTier[] = [
  { minAchievement: 0, rate: 0 }, { minAchievement: 0.5, rate: 0.002 }, { minAchievement: 0.7, rate: 0.003 }, { minAchievement: 0.8, rate: 0.006 },
  { minAchievement: 0.9, rate: 0.007 }, { minAchievement: 1.0, rate: 0.008 }, { minAchievement: 1.1, rate: 0.009 },
  { minAchievement: 1.2, rate: 0.010 },
];
const B2G: SchemeParams = {
  annualTarget: 26_500_000_000, monthlyPortion: 0.8, capPct: 0.01, kpiThreshold: 0.85, ppnRate: 0.11,
  hasWarehouseShare: true, salesTeamShare: 0.8,
};
const B2B: SchemeParams = { ...B2G, annualTarget: 4_500_000_000, hasWarehouseShare: false, salesTeamShare: 1 };
const dppOf = (realisasi: number) => Math.floor(realisasi / 1.11);

describe('incentive calc — test case wajib', () => {
  it('B2G Pasal 8', () => {
    const r = calcMonth(B2G, TIERS, { targetInclPpn: 3_000_000_000, realisasiInclPpn: 2_850_000_000, dpp: 2_567_567_567 });
    expect(r.achievement).toBeCloseTo(0.95, 10);
    expect(r.rate).toBe(0.007);
    expect(r).toMatchObject({
      fund: 17_972_972, monthlyPart: 14_378_377, kpiHeld: 3_594_595, capCut: 0,
      salesTeamAmount: 11_502_701, warehouseTeamAmount: 2_875_675,
    });
    expect(personAmount(r.salesTeamAmount, { shareInTeam: 0.4 }).final).toBe(4_601_080);
    expect(personAmount(r.salesTeamAmount, { shareInTeam: 0.25 }).final).toBe(2_875_675);
    expect(personAmount(r.salesTeamAmount, { shareInTeam: 0.1 }).final).toBe(1_150_270);
    expect(netSalesRate(B2G, r.rate)).toBeCloseTo(0.00448, 12);
  });

  it('B2G lompat range 89,7% → 90%', () => {
    const below = calcMonth(B2G, TIERS, { targetInclPpn: 3_000_000_000, realisasiInclPpn: 2_690_000_000, dpp: dppOf(2_690_000_000) });
    const at = calcMonth(B2G, TIERS, { targetInclPpn: 3_000_000_000, realisasiInclPpn: 2_700_000_000, dpp: dppOf(2_700_000_000) });
    expect(below.rate).toBe(0.006);
    expect(below.monthlyPart).toBe(11_632_432);
    expect(below.nextTier).toEqual({ minAchievement: 0.9, remainingRp: 10_000_000 });
    expect(at.rate).toBe(0.007);
    expect(at.monthlyPart).toBe(13_621_621);
  });

  it('Warehouse skor 86% → cair 50%', () => {
    const w = warehouseRelease(2_875_675, 0.86);
    expect(w).toEqual({ payoutPct: 0.5, released: 1_437_837, held: 1_437_838 });
    expect([0.35, 0.25, 0.2, 0.2].map((s) => personAmount(w.released, { shareInTeam: s }).final))
      .toEqual([503_242, 359_459, 287_567, 287_567]);
    expect(warehouseRelease(1000, 0.9).payoutPct).toBe(1);
    expect(warehouseRelease(1000, 0.7999).payoutPct).toBe(0);
  });

  it('B2B Mei', () => {
    const r = calcMonth(B2B, TIERS, { targetInclPpn: 375_000_000, realisasiInclPpn: 393_750_000, dpp: 354_729_729 });
    expect(r.rate).toBe(0.008);
    expect(r).toMatchObject({ fund: 2_837_837, monthlyPart: 2_270_269, salesTeamAmount: 2_270_269, warehouseTeamAmount: 0 });
    expect(personAmount(r.salesTeamAmount, { shareInTeam: 0.95 }).final).toBe(2_156_755);
    expect(personAmount(r.salesTeamAmount, { shareInTeam: 0.05 }).final).toBe(113_513);
  });

  it('atap bulanan kumulatif memotong lalu bulan berikutnya 0', () => {
    // cap_total B2B = 45.000.000, cap_monthly = 36.000.000.
    expect(capTotal(B2B)).toBe(45_000_000);
    expect(capMonthly(B2B)).toBe(36_000_000);
    // Realisasi 150% tiap bulan: dpp 1.000.000.000 → fund 10.000.000 → monthly 8.000.000.
    const big = { targetInclPpn: 375_000_000, realisasiInclPpn: 562_500_000, dpp: 1_000_000_000 };
    const months = calcYear(B2B, TIERS, [big, big, big, big, big, big]);
    expect(months.map((m) => m.monthlyPart)).toEqual([8e6, 8e6, 8e6, 8e6, 4e6, 0]);
    expect(months.map((m) => m.capCut)).toEqual([0, 0, 0, 0, 4e6, 8e6]);
    expect(months.every((m) => m.kpiHeld === 2_000_000)).toBe(true);
  });
});

describe('incentive calc — aturan lain', () => {
  it('dpp ≤ 0 atau target 0 menghasilkan dana 0', () => {
    expect(calcMonth(B2G, TIERS, { targetInclPpn: 1000, realisasiInclPpn: -500, dpp: -450 }).fund).toBe(0);
    const zero = calcMonth(B2G, TIERS, { targetInclPpn: 0, realisasiInclPpn: 1000, dpp: 900 });
    expect(zero.achievement).toBe(0);
    expect(zero.fund).toBe(0);
  });

  it('dasar nilai dari total SO: dpp = floor(total ÷ 1,11), ongkir tidak dikurangi', () => {
    expect(splitTotal(2_850_000_000, 0.11)).toEqual({ realisasiInclPpn: 2_850_000_000, dpp: 2_567_567_567, ppn: 282_432_433 });
    // Total Rp111.000.000 yang di dalamnya ada ongkir Rp1.000.000 → tetap 111.000.000, dpp 100.000.000.
    expect(splitTotal(111_000_000, 0.11)).toEqual({ realisasiInclPpn: 111_000_000, dpp: 100_000_000, ppn: 11_000_000 });
    expect(splitTotal(1_160_000, 0.11)).toEqual({ realisasiInclPpn: 1_160_000, dpp: 1_045_045, ppn: 114_955 });
    // Pasal 8 dari total: hasil sama persis dengan test case lama.
    const { dpp } = splitTotal(2_850_000_000, 0.11);
    expect(calcMonth(B2G, TIERS, { targetInclPpn: 3_000_000_000, realisasiInclPpn: 2_850_000_000, dpp }).monthlyPart).toBe(14_378_377);
  });

  it('PPN aktual dari WMS: dpp = total − tax_amount; tanpa tax_amount kembali ke ÷ 1,11', () => {
    // SO tanpa PPN: bukan 765.765.
    expect(splitTotalActual(850_000, 0, 0.11)).toEqual({ realisasiInclPpn: 850_000, dpp: 850_000, ppn: 0, usedActual: true });
    // SO dengan ongkir (SO/20261201.02): ongkir tetap di dalam dpp.
    expect(splitTotalActual(44_118_282, 3_771_482, 0.11)).toEqual({ realisasiInclPpn: 44_118_282, dpp: 40_346_800, ppn: 3_771_482, usedActual: true });
    // Tanpa tax_amount: aturan lama, contoh Pasal 8 tetap.
    expect(splitTotalActual(2_850_000_000, null, 0.11)).toEqual({ realisasiInclPpn: 2_850_000_000, dpp: 2_567_567_567, ppn: 282_432_433, usedActual: false });
    // PPN pecahan dibulatkan ke rupiah; nilai tidak masuk akal kembali ke ÷ 1,11.
    expect(splitTotalActual(75_482_720, 7_356_519.4, 0.11)).toMatchObject({ dpp: 68_126_201, ppn: 7_356_519, usedActual: true });
    expect(splitTotalActual(1_000, 2_000, 0.11).usedActual).toBe(false);
    expect(splitTotalActual(1_000, -1, 0.11).usedActual).toBe(false);
  });

  it('di bawah 50% tidak dapat insentif; 50% – < 70% = 0,2%; sisa menuju 50%', () => {
    const at = (real: number) => calcMonth(B2G, TIERS, { targetInclPpn: 1_000_000_000, realisasiInclPpn: real, ...splitTotal(real, 0.11) });
    const below = at(499_000_000);
    expect(below.rate).toBe(0);
    expect(below.fund).toBe(0);
    expect(below.monthlyPart).toBe(0);
    expect(below.nextTier).toEqual({ minAchievement: 0.5, remainingRp: 1_000_000 });
    expect(at(500_000_000).rate).toBe(0.002);
    expect(at(699_000_000).rate).toBe(0.002);
    expect(at(700_000_000).rate).toBe(0.003);
  });

  it('batas tier tepat di 70% memakai tarif 0,3%', () => {
    expect(calcMonth(B2G, TIERS, { targetInclPpn: 1_000_000, realisasiInclPpn: 700_000, dpp: 630_630 }).rate).toBe(0.003);
    expect(calcMonth(B2G, TIERS, { targetInclPpn: 1_000_000, realisasiInclPpn: 699_999, dpp: 630_629 }).rate).toBe(0.002);
  });

  it('prorata dan tidak eligible', () => {
    expect(personAmount(11_502_701, { shareInTeam: 0.25, prorataFactor: 0.5 })).toEqual({ gross: 2_875_675, final: 1_437_837 });
    expect(personAmount(11_502_701, { shareInTeam: 0.25, eligible: false })).toEqual({ gross: 2_875_675, final: 0 });
  });

  it('skor KPI Warehouse dari 5 komponen dan insiden', () => {
    expect(incidentScore(0)).toBe(1);
    expect(incidentScore(1)).toBe(0.5);
    expect(incidentScore(3)).toBe(0);
    expect(warehouseKpiScore([1, 1, 1, 1, 0.5])).toBeCloseTo(0.95, 12);
    expect(warehouseKpiScore([0.8, 0.9, 1, 0.6, 1])).toBeCloseTo(0.855, 12);
  });

  it('dana KPI akhir tahun dibatasi sisa atap dan ambang skor', () => {
    expect(annualKpiFund(B2B, 12_000_000, 40_000_000)).toBe(5_000_000);
    expect(annualKpiFund(B2B, 3_000_000, 20_000_000)).toBe(3_000_000);
    expect(annualKpiPayout(B2B, 5_000_000, 0.9, 0.95)).toEqual({ allocation: 4_500_000, paid: 4_275_000 });
    expect(annualKpiPayout(B2B, 5_000_000, 0.9, 1.2)).toEqual({ allocation: 4_500_000, paid: 4_500_000 });
    expect(annualKpiPayout(B2B, 5_000_000, 0.9, 0.84)).toEqual({ allocation: 4_500_000, paid: 0 });
  });
});
