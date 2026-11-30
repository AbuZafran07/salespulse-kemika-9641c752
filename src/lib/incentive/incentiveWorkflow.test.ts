// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createIncentiveDb, queryAs, setIncentiveNow } from './testDb';
import { calcMonth, type RateTier, type SchemeParams } from './calc';
import type { SalesView, SalesViewPerson } from './types';

const SUPER = '00000000-0000-0000-0000-0000000000a1';
const FAT = '00000000-0000-0000-0000-0000000000f1';
const SPV = '00000000-0000-0000-0000-0000000000c1'; // Ibrahim
const SALES = '00000000-0000-0000-0000-0000000000c2'; // Fahrur Rozi
const HR = '00000000-0000-0000-0000-0000000000e1';
const DIR = '00000000-0000-0000-0000-0000000000d1';
const OUTSIDER = '00000000-0000-0000-0000-0000000000b9';
const GOV_ACC = '10000000-0000-0000-0000-000000000001';
const GOV_DEAL = '20000000-0000-0000-0000-000000000001';
const GOV_DEAL2 = '20000000-0000-0000-0000-000000000002';

// ID skema diisi di beforeAll sebagai literal: user non-super_admin tidak bisa membaca incentive_schemes (RLS).
let B2G = '';
let B2B = '';

describe('incentive calc SQL, lock and approval workflow', () => {
  let db: PGlite;
  const as = <T,>(uid: string, sql: string) => queryAs<T>(db, uid, 'authenticated', sql);
  const status = async (scheme: string, period: string) =>
    (await db.query<{ status: string }>(`SELECT status FROM public.incentive_periods
      WHERE scheme_id = ${scheme} AND period = '${period}'`)).rows[0]?.status;

  beforeAll(async () => {
    db = await createIncentiveDb(`
      INSERT INTO public.user_roles (user_id, system_role) VALUES
        ('${SUPER}','super_admin'), ('${FAT}','staff'), ('${SPV}','staff'), ('${SALES}','staff'),
        ('${HR}','admin'), ('${DIR}','admin'), ('${OUTSIDER}','staff');
      INSERT INTO public.profiles (user_id, full_name) VALUES ('${SPV}','Ibrahim'), ('${SALES}','Fahrur Rozi');
      INSERT INTO public.accounts VALUES ('${GOV_ACC}','Dinas Kesehatan','B2G');
      INSERT INTO public.deals VALUES ('${GOV_DEAL}','${GOV_ACC}','${SPV}','B2G','REF-1'),
                                      ('${GOV_DEAL2}','${GOV_ACC}','${SALES}','B2G','REF-2');
    `);
    const { rows: ids } = await db.query<{ code: string; id: string }>(`SELECT code, id FROM public.incentive_schemes`);
    B2G = `'${ids.find((r) => r.code === 'B2G-2027')!.id}'::uuid`;
    B2B = `'${ids.find((r) => r.code === 'B2B-2027')!.id}'::uuid`;
    await db.exec(`
      -- Kasus Pasal 8: target Maret dibuat 3.000.000.000 (selagi skema masih draft).
      UPDATE public.incentive_monthly_targets SET target_incl_ppn = 3000000000
       WHERE scheme_id = ${B2G} AND period = '2027-03';
      UPDATE public.incentive_schemes SET status = 'active';
    `);
    for (const call of [
      // Total SO (incl PPN & ongkir). dpp = floor(total ÷ 1,11): 2.000.000.000 + 567.567.567 = 2.567.567.567 (Pasal 8).
      `'SO-A','${GOV_DEAL}',2220000000,true,'2027-03-05T03:00:00Z',_wms_so_id=>'40000000-0000-0000-0000-00000000000a'`,
      `'SO-B','${GOV_DEAL2}',630000000,true,'2027-03-20T03:00:00Z'`,
      `'SO-X','${GOV_DEAL2}',111000000,false,'2027-03-21T03:00:00Z'`,
    ]) await queryAs(db, null, 'service_role', `SELECT public.incentive_record_so_approved(${call})`);
    await setIncentiveNow(db, '2027-04-03T03:00:00Z');
    await as(SUPER, `INSERT INTO public.incentive_access (user_id, scheme_id, view_level, can_submit, can_lock, can_verify, can_hr_check, can_approve) VALUES
      ('${FAT}', NULL, 'team', false, true, true, false, false),
      ('${SPV}', ${B2G}, 'team', true, false, true, false, true),
      ('${SALES}', ${B2G}, 'self', false, false, false, false, false),
      ('${HR}', NULL, 'team', false, false, false, true, false),
      ('${DIR}', NULL, 'team', false, false, false, false, true)`);
  }, 30000);
  afterAll(async () => { await db.close(); });

  it('SQL calc_month matches the TypeScript engine on the mandatory cases', async () => {
    const tiers: RateTier[] = [[0, 0], [0.5, 0.002], [0.7, 0.003], [0.8, 0.006], [0.9, 0.007], [1, 0.008], [1.1, 0.009], [1.2, 0.01]]
      .map(([minAchievement, rate]) => ({ minAchievement, rate }));
    const scheme: SchemeParams = { annualTarget: 26_500_000_000, monthlyPortion: 0.8, capPct: 0.01, kpiThreshold: 0.85,
      ppnRate: 0.11, hasWarehouseShare: true, salesTeamShare: 0.8 };
    const cases: [number, number, number, number][] = [
      [3_000_000_000, 2_850_000_000, 2_567_567_567, 0],
      [3_000_000_000, 2_690_000_000, 2_423_423_423, 0],
      [3_000_000_000, 2_700_000_000, 2_432_432_432, 0],
      [3_000_000_000, 3_600_000_000, 3_243_243_243, 205_000_000], // atap: sisa 7.000.000
      [3_000_000_000, 1_497_000_000, 1_348_648_648, 0], // 49,9% → tarif 0, dana 0
      [3_000_000_000, 1_500_000_000, 1_351_351_351, 0], // tepat 50% → 0,2%
    ];
    for (const [target, real, dpp, cum] of cases) {
      const { rows } = await db.query<Record<string, string>>(`
        SELECT fund::text, monthly_part::text, kpi_held::text, cap_cut::text, sales_team_amount::text,
               warehouse_team_amount::text, rate::text
          FROM public.incentive_calc_month(${B2G}, ${target}, ${real}, ${dpp}, ${cum})`);
      const ts = calcMonth(scheme, tiers, { targetInclPpn: target, realisasiInclPpn: real, dpp }, cum);
      expect(rows[0]).toMatchObject({
        fund: String(ts.fund), monthly_part: String(ts.monthlyPart), kpi_held: String(ts.kpiHeld),
        cap_cut: String(ts.capCut), sales_team_amount: String(ts.salesTeamAmount),
        warehouse_team_amount: String(ts.warehouseTeamAmount),
      });
      expect(Number(rows[0]?.rate)).toBe(ts.rate);
    }
  });

  it('sales view hides fund, cap, raw rate, shares and anything Warehouse', async () => {
    const { rows } = await as<{ v: SalesView }>(SPV, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    const v = rows[0]!.v;
    expect(v).toMatchObject({
      status: 'open', view_level: 'team', is_snapshot: false,
      target_incl_ppn: 3000000000, realisasi_incl_ppn: 2850000000, ineligible_realisasi: 111000000,
      sales_team_amount: 11502701, next_range: { min_achievement: 1, remaining_rp: 150000000 },
    });
    expect(Number(v.net_sales_rate)).toBeCloseTo(0.00448, 10);
    expect(v.people.map((p: SalesViewPerson) => [p.person_name, p.amount])).toEqual([
      ['Ibrahim', 4601080], ['Fahrur Rozi', 2875675], ['Muhammad Iqbal', 2875675], ['Naufal Arrafi', 1150270]]);
    expect(v.so_list).toHaveLength(3);
    const json = JSON.stringify(v).toLowerCase();
    for (const forbidden of ['warehouse', 'fund', 'kpi_held', 'cap_cut', 'share_in_team', '"rate"', 'sunarso']) {
      expect(json, forbidden).not.toContain(forbidden);
    }

    const { rows: self } = await as<{ v: SalesView }>(SALES, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    expect(self[0]!.v.people.map((p: SalesViewPerson) => p.person_name)).toEqual(['Fahrur Rozi']);

    await expect(as(OUTSIDER, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03')`)).rejects.toThrow(/akses/);
    await expect(as(SALES, `SELECT public.get_incentive_sales_view(${B2B}, '2027-03')`)).rejects.toThrow(/akses/);
    const { rows: mine } = await as<{ code: string; view_level: string }>(SALES,
      `SELECT code, view_level FROM public.get_my_incentive_schemes()`);
    expect(mine).toEqual([{ code: 'B2G-2027', view_level: 'self' }]);
  });

  it('lock requires can_lock, a finished month and the Warehouse KPI score', async () => {
    await expect(as(SPV, `SELECT public.incentive_lock_period(${B2G}, '2027-03')`)).rejects.toThrow(/izin lock/);
    await expect(as(FAT, `SELECT public.incentive_lock_period(${B2G}, '2027-04')`)).rejects.toThrow(/belum berakhir/);
    await expect(as(FAT, `SELECT public.incentive_lock_period(${B2G}, '2027-03')`)).rejects.toThrow(/Skor KPI pendukung/);
    await expect(as(FAT, `SELECT public.incentive_set_warehouse_kpi(${B2G}, '2027-03', ARRAY[1,1,1,1,1])`))
      .rejects.toThrow(/super_admin/);
    // 0,8×0,30 + 0,9×0,25 + 1×0,20 + 0,6×0,15 + 1×0,10 = 0,855 → cair 50%.
    const { rows } = await as<{ score: string; payout_pct: string }>(SUPER,
      `SELECT score::text, payout_pct::text FROM public.incentive_set_warehouse_kpi(${B2G}, '2027-03', ARRAY[0.8,0.9,1,0.6,1])`);
    expect(rows[0]).toEqual({ score: '0.8550', payout_pct: '0.50' });
  });

  it('lock stores the Pasal 8 snapshot and per-person results', async () => {
    await as(FAT, `SELECT public.incentive_lock_period(${B2G}, '2027-03')`);
    expect(await status(B2G, '2027-03')).toBe('locked');
    const { rows } = await db.query<Record<string, string>>(`
      SELECT r.fund::text, r.monthly_part::text, r.kpi_held::text, r.sales_team_amount::text, r.warehouse_team_amount::text
        FROM public.incentive_period_results r JOIN public.incentive_periods p ON p.id = r.period_id
       WHERE p.scheme_id = ${B2G} AND p.period = '2027-03'`);
    expect(rows[0]).toEqual({ fund: '17972972', monthly_part: '14378377', kpi_held: '3594595',
      sales_team_amount: '11502701', warehouse_team_amount: '2875675' });
    const { rows: people } = await db.query<{ person_name: string; final_amount: string }>(`
      SELECT pt.person_name, r.final_amount::text FROM public.incentive_person_results r
        JOIN public.incentive_participants pt ON pt.id = r.participant_id ORDER BY r.team, pt.share_in_team DESC, pt.person_name`);
    expect(people.map((p) => Number(p.final_amount))).toEqual([
      4601080, 2875675, 2875675, 1150270, // sales
      503242, 359459, 287567, 287567, // warehouse (cair 50% = 1.437.837)
    ]);
    const { rows: wh } = await db.query<{ held: string }>(`SELECT held_amount::text held FROM public.incentive_warehouse_kpi`);
    expect(wh[0]?.held).toBe('1437838');

    await expect(db.exec(`UPDATE public.incentive_period_results SET fund = 0`)).rejects.toThrow(/dikunci/);
    await expect(as(SUPER, `UPDATE public.incentive_periods SET status = 'approved'`)).rejects.toThrow(/alur persetujuan/);
    await expect(as(SUPER, `SELECT public.incentive_set_warehouse_kpi(${B2G}, '2027-03', ARRAY[1,1,1,1,1])`))
      .rejects.toThrow(/dikunci/);
  });

  it('late SO for the locked month moves to the current month and does not change the snapshot', async () => {
    await queryAs(db, null, 'service_role', `
      SELECT public.incentive_record_so_approved('SO-LATE','${GOV_DEAL}',1110000,true,'2027-03-31T10:00:00Z')`);
    const { rows } = await db.query<{ period: string }>(`SELECT period FROM public.incentive_so_events WHERE so_number = 'SO-LATE'`);
    expect(rows[0]?.period).toBe('2027-04');
    const { rows: v } = await as<{ v: SalesView }>(SPV, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    expect(v[0]!.v).toMatchObject({ status: 'locked', is_snapshot: true, sales_team_amount: 11502701 });
  });

  it('runs submit → verify → HR → approve → paid with maker-checker', async () => {
    await expect(as(SPV, `SELECT public.incentive_submit_period(${B2G}, '2027-03')`)).rejects.toThrow(/tanggal 10/);
    await setIncentiveNow(db, '2027-04-12T03:00:00Z');
    await as(SPV, `SELECT public.incentive_submit_period(${B2G}, '2027-03')`);

    await expect(as(SPV, `SELECT public.incentive_verify_period(${B2G}, '2027-03')`)).rejects.toThrow(/Pengaju/);
    await expect(as(HR, `SELECT public.incentive_hr_check_period(${B2G}, '2027-03')`)).rejects.toThrow(/belum diverifikasi/);
    await as(FAT, `SELECT public.incentive_verify_period(${B2G}, '2027-03')`);

    const personId = async (name: string) => `'${(await db.query<{ id: string }>(`SELECT r.id FROM public.incentive_person_results r
      JOIN public.incentive_participants pt ON pt.id = r.participant_id WHERE pt.person_name = '${name}'`)).rows[0]!.id}'::uuid`;
    const fahrur = await personId('Fahrur Rozi');
    const iqbal = await personId('Muhammad Iqbal');
    await expect(as(FAT, `SELECT public.incentive_set_person_result(${fahrur}, false, 1, 'SP2')`)).rejects.toThrow(/hr_check/);
    await expect(as(HR, `SELECT public.incentive_set_person_result(${fahrur}, false, 1, '')`)).rejects.toThrow(/Alasan/);
    await as(HR, `SELECT public.incentive_set_person_result(${fahrur}, false, 1, 'SP2 bulan Maret')`);
    await as(HR, `SELECT public.incentive_set_person_result(${iqbal}, true, 0.5, NULL)`);
    await as(HR, `SELECT public.incentive_hr_check_period(${B2G}, '2027-03')`);
    await expect(as(HR, `SELECT public.incentive_set_person_result(${iqbal}, true, 1, NULL)`)).rejects.toThrow(/final|status/);

    await expect(as(SPV, `SELECT public.incentive_approve_period(${B2G}, '2027-03')`)).rejects.toThrow(/Pengaju/);
    await expect(as(FAT, `SELECT public.incentive_approve_period(${B2G}, '2027-03')`)).rejects.toThrow(/izin approve/);
    await as(DIR, `SELECT public.incentive_approve_period(${B2G}, '2027-03')`);
    await expect(as(DIR, `SELECT public.incentive_mark_paid(${B2G}, '2027-03')`)).rejects.toThrow(/super_admin/);
    await as(SUPER, `SELECT public.incentive_mark_paid(${B2G}, '2027-03')`);
    expect(await status(B2G, '2027-03')).toBe('paid');

    const { rows } = await db.query<{ submitted_by: string; verified_by: string; approved_by: string; paid_by: string }>(`
      SELECT submitted_by::text, verified_by::text, approved_by::text, paid_by::text FROM public.incentive_periods
       WHERE scheme_id = ${B2G} AND period = '2027-03'`);
    expect(rows[0]).toEqual({ submitted_by: SPV, verified_by: FAT, approved_by: DIR, paid_by: SUPER });

    const { rows: self } = await as<{ v: SalesView }>(SALES, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    expect(self[0]!.v.people).toEqual([expect.objectContaining({
      person_name: 'Fahrur Rozi', amount: 0, eligible: false, ineligible_reason: 'SP2 bulan Maret', is_me: true })]);
    const { rows: team } = await as<{ v: SalesView }>(SPV, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    const iq = team[0]!.v.people.find((p: SalesViewPerson) => p.person_name === 'Muhammad Iqbal');
    const fr = team[0]!.v.people.find((p: SalesViewPerson) => p.person_name === 'Fahrur Rozi');
    expect(iq.amount).toBe(1437837);
    expect(fr.ineligible_reason).toBeNull(); // alasan HR hanya terlihat oleh orangnya sendiri

    const { rows: audit } = await db.query<{ n: number }>(`
      SELECT count(*)::int n FROM public.audit_logs WHERE table_name = 'incentive_periods' AND action = 'UPDATE'`);
    expect(audit[0]?.n).toBeGreaterThanOrEqual(6);
  });

  it('marks a period gugur when the recap is not submitted by the 15th, and lock after the 15th is gugur', async () => {
    await setIncentiveNow(db, '2027-05-05T03:00:00Z');
    await as(SUPER, `SELECT public.incentive_set_warehouse_kpi(${B2G}, '2027-04', ARRAY[1,1,1,1,1])`);
    await as(FAT, `SELECT public.incentive_lock_period(${B2G}, '2027-04')`);
    await setIncentiveNow(db, '2027-05-15T16:59:59Z'); // 15 Mei 23.59.59 WIB
    expect((await queryAs<{ n: number }>(db, null, 'service_role', `SELECT public.incentive_mark_gugur() n`)).rows[0]?.n).toBe(0);
    await setIncentiveNow(db, '2027-05-15T17:00:00Z'); // 16 Mei 00.00 WIB
    const { rows: sub } = await as<{ status: string; gugur_reason: string }>(SPV,
      `SELECT status, gugur_reason FROM public.incentive_submit_period(${B2G}, '2027-04')`);
    expect(sub[0]).toEqual({ status: 'gugur', gugur_reason: 'Rekap tidak diajukan sampai tanggal 15 pukul 23.59 WIB' });
    expect(await status(B2G, '2027-04')).toBe('gugur');

    await setIncentiveNow(db, '2027-04-20T03:00:00Z');
    const { rows } = await as<{ status: string }>(FAT, `SELECT status FROM public.incentive_lock_period(${B2B}, '2027-03')`);
    expect(rows[0]?.status).toBe('gugur');
  });

  it('annual KPI fund is capped by remaining cap and paid by score threshold', async () => {
    const { rows } = await as<{ r: Record<string, number> }>(SUPER, `SELECT public.incentive_calc_annual_kpi(${B2G}) r`);
    expect(rows[0]?.r).toEqual({ kpi_held_total: 3594595, monthly_paid_total: 14378377, kpi_fund: 3594595 });
    await db.exec(`UPDATE public.incentive_annual_kpi k SET kpi_score = x.score FROM (VALUES ('Ibrahim', 0.9), ('Fahrur Rozi', 0.8)) x(name, score)
      JOIN public.incentive_participants pt ON pt.person_name = x.name WHERE k.participant_id = pt.id`);
    await as(SUPER, `SELECT public.incentive_calc_annual_kpi(${B2G})`);
    const { rows: k } = await db.query<{ person_name: string; allocation: string; paid_amount: string }>(`
      SELECT pt.person_name, k.allocation::text, k.paid_amount::text FROM public.incentive_annual_kpi k
        JOIN public.incentive_participants pt ON pt.id = k.participant_id WHERE k.scheme_id = ${B2G}
       ORDER BY pt.kpi_share DESC, pt.person_name`);
    expect(k).toEqual([
      { person_name: 'Ibrahim', allocation: '1797297', paid_amount: '1617567' },
      { person_name: 'Fahrur Rozi', allocation: '718919', paid_amount: '0' },
      { person_name: 'Muhammad Iqbal', allocation: '718919', paid_amount: '0' },
      { person_name: 'Naufal Arrafi', allocation: '359459', paid_amount: '0' },
    ]);
    await expect(as(FAT, `SELECT public.incentive_calc_annual_kpi(${B2G})`)).rejects.toThrow(/super_admin/);
  });

  it('admin summary is super_admin-only and returns every month with Warehouse columns', async () => {
    const { rows } = await as<{ period: string; status: string; fund: string; wh_held_amount: string | null }>(SUPER,
      `SELECT period, status, fund::text, wh_held_amount::text FROM public.get_incentive_admin_summary(${B2G})`);
    expect(rows).toHaveLength(12);
    expect(rows[2]).toEqual({ period: '2027-03', status: 'paid', fund: '17972972', wh_held_amount: '1437838' });
    await expect(as(FAT, `SELECT * FROM public.get_incentive_admin_summary(${B2G})`)).rejects.toThrow(/super_admin/);
  });

  it('blocks config changes on active schemes but allows linking participants; clones a new draft version', async () => {
    await expect(as(SUPER, `UPDATE public.incentive_schemes SET annual_target = 1 WHERE id = ${B2G}`)).rejects.toThrow(/versi baru/);
    await expect(as(SUPER, `UPDATE public.incentive_rate_tiers SET rate = 0.5 WHERE scheme_id = ${B2G}`)).rejects.toThrow(/versi baru/);
    await expect(as(SUPER, `UPDATE public.incentive_participants SET share_in_team = 0.5 WHERE scheme_id = ${B2G} AND person_name = 'Deni'`))
      .rejects.toThrow(/versi baru/);
    await as(SUPER, `UPDATE public.incentive_participants SET person_name = 'Rina', user_id = '${OUTSIDER}'
      WHERE scheme_id = ${B2G} AND person_name = 'Admin WH (menyusul)'`);
    await as(SUPER, `UPDATE public.incentive_schemes SET status = 'closed' WHERE id = ${B2B}`);

    await expect(as(SUPER, `SELECT public.incentive_clone_scheme(${B2G}, 'B2G-2027-v2', '2026-12-01')`)).rejects.toThrow(/rentang/);
    const { rows } = await as<{ id: string }>(SUPER, `SELECT public.incentive_clone_scheme(${B2G}, 'B2G-2027-v2', '2027-07-01') id`);
    const { rows: v2 } = await db.query<{ status: string; targets: number; tiers: number; people: number }>(`
      SELECT s.status, (SELECT count(*)::int FROM public.incentive_monthly_targets WHERE scheme_id = s.id) targets,
             (SELECT count(*)::int FROM public.incentive_rate_tiers WHERE scheme_id = s.id) tiers,
             (SELECT count(*)::int FROM public.incentive_participants WHERE scheme_id = s.id) people
        FROM public.incentive_schemes s WHERE s.id = '${rows[0]!.id}'`);
    expect(v2[0]).toEqual({ status: 'draft', targets: 6, tiers: 8, people: 8 });
    await as(SUPER, `UPDATE public.incentive_rate_tiers SET rate = 0.004 WHERE scheme_id = '${rows[0]!.id}' AND min_achievement = 0.7`);
  });

  it('sales view carries export fields (gross, PPN, sales name, approvals) and still nothing sensitive', async () => {
    const { rows } = await as<{ v: SalesView }>(SPV, `SELECT public.get_incentive_sales_view(${B2G}, '2027-03') v`);
    const v = rows[0]!.v;
    const fahrur = v.people.find((p) => p.person_name === 'Fahrur Rozi')!;
    expect(fahrur).toMatchObject({ gross_amount: 2875675, amount: 0, eligible: false });
    expect(v.so_list.find((s) => s.so_number === 'SO-A')).toMatchObject({
      dpp: 2000000000, ppn: 220000000, sales_name: 'Ibrahim', wms_so_id: '40000000-0000-0000-0000-00000000000a' });
    expect(v.so_list.find((s) => s.so_number === 'SO-B')).toMatchObject({ dpp: 567567567, ppn: 62432433, wms_so_id: null });
    expect(v.approvals.submitted).toMatchObject({ name: 'Ibrahim' });
    expect(v.approvals.approved.at).toBeTruthy();
    const json = JSON.stringify(v).toLowerCase();
    for (const forbidden of ['warehouse', 'fund', 'kpi_held', 'cap_cut', 'share_in_team', '"rate"', 'sunarso']) {
      expect(json, forbidden).not.toContain(forbidden);
    }
  });

  it('logs exports to download_history and audit_logs; full and warehouse documents are super_admin-only', async () => {
    await as(SALES, `SELECT public.log_incentive_export('submission_form', ${B2G}, '2027-03', 'standard', 'pdf', 'f.pdf', 4)`);
    await expect(as(SALES, `SELECT public.log_incentive_export('submission_form', ${B2G}, '2027-03', 'full', 'pdf', 'f.pdf', 4)`))
      .rejects.toThrow(/super_admin/);
    await expect(as(FAT, `SELECT public.log_incentive_export('warehouse_kpi', ${B2G}, '2027-03', 'standard', 'pdf', 'w.pdf', 4)`))
      .rejects.toThrow(/super_admin/);
    await expect(as(OUTSIDER, `SELECT public.log_incentive_export('so_report', ${B2G}, '2027-03', 'standard', 'xlsx', 's.xlsx', 3)`))
      .rejects.toThrow(/akses/);
    await as(SUPER, `SELECT public.log_incentive_export('warehouse_kpi', ${B2G}, '2027-03', 'standard', 'pdf', 'w.pdf', 4)`);

    const { rows: dh } = await db.query<{ user_id: string; report_type: string; report_name: string; file_url: string | null }>(`
      SELECT user_id::text, report_type, report_name, file_url FROM public.download_history ORDER BY created_at`);
    expect(dh).toEqual([
      { user_id: SALES, report_type: 'incentive_submission_form', report_name: 'Formulir Pengajuan Insentif B2G-2027 2027-03', file_url: null },
      { user_id: SUPER, report_type: 'incentive_warehouse_kpi', report_name: 'Laporan KPI Warehouse B2G-2027 2027-03', file_url: null },
    ]);
    const { rows: audit } = await db.query<{ changed_by: string; doc: string; period: string }>(`
      SELECT changed_by::text, new_data->>'doc_type' doc, new_data->>'period' period FROM public.audit_logs
       WHERE table_name = 'incentive_export_log' ORDER BY changed_at`);
    expect(audit).toEqual([
      { changed_by: SALES, doc: 'submission_form', period: '2027-03' },
      { changed_by: SUPER, doc: 'warehouse_kpi', period: '2027-03' },
    ]);
    const { rows: own } = await as<{ n: number }>(SALES, `SELECT count(*)::int n FROM public.incentive_export_log`);
    expect(own[0]?.n).toBe(0);
  });
});
