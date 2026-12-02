// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createIncentiveDb, queryAs, setIncentiveNow } from './testDb';

const SUPER = '00000000-0000-0000-0000-0000000000a1';
const SUPER2 = '00000000-0000-0000-0000-0000000000a2';
const STAFF = '00000000-0000-0000-0000-0000000000b1';
const IBRAHIM = '00000000-0000-0000-0000-0000000000c1';
const GOV_ACC = '10000000-0000-0000-0000-000000000001';
const CORP_ACC = '10000000-0000-0000-0000-000000000002';
const GOV_DEAL = '20000000-0000-0000-0000-000000000001';
const CORP_DEAL = '20000000-0000-0000-0000-000000000002';
const GOV_DEAL2 = '20000000-0000-0000-0000-000000000003';

describe('incentive ledger, RLS and seed', () => {
  let db: PGlite;

  const as = <T,>(uid: string | null, role: 'authenticated' | 'service_role', sql: string) =>
    queryAs<T>(db, uid, role, sql);
  const asService = <T,>(sql: string) => as<T>(null, 'service_role', sql);

  beforeAll(async () => {
    db = await createIncentiveDb(`
      INSERT INTO public.user_roles (user_id, system_role) VALUES
        ('${SUPER}','super_admin'), ('${SUPER2}','super_admin'), ('${STAFF}','staff'), ('${IBRAHIM}','staff');
      INSERT INTO public.profiles (user_id, full_name) VALUES ('${IBRAHIM}','Ibrahim'), ('${STAFF}','Deni'), ('${SUPER}','Deni');
      INSERT INTO public.accounts VALUES ('${GOV_ACC}','Dinas Kesehatan','B2G'), ('${CORP_ACC}','PT Swasta','B2B');
      INSERT INTO public.deals VALUES
        ('${GOV_DEAL}','${GOV_ACC}','${IBRAHIM}','B2B','REF-1'),
        ('${CORP_DEAL}','${CORP_ACC}','${STAFF}','B2B','REF-2'),
        ('${GOV_DEAL2}','${GOV_ACC}','${IBRAHIM}','B2G','REF-3');
    `);
    await db.exec(`UPDATE public.incentive_schemes SET status = 'active'`);
  }, 30000);
  afterAll(async () => { await db.close(); });

  it('seeds both schemes as draft-ready data with exact tiers, targets and shares', async () => {
    const { rows: tiers } = await db.query<{ code: string; n: number }>(`
      SELECT s.code, count(*)::int n FROM public.incentive_rate_tiers t JOIN public.incentive_schemes s ON s.id = t.scheme_id GROUP BY 1 ORDER BY 1`);
    expect(tiers).toEqual([{ code: 'B2B-2027', n: 8 }, { code: 'B2G-2027', n: 8 }]);
    const { rows: table } = await db.query<{ min: string; rate: string }>(`
      SELECT t.min_achievement::text min, t.rate::text rate FROM public.incentive_rate_tiers t
        JOIN public.incentive_schemes s ON s.id = t.scheme_id WHERE s.code = 'B2G-2027' ORDER BY t.min_achievement`);
    expect(table.map((t) => [Number(t.min), Number(t.rate)])).toEqual([
      [0, 0], [0.5, 0.002], [0.7, 0.003], [0.8, 0.006], [0.9, 0.007], [1, 0.008], [1.1, 0.009], [1.2, 0.01]]);

    const { rows: targets } = await db.query<{ period: string; target: string }>(`
      SELECT period, target_incl_ppn::text target FROM public.incentive_monthly_targets t
        JOIN public.incentive_schemes s ON s.id = t.scheme_id WHERE s.code = 'B2G-2027' ORDER BY period`);
    expect(targets).toHaveLength(12);
    expect(targets.map((t) => t.target).slice(0, 4)).toEqual(['612970879', '612970879', '612970879', '1801816418']);
    const { rows: b2g } = await db.query<{ total: string }>(`
      SELECT sum(target_incl_ppn)::text total FROM public.incentive_monthly_targets t
        JOIN public.incentive_schemes s ON s.id = t.scheme_id WHERE s.code = 'B2G-2027'`);
    expect(b2g[0]?.total).toBe('26499999993'); // pembulatan ke bawah per bulan
    const { rows: b2b } = await db.query<{ total: string }>(`
      SELECT sum(target_incl_ppn)::text total FROM public.incentive_monthly_targets t
        JOIN public.incentive_schemes s ON s.id = t.scheme_id WHERE s.code = 'B2B-2027'`);
    expect(b2b[0]?.total).toBe('4500000000');

    const { rows: shares } = await db.query<{ code: string; team: string; share: string; kpi: string }>(`
      SELECT s.code, p.team, sum(share_in_team)::text share, sum(kpi_share)::text kpi
        FROM public.incentive_participants p JOIN public.incentive_schemes s ON s.id = p.scheme_id
       GROUP BY 1,2 ORDER BY 1,2`);
    expect(shares).toEqual([
      { code: 'B2B-2027', team: 'sales', share: '1.0000', kpi: '1.0000' },
      { code: 'B2G-2027', team: 'sales', share: '1.0000', kpi: '1.0000' },
      { code: 'B2G-2027', team: 'warehouse', share: '1.0000', kpi: '0.0000' },
    ]);

    // Ibrahim ditautkan (nama unik); Deni tidak (dua profil bernama sama).
    const { rows: linked } = await db.query<{ person_name: string; user_id: string | null }>(`
      SELECT person_name, user_id FROM public.incentive_participants WHERE person_name IN ('Ibrahim','Deni') ORDER BY 1`);
    expect(linked).toEqual([{ person_name: 'Deni', user_id: null }, { person_name: 'Ibrahim', user_id: IBRAHIM }]);
  });

  it('records approved SO using account segment, WIB period and computed PPN; idempotent', async () => {
    // 2027-01-31 18:30 UTC = 2027-02-01 01:30 WIB → periode Februari.
    const { rows } = await asService<{ r: { status: string; scheme_code: string; period: string } }>(`
      SELECT public.incentive_record_so_approved('SO-1','${GOV_DEAL}',111000000,true,'2027-01-31T18:30:00Z',_wms_so_id=>'30000000-0000-0000-0000-000000000001') r`);
    expect(rows[0]?.r).toMatchObject({ status: 'inserted', scheme_code: 'B2G-2027', period: '2027-02' });

    const { rows: ev } = await db.query<Record<string, string | boolean>>(`
      SELECT segment, dpp::text, ppn::text, realisasi_incl_ppn::text real, sales_id::text, has_customer_po
        FROM public.incentive_so_events WHERE so_number = 'SO-1'`);
    // deals.segment = 'B2B' tetapi accounts.segment = 'B2G' → B2G yang dipakai.
    expect(ev[0]).toEqual({ segment: 'B2G', dpp: '100000000.00', ppn: '11000000.00', real: '111000000.00', sales_id: IBRAHIM, has_customer_po: true });

    const { rows: dup } = await asService<{ r: { status: string } }>(`
      SELECT public.incentive_record_so_approved('SO-1','${GOV_DEAL}',111000000,true,'2027-02-02T00:00:00Z') r`);
    expect(dup[0]?.r.status).toBe('duplicate');
  });

  it('skips SO outside any active scheme range and marks missing approved_at', async () => {
    const { rows } = await asService<{ r: { status: string } }>(`
      SELECT public.incentive_record_so_approved('SO-2026','${GOV_DEAL}',5550,true,'2026-12-31T16:59:00Z') r`);
    expect(rows[0]?.r.status).toBe('no_scheme');

    // Skema sementara yang mencakup hari ini, agar fallback now() bisa diuji.
    await db.exec(`INSERT INTO public.incentive_schemes (code, segment, year, effective_from, effective_to, annual_target, status)
      VALUES ('B2B-NOW','B2B',0,current_date - 1,current_date + 1,1,'active')`);
    const { rows: noAt } = await asService<{ r: { status: string; scheme_code: string } }>(`
      SELECT public.incentive_record_so_approved('SO-NOW','${CORP_DEAL}',1110,false,NULL) r`);
    expect(noAt[0]?.r).toMatchObject({ status: 'inserted', scheme_code: 'B2B-NOW' });
    const { rows: ev } = await db.query<{ reason: string; source: string; has_customer_po: boolean }>(`
      SELECT reason, source, has_customer_po FROM public.incentive_so_events WHERE so_number = 'SO-NOW'`);
    expect(ev[0]).toEqual({ reason: 'approved_at tidak dikirim; PPN aktual tidak dikirim, memakai ÷1,11', source: 'webhook', has_customer_po: false });
  });

  it('records adjustments as deltas in the current month and cancels the net value', async () => {
    const { rows: adj } = await asService<{ r: { status: string; delta_dpp: number; delta_ppn: number } }>(`
      SELECT public.incentive_record_so_adjustment('SO-1',99900000,'2027-03-10T03:00:00Z') r`);
    expect(adj[0]?.r).toMatchObject({ status: 'inserted', delta_dpp: -10000000, delta_ppn: -1100000 });

    const { rows: same } = await asService<{ r: { status: string } }>(`
      SELECT public.incentive_record_so_adjustment('SO-1',99900000,'2027-03-11T03:00:00Z') r`);
    expect(same[0]?.r.status).toBe('no_change');

    const { rows: cancel } = await asService<{ r: { status: string } }>(`
      SELECT public.incentive_record_so_cancel('SO-1','2027-04-01T03:00:00Z') r`);
    expect(cancel[0]?.r.status).toBe('inserted');
    const { rows: again } = await asService<{ r: { status: string } }>(`SELECT public.incentive_record_so_cancel('SO-1') r`);
    expect(again[0]?.r.status).toBe('already_zero');

    const { rows } = await db.query<{ event_type: string; period: string; dpp: string }>(`
      SELECT event_type, period, dpp::text FROM public.incentive_so_events WHERE so_number = 'SO-1' ORDER BY event_at`);
    expect(rows).toEqual([
      { event_type: 'approved', period: '2027-02', dpp: '100000000.00' },
      { event_type: 'adjustment', period: '2027-03', dpp: '-10000000.00' },
      { event_type: 'cancel', period: '2027-04', dpp: '-90000000.00' },
    ]);

    const { rows: none } = await asService<{ r: { status: string } }>(`SELECT public.incentive_record_so_cancel('SO-UNKNOWN') r`);
    expect(none[0]?.r.status).toBe('not_in_ledger');
  });

  it('rejects UPDATE, DELETE and TRUNCATE on the ledger, even for service_role', async () => {
    await expect(asService(`UPDATE public.incentive_so_events SET dpp = 0`)).rejects.toThrow(/append-only/);
    await expect(asService(`DELETE FROM public.incentive_so_events`)).rejects.toThrow(/append-only/);
    await expect(db.exec(`TRUNCATE public.incentive_so_events`)).rejects.toThrow(/append-only/);
  });

  it('moves events for a locked period into the current month, keeping event_at and the origin', async () => {
    await db.exec(`SELECT set_config('incentive.workflow','on',false);
      INSERT INTO public.incentive_periods (scheme_id, period, status)
      SELECT id, '2027-05', 'locked' FROM public.incentive_schemes WHERE code = 'B2G-2027';
      SELECT set_config('incentive.workflow','',false);`);
    await setIncentiveNow(db, '2027-06-03T03:00:00Z');
    await asService(`
      SELECT public.incentive_record_so_approved('SO-LOCK','${GOV_DEAL2}',1110,true,'2027-05-15T03:00:00Z')`);
    const { rows } = await db.query<{ period: string; original_period: string; event_at: string; reason: string }>(`
      SELECT period, original_period, to_char(event_at AT TIME ZONE 'UTC','YYYY-MM-DD') event_at, reason
        FROM public.incentive_so_events WHERE so_number = 'SO-LOCK'`);
    expect(rows[0]).toEqual({ period: '2027-06', original_period: '2027-05', event_at: '2027-05-15',
      reason: 'PPN aktual tidak dikirim, memakai ÷1,11; dipindah dari periode 2027-05 (status locked) ke 2027-06' });

    // Jika bulan berjalan juga sudah dikunci, event ditolak.
    await db.exec(`SELECT set_config('incentive.workflow','on',false);
      INSERT INTO public.incentive_periods (scheme_id, period, status)
      SELECT id, '2027-06', 'locked' FROM public.incentive_schemes WHERE code = 'B2G-2027';
      SELECT set_config('incentive.workflow','',false);`);
    await expect(asService(`SELECT public.incentive_record_so_adjustment('SO-LOCK',2220,'2027-05-20T03:00:00Z')`))
      .rejects.toThrow(/sudah dikunci/);
    await db.exec(`SELECT set_config('incentive.workflow','on',false);
      DELETE FROM public.incentive_periods WHERE period IN ('2027-05','2027-06');
      SELECT set_config('incentive.workflow','',false);`);
    await setIncentiveNow(db, null);
  });

  it('limits direct reads to super_admin and lets users see only their own access rows', async () => {
    const tables = ['incentive_schemes', 'incentive_rate_tiers', 'incentive_monthly_targets', 'incentive_participants',
      'incentive_so_events', 'incentive_periods', 'incentive_period_results', 'incentive_person_results',
      'incentive_warehouse_kpi', 'incentive_annual_kpi'];
    for (const t of tables) {
      const { rows } = await as<{ n: number }>(STAFF, 'authenticated', `SELECT count(*)::int n FROM public.${t}`);
      expect(rows[0]?.n, t).toBe(0);
    }
    const { rows: sup } = await as<{ n: number }>(SUPER, 'authenticated', `SELECT count(*)::int n FROM public.incentive_participants`);
    expect(sup[0]?.n).toBe(10);

    await as(SUPER, 'authenticated', `INSERT INTO public.incentive_access (user_id, view_level, can_submit)
      VALUES ('${IBRAHIM}','team',true), ('${STAFF}','self',false)`);
    const { rows: own } = await as<{ user_id: string; granted_by: string }>(IBRAHIM, 'authenticated',
      `SELECT user_id::text, granted_by::text FROM public.incentive_access`);
    expect(own).toEqual([{ user_id: IBRAHIM, granted_by: SUPER }]);

    await expect(as(IBRAHIM, 'authenticated', `UPDATE public.incentive_access SET can_approve = true`))
      .resolves.toBeDefined();
    const { rows: still } = await db.query<{ n: number }>(`SELECT count(*)::int n FROM public.incentive_access WHERE can_approve`);
    expect(still[0]?.n).toBe(0);
  });

  it('blocks a super_admin from granting themselves approve rights', async () => {
    await expect(as(SUPER, 'authenticated', `INSERT INTO public.incentive_access (user_id, can_approve) VALUES ('${SUPER}', true)`))
      .rejects.toThrow(/diri sendiri/);
    await expect(as(SUPER2, 'authenticated', `INSERT INTO public.incentive_access (user_id, can_approve) VALUES ('${SUPER}', true)`))
      .resolves.toBeDefined();
  });

  it('denies recording functions to authenticated users and manual adjustments to non-super_admin', async () => {
    await expect(as(SUPER, 'authenticated', `SELECT public.incentive_record_so_approved('X','${GOV_DEAL}',1)`))
      .rejects.toThrow(/permission denied/);
    await expect(as(STAFF, 'authenticated', `
      SELECT public.add_manual_incentive_adjustment((SELECT id FROM public.incentive_schemes LIMIT 1), 1000, 'x')`))
      .rejects.toThrow(/super_admin/);
  });

  it('requires a reason for manual adjustments and stores them for super_admin', async () => {
    const scheme = `(SELECT id FROM public.incentive_schemes WHERE code = 'B2B-2027')`;
    await expect(as(SUPER, 'authenticated', `SELECT public.add_manual_incentive_adjustment(${scheme}, 1000, '  ')`))
      .rejects.toThrow(/Alasan/);
    await as(SUPER, 'authenticated', `SELECT public.add_manual_incentive_adjustment(${scheme}, 1000, 'Koreksi SO-9')`);
    const { rows } = await db.query<{ ppn: string; created_by: string; source: string }>(`
      SELECT ppn::text, created_by::text, source FROM public.incentive_so_events WHERE event_type = 'manual'`);
    expect(rows).toEqual([{ ppn: '110.00', created_by: SUPER, source: 'manual' }]);
  });

  it('backfills from wms_sync_log idempotently, replaying updates and cancels', async () => {
    await db.exec(`INSERT INTO public.wms_sync_log (event_type, reference_number, wms_so_number, payload, status, created_at) VALUES
      ('so_approved','REF-2','SO-B1','{"total_value":2220000,"subtotal_gross":2000000,"tax_amount":220000,"customer_po":"PO-1","wms_so_id":"30000000-0000-0000-0000-0000000000b1"}','processed','2027-01-05T03:00:00Z'),
      ('so_updated', NULL,  'SO-B1','{"total_value":2775000,"subtotal_gross":2500000}','processed','2027-01-20T03:00:00Z'),
      ('so_approved','REF-3','SO-B2','{"grand_total":1160000,"tax_amount":110000,"shipping_cost":50000}','processed','2027-01-06T03:00:00Z'),
      ('so_cancelled',NULL, 'SO-B2','{"cancelled_at":"2027-02-02T03:00:00Z"}','processed','2027-02-02T03:00:00Z'),
      ('so_approved','REF-3','SO-OLD','{"subtotal_gross":1}','processed','2026-12-20T03:00:00Z'),
      ('so_approved','REF-3','SO-FAIL','{"subtotal_gross":1}','failed','2027-01-07T03:00:00Z')`);
    const { rows } = await asService<{ r: Record<string, number> }>(`SELECT public.incentive_backfill_from_wms_log() r`);
    expect(rows[0]?.r).toEqual({ approved: 2, adjusted: 1, cancelled: 1, skipped: 0 });

    const { rows: again } = await asService<{ r: Record<string, number> }>(`SELECT public.incentive_backfill_from_wms_log() r`);
    expect(again[0]?.r).toEqual({ approved: 0, adjusted: 0, cancelled: 0, skipped: 0 });

    const { rows: ev } = await db.query<{ so_number: string; event_type: string; dpp: string; ppn: string; source: string; wms_so_id: string | null }>(`
      SELECT so_number, event_type, dpp::text, ppn::text, source, wms_so_id::text FROM public.incentive_so_events
       WHERE so_number LIKE 'SO-B%' ORDER BY so_number, event_at`);
    const B1 = '30000000-0000-0000-0000-0000000000b1';
    expect(ev).toEqual([
      { so_number: 'SO-B1', event_type: 'approved', dpp: '2000000.00', ppn: '220000.00', source: 'backfill', wms_so_id: B1 },
      { so_number: 'SO-B1', event_type: 'adjustment', dpp: '500000.00', ppn: '55000.00', source: 'backfill', wms_so_id: B1 },
      // grand_total 1.160.000 termasuk ongkir 50.000 dan PPN aktual 110.000 → dpp = 1.160.000 − 110.000 (ongkir tidak dikurangi).
      { so_number: 'SO-B2', event_type: 'approved', dpp: '1050000.00', ppn: '110000.00', source: 'backfill', wms_so_id: null },
      { so_number: 'SO-B2', event_type: 'cancel', dpp: '-1050000.00', ppn: '-110000.00', source: 'backfill', wms_so_id: null },
    ]);
  });

  it('writes audit rows for incentive tables', async () => {
    const { rows } = await db.query<{ n: number }>(`
      SELECT count(*)::int n FROM public.audit_logs WHERE table_name = 'incentive_so_events' AND action = 'INSERT'`);
    expect(rows[0]?.n).toBeGreaterThan(0);
  });

  it('uses the actual PPN from WMS (Prompt H2) for approvals and corrections', async () => {
    const call = (sql: string) => asService<{ r: Record<string, unknown> }>(sql);
    // SO tanpa PPN: total 850.000, tax_amount 0 → dpp 850.000 (bukan 765.765).
    await call(`SELECT public.incentive_record_so_approved('SO-H0','${GOV_DEAL}',850000,true,'2027-07-01T03:00:00Z',_tax_amount=>0) r`);
    // SO dengan ongkir: total 44.118.282, tax_amount 3.771.482 → dpp 40.346.800.
    await call(`SELECT public.incentive_record_so_approved('SO-H1','${GOV_DEAL}',44118282,true,'2027-07-02T03:00:00Z',_tax_amount=>3771482) r`);
    // Tanpa tax_amount: aturan lama + catatan.
    await call(`SELECT public.incentive_record_so_approved('SO-H2','${GOV_DEAL}',2850000000,true,'2027-07-03T03:00:00Z') r`);
    // Koreksi SO-H1 dengan PPN aktual baru: total 44.118.282 → 55.500.000, PPN 5.500.000 → dpp 50.000.000.
    const { rows: adj } = await call(`SELECT public.incentive_record_so_adjustment('SO-H1',55500000,'2027-07-10T03:00:00Z',
      _new_tax_amount=>5500000) r`);
    expect(adj[0]?.r).toMatchObject({ status: 'inserted', delta_dpp: 9653200, delta_ppn: 1728518 });

    const { rows } = await db.query<{ so_number: string; event_type: string; dpp: string; ppn: string; real: string; reason: string | null }>(`
      SELECT so_number, event_type, dpp::text, ppn::text, realisasi_incl_ppn::text real, reason FROM public.incentive_so_events
       WHERE so_number LIKE 'SO-H%' ORDER BY so_number, event_at`);
    expect(rows).toEqual([
      { so_number: 'SO-H0', event_type: 'approved', dpp: '850000.00', ppn: '0.00', real: '850000.00', reason: null },
      { so_number: 'SO-H1', event_type: 'approved', dpp: '40346800.00', ppn: '3771482.00', real: '44118282.00', reason: null },
      { so_number: 'SO-H1', event_type: 'adjustment', dpp: '9653200.00', ppn: '1728518.00', real: '11381718.00', reason: null },
      { so_number: 'SO-H2', event_type: 'approved', dpp: '2567567567.00', ppn: '282432433.00', real: '2850000000.00', reason: 'PPN aktual tidak dikirim, memakai ÷1,11' },
    ]);
  });
});
