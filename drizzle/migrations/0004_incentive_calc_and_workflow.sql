-- Modul Insentif 2027 — tahap 2: mesin hitung SQL (sama dengan src/lib/incentive/calc.ts),
-- lock + snapshot, alur persetujuan Pasal 20, dan RPC tampilan tim Sales.

ALTER TABLE public.incentive_periods ADD COLUMN IF NOT EXISTS gugur_reason text;

-- ───────────────────────── Helper waktu & izin ─────────────────────────
-- Awal hari ke-_day pada bulan setelah _period, dalam WIB.
CREATE OR REPLACE FUNCTION public.incentive_next_month_day(_period text, _day int)
RETURNS timestamptz
LANGUAGE sql STABLE
AS $$ SELECT (((_period || '-01')::date + interval '1 month' + make_interval(days => _day - 1))::timestamp)
              AT TIME ZONE 'Asia/Jakarta' $$;

CREATE OR REPLACE FUNCTION public.incentive_has_perm(_scheme_id uuid, _perm text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.incentive_access a
     WHERE a.user_id = auth.uid()
       AND (a.scheme_id IS NULL OR a.scheme_id = _scheme_id)
       AND CASE _perm
             WHEN 'view' THEN true
             WHEN 'submit' THEN a.can_submit
             WHEN 'lock' THEN a.can_lock
             WHEN 'verify' THEN a.can_verify
             WHEN 'hr_check' THEN a.can_hr_check
             WHEN 'approve' THEN a.can_approve
             ELSE false END)
$$;

CREATE OR REPLACE FUNCTION public.incentive_require_perm(_scheme_id uuid, _perm text)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.incentive_has_perm(_scheme_id, _perm) THEN
    RAISE EXCEPTION 'Tidak punya izin %', _perm USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

-- ───────────────────────── Mesin hitung ─────────────────────────
-- Satu bulan. Identik dengan calcMonth() di calc.ts; numeric Postgres eksak.
CREATE OR REPLACE FUNCTION public.incentive_calc_month(
  _scheme_id uuid, _target numeric, _realisasi numeric, _dpp numeric, _cum_before numeric,
  OUT achievement numeric, OUT rate numeric, OUT fund numeric, OUT monthly_part_raw numeric,
  OUT monthly_part numeric, OUT kpi_held numeric, OUT cap_cut numeric,
  OUT sales_team_amount numeric, OUT warehouse_team_amount numeric,
  OUT next_min_achievement numeric, OUT next_remaining_rp numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  _tier_min numeric;
  _cap_monthly numeric;
BEGIN
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  achievement := CASE WHEN _target > 0 THEN _realisasi / _target ELSE 0 END;
  rate := 0;
  IF _target > 0 THEN
    SELECT t.rate, t.min_achievement INTO rate, _tier_min FROM public.incentive_rate_tiers t
     WHERE t.scheme_id = _scheme_id AND _realisasi >= t.min_achievement * _target
     ORDER BY t.min_achievement DESC LIMIT 1;
    rate := COALESCE(rate, 0);
  END IF;

  fund := CASE WHEN _dpp > 0 THEN floor(_dpp * rate) ELSE 0 END;
  monthly_part_raw := floor(fund * s.monthly_portion);
  kpi_held := fund - monthly_part_raw;

  _cap_monthly := floor(floor(s.annual_target * s.cap_pct) * s.monthly_portion);
  monthly_part := LEAST(monthly_part_raw, GREATEST(0, _cap_monthly - COALESCE(_cum_before, 0)));
  cap_cut := monthly_part_raw - monthly_part;

  -- Dihitung terpisah, bukan pengurangan; sisa pembulatan kembali ke perusahaan.
  sales_team_amount := floor(monthly_part * s.sales_team_share);
  warehouse_team_amount := CASE WHEN s.has_warehouse_share THEN floor(monthly_part * (1 - s.sales_team_share)) ELSE 0 END;

  IF _target > 0 THEN
    SELECT t.min_achievement INTO next_min_achievement FROM public.incentive_rate_tiers t
     WHERE t.scheme_id = _scheme_id AND t.min_achievement > COALESCE(_tier_min, -1)
     ORDER BY t.min_achievement LIMIT 1;
    IF next_min_achievement IS NOT NULL THEN
      next_remaining_rp := GREATEST(0, ceil(next_min_achievement * _target) - ceil(_realisasi));
    END IF;
  END IF;
END;
$$;

-- Hasil satu periode: snapshot jika sudah dikunci, jika belum dihitung live dari ledger.
-- Atap kumulatif memakai bulan-bulan sebelumnya dalam skema (snapshot bila ada).
CREATE OR REPLACE FUNCTION public.incentive_compute_period(_scheme_id uuid, _period text)
RETURNS TABLE (
  period text, is_snapshot boolean, target_incl_ppn numeric, realisasi_incl_ppn numeric, dpp numeric,
  ineligible_realisasi numeric, achievement numeric, rate numeric, fund numeric, monthly_part numeric,
  kpi_held numeric, cap_cut numeric, sales_team_amount numeric, warehouse_team_amount numeric,
  cap_used_before numeric, next_min_achievement numeric, next_remaining_rp numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  _m text;
  _cum numeric := 0;
  _snap public.incentive_period_results%ROWTYPE;
  _target numeric;
  _real numeric;
  _dpp numeric;
  _inel numeric;
  c record;
BEGIN
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Skema tidak ditemukan'; END IF;

  FOR _m IN
    SELECT to_char(d, 'YYYY-MM') FROM generate_series(date_trunc('month', s.effective_from),
      (_period || '-01')::date, interval '1 month') d
  LOOP
    SELECT r.* INTO _snap FROM public.incentive_period_results r
      JOIN public.incentive_periods p ON p.id = r.period_id
     WHERE p.scheme_id = _scheme_id AND p.period = _m AND p.status <> 'open';
    SELECT COALESCE(max(t.target_incl_ppn), 0) INTO _target FROM public.incentive_monthly_targets t
     WHERE t.scheme_id = _scheme_id AND t.period = _m;
    SELECT COALESCE(sum(e.realisasi_incl_ppn) FILTER (WHERE e.has_customer_po), 0),
           COALESCE(sum(e.dpp) FILTER (WHERE e.has_customer_po), 0),
           COALESCE(sum(e.realisasi_incl_ppn) FILTER (WHERE NOT e.has_customer_po), 0)
      INTO _real, _dpp, _inel
      FROM public.incentive_so_events e WHERE e.scheme_id = _scheme_id AND e.period = _m;

    IF _snap.id IS NOT NULL THEN
      SELECT * INTO c FROM public.incentive_calc_month(_scheme_id, _target, _snap.realisasi_incl_ppn, _snap.dpp, _cum);
      IF _m = _period THEN
        RETURN QUERY SELECT _m, true, _target, _snap.realisasi_incl_ppn, _snap.dpp, _inel, _snap.achievement,
          _snap.rate, _snap.fund, _snap.monthly_part, _snap.kpi_held, _snap.cap_cut, _snap.sales_team_amount,
          _snap.warehouse_team_amount, _cum, c.next_min_achievement, c.next_remaining_rp;
        RETURN;
      END IF;
      _cum := _cum + _snap.monthly_part;
    ELSE
      SELECT * INTO c FROM public.incentive_calc_month(_scheme_id, _target, _real, _dpp, _cum);
      IF _m = _period THEN
        RETURN QUERY SELECT _m, false, _target, _real, _dpp, _inel, c.achievement, c.rate, c.fund,
          c.monthly_part, c.kpi_held, c.cap_cut, c.sales_team_amount, c.warehouse_team_amount, _cum,
          c.next_min_achievement, c.next_remaining_rp;
        RETURN;
      END IF;
      _cum := _cum + c.monthly_part;
    END IF;
  END LOOP;
END;
$$;

-- ───────────────────────── Penjaga status & snapshot ─────────────────────────
-- Status periode hanya boleh berubah lewat RPC alur (yang menyalakan flag transaksi).
CREATE OR REPLACE FUNCTION public.incentive_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(current_setting('incentive.workflow', true), '') <> 'on' THEN
    IF TG_OP = 'DELETE' OR NEW.status IS DISTINCT FROM OLD.status
       OR (TG_OP = 'INSERT' AND NEW.status <> 'open') THEN
      RAISE EXCEPTION 'Status periode insentif hanya bisa diubah lewat alur persetujuan'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER trg_incentive_periods_guard BEFORE INSERT OR UPDATE OR DELETE ON public.incentive_periods
  FOR EACH ROW EXECUTE FUNCTION public.incentive_periods_guard();

-- Snapshot periode tidak berubah setelah dikunci; hasil per orang terkunci setelah cek HR.
CREATE OR REPLACE FUNCTION public.incentive_results_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE _status text;
BEGIN
  SELECT status INTO _status FROM public.incentive_periods WHERE id = COALESCE(NEW.period_id, OLD.period_id);
  IF TG_TABLE_NAME = 'incentive_period_results' AND _status <> 'open' THEN
    RAISE EXCEPTION 'Snapshot periode sudah dikunci (status %)', _status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'incentive_person_results' AND _status IN ('hr_checked','approved','paid','gugur') THEN
    RAISE EXCEPTION 'Hasil per orang sudah final (status %)', _status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER trg_incentive_period_results_guard BEFORE UPDATE OR DELETE ON public.incentive_period_results
  FOR EACH ROW EXECUTE FUNCTION public.incentive_results_guard();
CREATE TRIGGER trg_incentive_person_results_guard BEFORE UPDATE OR DELETE ON public.incentive_person_results
  FOR EACH ROW EXECUTE FUNCTION public.incentive_results_guard();

CREATE OR REPLACE FUNCTION public.incentive_ensure_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  INSERT INTO public.incentive_periods (scheme_id, period) VALUES (_scheme_id, _period)
  ON CONFLICT (scheme_id, period) DO NOTHING;
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  RETURN p;
END;
$$;

-- ───────────────────────── KPI Warehouse ─────────────────────────
-- 5 komponen (0–1) dengan bobot 30/25/20/15/10. Hanya super_admin, sebelum periode dikunci.
CREATE OR REPLACE FUNCTION public.incentive_set_warehouse_kpi(_scheme_id uuid, _period text, _components numeric[])
RETURNS public.incentive_warehouse_kpi
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _w numeric[] := ARRAY[0.30, 0.25, 0.20, 0.15, 0.10];
  _score numeric := 0;
  _pct numeric;
  p public.incentive_periods%ROWTYPE;
  r public.incentive_warehouse_kpi%ROWTYPE;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin yang boleh input KPI Warehouse' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (SELECT has_warehouse_share FROM public.incentive_schemes WHERE id = _scheme_id) THEN
    RAISE EXCEPTION 'Skema ini tidak memiliki bagian Warehouse';
  END IF;
  IF array_length(_components, 1) IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'KPI Warehouse butuh 5 komponen';
  END IF;
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period;
  IF p.id IS NOT NULL AND p.status <> 'open' THEN
    RAISE EXCEPTION 'Periode sudah dikunci; KPI Warehouse tidak bisa diubah';
  END IF;
  FOR i IN 1..5 LOOP
    _score := _score + LEAST(1, GREATEST(0, _components[i])) * _w[i];
  END LOOP;
  _pct := CASE WHEN _score >= 0.90 THEN 1 WHEN _score >= 0.80 THEN 0.5 ELSE 0 END;

  INSERT INTO public.incentive_warehouse_kpi (scheme_id, period, score, payout_pct, components, source, input_by)
  VALUES (_scheme_id, _period, round(_score, 4), _pct, to_jsonb(_components), 'manual', auth.uid())
  ON CONFLICT (scheme_id, period) DO UPDATE
    SET score = EXCLUDED.score, payout_pct = EXCLUDED.payout_pct, components = EXCLUDED.components,
        input_by = EXCLUDED.input_by, verified_by = NULL, verified_at = NULL
  RETURNING * INTO r;
  RETURN r;
END;
$$;

-- ───────────────────────── Alur persetujuan ─────────────────────────
-- Lock: hitung lalu simpan snapshot. Izin can_lock; hanya setelah bulan berakhir.
CREATE OR REPLACE FUNCTION public.incentive_lock_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  p public.incentive_periods%ROWTYPE;
  c record;
  _wh public.incentive_warehouse_kpi%ROWTYPE;
  _released numeric := 0;
  _start date := (_period || '-01')::date;
  _end date := ((_period || '-01')::date + interval '1 month' - interval '1 day')::date;
BEGIN
  PERFORM public.incentive_require_perm(_scheme_id, 'lock');
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  IF _period >= public.incentive_period_of(public.incentive_now()) THEN
    RAISE EXCEPTION 'Periode % belum berakhir', _period;
  END IF;
  PERFORM set_config('incentive.workflow', 'on', true);
  p := public.incentive_ensure_period(_scheme_id, _period);
  IF p.status <> 'open' THEN RAISE EXCEPTION 'Periode sudah berstatus %', p.status; END IF;
  -- Lewat tanggal 15 tanpa lock → rekap tidak mungkin diajukan, periode gugur.
  IF public.incentive_now() >= public.incentive_next_month_day(_period, 16) THEN
    UPDATE public.incentive_periods SET status = 'gugur', gugur_at = now(),
           gugur_reason = 'Periode belum dikunci sampai tanggal 15 pukul 23.59 WIB'
     WHERE id = p.id RETURNING * INTO p;
    RETURN p;
  END IF;

  IF s.has_warehouse_share THEN
    SELECT * INTO _wh FROM public.incentive_warehouse_kpi WHERE scheme_id = _scheme_id AND period = _period;
    IF _wh.id IS NULL OR _wh.score IS NULL THEN
      RAISE EXCEPTION 'Skor KPI pendukung periode % belum diinput super_admin', _period;
    END IF;
  END IF;

  SELECT * INTO c FROM public.incentive_compute_period(_scheme_id, _period);
  INSERT INTO public.incentive_period_results (period_id, realisasi_incl_ppn, dpp, achievement, rate, fund,
    monthly_part, kpi_held, cap_cut, sales_team_amount, warehouse_team_amount)
  VALUES (p.id, c.realisasi_incl_ppn, c.dpp, c.achievement, c.rate, c.fund, c.monthly_part, c.kpi_held,
    c.cap_cut, c.sales_team_amount, c.warehouse_team_amount)
  ON CONFLICT (period_id) DO UPDATE SET realisasi_incl_ppn = EXCLUDED.realisasi_incl_ppn, dpp = EXCLUDED.dpp,
    achievement = EXCLUDED.achievement, rate = EXCLUDED.rate, fund = EXCLUDED.fund,
    monthly_part = EXCLUDED.monthly_part, kpi_held = EXCLUDED.kpi_held, cap_cut = EXCLUDED.cap_cut,
    sales_team_amount = EXCLUDED.sales_team_amount, warehouse_team_amount = EXCLUDED.warehouse_team_amount;

  IF s.has_warehouse_share THEN
    _released := floor(c.warehouse_team_amount * _wh.payout_pct);
    UPDATE public.incentive_warehouse_kpi SET held_amount = c.warehouse_team_amount - _released
     WHERE id = _wh.id;
  END IF;

  DELETE FROM public.incentive_person_results WHERE period_id = p.id;
  INSERT INTO public.incentive_person_results (period_id, participant_id, team, gross_amount, final_amount)
  SELECT p.id, pt.id, pt.team, x.gross, x.gross
    FROM public.incentive_participants pt
   CROSS JOIN LATERAL (SELECT floor(CASE WHEN pt.team = 'sales' THEN c.sales_team_amount ELSE _released END
                                    * pt.share_in_team) AS gross) x
   WHERE pt.scheme_id = _scheme_id
     AND (pt.team = 'sales' OR s.has_warehouse_share)
     AND (pt.active_from IS NULL OR pt.active_from <= _end)
     AND (pt.active_to IS NULL OR pt.active_to >= _start);

  UPDATE public.incentive_periods SET status = 'locked', locked_at = now(), locked_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

-- Tandai gugur jika rekap belum diajukan sampai tanggal 15 pukul 23.59 WIB bulan berikutnya.
CREATE OR REPLACE FUNCTION public.incentive_mark_gugur()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _n integer;
BEGIN
  PERFORM set_config('incentive.workflow', 'on', true);
  UPDATE public.incentive_periods
     SET status = 'gugur', gugur_at = now(), gugur_reason = 'Rekap tidak diajukan sampai tanggal 15 pukul 23.59 WIB'
   WHERE status IN ('open','locked') AND public.incentive_now() >= public.incentive_next_month_day(period, 16);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;

-- Ajukan rekap: can_submit, tanggal 10–15 bulan berikutnya (WIB).
CREATE OR REPLACE FUNCTION public.incentive_submit_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  PERFORM public.incentive_require_perm(_scheme_id, 'submit');
  PERFORM public.incentive_mark_gugur();
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  IF p.id IS NULL OR p.status = 'open' THEN RAISE EXCEPTION 'Periode belum dikunci'; END IF;
  -- Gugur dikembalikan sebagai hasil (bukan error) agar penandaan gugur tidak ikut di-rollback.
  IF p.status = 'gugur' THEN RETURN p; END IF;
  IF p.status <> 'locked' THEN RAISE EXCEPTION 'Periode sudah berstatus %', p.status; END IF;
  IF public.incentive_now() < public.incentive_next_month_day(_period, 10) THEN
    RAISE EXCEPTION 'Pengajuan rekap dibuka mulai tanggal 10';
  END IF;
  UPDATE public.incentive_periods SET status = 'submitted', submitted_at = now(), submitted_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

CREATE OR REPLACE FUNCTION public.incentive_verify_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  PERFORM public.incentive_require_perm(_scheme_id, 'verify');
  PERFORM set_config('incentive.workflow', 'on', true);
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  IF p.status IS DISTINCT FROM 'submitted' THEN RAISE EXCEPTION 'Periode belum diajukan (status %)', p.status; END IF;
  IF p.submitted_by = auth.uid() THEN
    RAISE EXCEPTION 'Pengaju tidak boleh memverifikasi periode yang sama' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.incentive_periods SET status = 'verified', verified_at = now(), verified_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

-- Cek HR per orang (SP2/SP3/lalai → tidak eligible; prorata). Sebelum status hr_checked.
CREATE OR REPLACE FUNCTION public.incentive_set_person_result(
  _person_result_id uuid, _eligible boolean, _prorata_factor numeric DEFAULT 1, _ineligible_reason text DEFAULT NULL)
RETURNS public.incentive_person_results
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r public.incentive_person_results%ROWTYPE;
  p public.incentive_periods%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.incentive_person_results WHERE id = _person_result_id;
  SELECT * INTO p FROM public.incentive_periods WHERE id = r.period_id;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Hasil tidak ditemukan'; END IF;
  IF NOT (public.incentive_has_perm(p.scheme_id, 'hr_check') OR public.incentive_is_super_admin()) THEN
    RAISE EXCEPTION 'Tidak punya izin hr_check' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p.status NOT IN ('locked','submitted','verified') THEN
    RAISE EXCEPTION 'Hasil per orang tidak bisa diubah pada status %', p.status;
  END IF;
  IF NOT _eligible AND length(btrim(COALESCE(_ineligible_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Alasan tidak eligible wajib diisi';
  END IF;
  UPDATE public.incentive_person_results
     SET eligible = _eligible, prorata_factor = COALESCE(_prorata_factor, 1),
         ineligible_reason = CASE WHEN _eligible THEN NULL ELSE btrim(_ineligible_reason) END,
         final_amount = CASE WHEN _eligible THEN floor(gross_amount * COALESCE(_prorata_factor, 1)) ELSE 0 END
   WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.incentive_hr_check_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  PERFORM public.incentive_require_perm(_scheme_id, 'hr_check');
  PERFORM set_config('incentive.workflow', 'on', true);
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  IF p.status IS DISTINCT FROM 'verified' THEN RAISE EXCEPTION 'Periode belum diverifikasi (status %)', p.status; END IF;
  UPDATE public.incentive_periods SET status = 'hr_checked', hr_checked_at = now(), hr_checked_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

CREATE OR REPLACE FUNCTION public.incentive_approve_period(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  PERFORM public.incentive_require_perm(_scheme_id, 'approve');
  PERFORM set_config('incentive.workflow', 'on', true);
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  IF p.status IS DISTINCT FROM 'hr_checked' THEN RAISE EXCEPTION 'Periode belum dicek HR (status %)', p.status; END IF;
  IF p.submitted_by = auth.uid() THEN
    RAISE EXCEPTION 'Pengaju tidak boleh menyetujui periode yang sama' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.incentive_periods SET status = 'approved', approved_at = now(), approved_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

CREATE OR REPLACE FUNCTION public.incentive_mark_paid(_scheme_id uuid, _period text)
RETURNS public.incentive_periods
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE p public.incentive_periods%ROWTYPE;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin yang boleh menandai dibayar' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('incentive.workflow', 'on', true);
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period FOR UPDATE;
  IF p.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Periode belum disetujui (status %)', p.status; END IF;
  UPDATE public.incentive_periods SET status = 'paid', paid_at = now(), paid_by = auth.uid()
   WHERE id = p.id RETURNING * INTO p;
  RETURN p;
END;
$$;

-- ───────────────────────── KPI akhir tahun ─────────────────────────
-- kpi_fund = min(Σ kpi_held periode terkunci non-gugur, cap_total − Σ monthly_part periode dibayar).
CREATE OR REPLACE FUNCTION public.incentive_calc_annual_kpi(_scheme_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  _held numeric;
  _paid numeric;
  _fund numeric;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  SELECT COALESCE(sum(r.kpi_held) FILTER (WHERE p.status NOT IN ('open','gugur')), 0),
         COALESCE(sum(r.monthly_part) FILTER (WHERE p.status = 'paid'), 0)
    INTO _held, _paid
    FROM public.incentive_periods p JOIN public.incentive_period_results r ON r.period_id = p.id
   WHERE p.scheme_id = _scheme_id;
  _fund := GREATEST(0, LEAST(_held, floor(s.annual_target * s.cap_pct) - _paid));

  INSERT INTO public.incentive_annual_kpi (scheme_id, participant_id, allocation, status)
  SELECT _scheme_id, pt.id, floor(_fund * pt.kpi_share), 'calculated'
    FROM public.incentive_participants pt
   WHERE pt.scheme_id = _scheme_id AND pt.kpi_share > 0
  ON CONFLICT (scheme_id, participant_id) DO UPDATE SET allocation = EXCLUDED.allocation
   WHERE public.incentive_annual_kpi.status NOT IN ('approved','paid');

  UPDATE public.incentive_annual_kpi k
     SET paid_amount = CASE WHEN k.kpi_score >= s.kpi_threshold THEN floor(k.allocation * LEAST(k.kpi_score, 1)) ELSE 0 END
   WHERE k.scheme_id = _scheme_id AND k.status NOT IN ('approved','paid');

  RETURN jsonb_build_object('kpi_held_total', _held, 'monthly_paid_total', _paid, 'kpi_fund', _fund);
END;
$$;

-- ───────────────────────── RPC tampilan tim Sales ─────────────────────────
-- Skema yang boleh dilihat user beserta izinnya.
CREATE OR REPLACE FUNCTION public.get_my_incentive_schemes()
RETURNS TABLE (scheme_id uuid, code text, segment text, year int, status text, view_level text,
  can_submit boolean, can_lock boolean, can_verify boolean, can_hr_check boolean, can_approve boolean,
  is_super_admin boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT s.id, s.code, s.segment, s.year, s.status,
         CASE WHEN public.incentive_is_super_admin() THEN 'team' ELSE COALESCE(max(a.view_level), 'self') END,
         COALESCE(bool_or(a.can_submit), false), COALESCE(bool_or(a.can_lock), false),
         COALESCE(bool_or(a.can_verify), false), COALESCE(bool_or(a.can_hr_check), false),
         COALESCE(bool_or(a.can_approve), false), public.incentive_is_super_admin()
    FROM public.incentive_schemes s
    LEFT JOIN public.incentive_access a ON a.user_id = auth.uid() AND (a.scheme_id IS NULL OR a.scheme_id = s.id)
   WHERE public.incentive_is_super_admin() OR a.id IS NOT NULL
   GROUP BY s.id
   ORDER BY s.year DESC, s.code
$$;

-- Hanya data tim Sales: tanpa fund, kpi_held, cap_cut, rate asli, porsi, atau data Warehouse.
CREATE OR REPLACE FUNCTION public.get_incentive_sales_view(_scheme_id uuid, _period text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  p public.incentive_periods%ROWTYPE;
  c record;
  _level text;
  _people jsonb;
  _sos jsonb;
  _adj jsonb;
  _start date := (_period || '-01')::date;
  _end date := ((_period || '-01')::date + interval '1 month' - interval '1 day')::date;
BEGIN
  IF public.incentive_is_super_admin() THEN
    _level := 'team';
  ELSIF public.incentive_has_perm(_scheme_id, 'view') THEN
    SELECT CASE WHEN bool_or(view_level = 'team') THEN 'team' ELSE 'self' END INTO _level
      FROM public.incentive_access WHERE user_id = auth.uid() AND (scheme_id IS NULL OR scheme_id = _scheme_id);
  ELSE
    RAISE EXCEPTION 'Tidak punya akses ke skema ini' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  SELECT * INTO p FROM public.incentive_periods WHERE scheme_id = _scheme_id AND period = _period;
  SELECT * INTO c FROM public.incentive_compute_period(_scheme_id, _period);

  IF p.id IS NOT NULL AND p.status <> 'open' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'participant_id', pt.id, 'result_id', r.id, 'role_label', pt.role_label, 'person_name', pt.person_name,
             'is_me', pt.user_id = auth.uid(), 'amount', r.final_amount, 'eligible', r.eligible,
             'prorata_factor', r.prorata_factor,
             'ineligible_reason', CASE WHEN pt.user_id = auth.uid() THEN r.ineligible_reason END)
             ORDER BY pt.share_in_team DESC, pt.person_name), '[]'::jsonb)
      INTO _people
      FROM public.incentive_person_results r JOIN public.incentive_participants pt ON pt.id = r.participant_id
     WHERE r.period_id = p.id AND r.team = 'sales'
       AND (_level = 'team' OR pt.user_id = auth.uid());
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'participant_id', pt.id, 'result_id', NULL, 'role_label', pt.role_label, 'person_name', pt.person_name,
             'is_me', pt.user_id = auth.uid(), 'amount', floor(c.sales_team_amount * pt.share_in_team),
             'eligible', true, 'prorata_factor', 1, 'ineligible_reason', NULL)
             ORDER BY pt.share_in_team DESC, pt.person_name), '[]'::jsonb)
      INTO _people
      FROM public.incentive_participants pt
     WHERE pt.scheme_id = _scheme_id AND pt.team = 'sales'
       AND (pt.active_from IS NULL OR pt.active_from <= _end)
       AND (pt.active_to IS NULL OR pt.active_to >= _start)
       AND (_level = 'team' OR pt.user_id = auth.uid());
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'so_number', e.so_number, 'customer', a.name, 'approved_at', e.event_at, 'dpp', e.dpp,
           'realisasi_incl_ppn', e.realisasi_incl_ppn, 'has_customer_po', e.has_customer_po,
           'original_period', e.original_period) ORDER BY e.event_at), '[]'::jsonb)
    INTO _sos
    FROM public.incentive_so_events e
    LEFT JOIN public.deals d ON d.id = e.deal_id
    LEFT JOIN public.accounts a ON a.id = d.account_id
   WHERE e.scheme_id = _scheme_id AND e.period = _period AND e.event_type = 'approved';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'so_number', e.so_number, 'customer', a.name, 'event_type', e.event_type, 'event_at', e.event_at,
           'dpp', e.dpp, 'realisasi_incl_ppn', e.realisasi_incl_ppn, 'has_customer_po', e.has_customer_po,
           'reason', e.reason) ORDER BY e.event_at), '[]'::jsonb)
    INTO _adj
    FROM public.incentive_so_events e
    LEFT JOIN public.deals d ON d.id = e.deal_id
    LEFT JOIN public.accounts a ON a.id = d.account_id
   WHERE e.scheme_id = _scheme_id AND e.period = _period AND e.event_type <> 'approved';

  RETURN jsonb_build_object(
    'scheme', jsonb_build_object('id', s.id, 'code', s.code, 'segment', s.segment, 'year', s.year),
    'period', _period,
    'status', COALESCE(p.status, 'open'),
    'gugur_reason', p.gugur_reason,
    'view_level', _level,
    'is_snapshot', c.is_snapshot,
    'target_incl_ppn', c.target_incl_ppn,
    'realisasi_incl_ppn', c.realisasi_incl_ppn,
    'ineligible_realisasi', c.ineligible_realisasi,
    'achievement', c.achievement,
    'range_marks', (SELECT COALESCE(jsonb_agg(min_achievement ORDER BY min_achievement), '[]'::jsonb)
                      FROM public.incentive_rate_tiers WHERE scheme_id = _scheme_id AND min_achievement > 0),
    'next_range', CASE WHEN c.next_min_achievement IS NOT NULL THEN
                    jsonb_build_object('min_achievement', c.next_min_achievement, 'remaining_rp', c.next_remaining_rp) END,
    'net_sales_rate', c.rate * s.monthly_portion * s.sales_team_share,
    'sales_team_amount', c.sales_team_amount,
    'people', _people,
    'so_list', _sos,
    'adjustments', _adj,
    'deadlines', jsonb_build_object(
      'lock', public.incentive_next_month_day(_period, 6) - interval '1 second',
      'submit_from', public.incentive_next_month_day(_period, 10),
      'submit_until', public.incentive_next_month_day(_period, 16) - interval '1 second'),
    'can_submit', public.incentive_has_perm(_scheme_id, 'submit'),
    'can_lock', public.incentive_has_perm(_scheme_id, 'lock'),
    'can_verify', public.incentive_has_perm(_scheme_id, 'verify'),
    'can_hr_check', public.incentive_has_perm(_scheme_id, 'hr_check'),
    'can_approve', public.incentive_has_perm(_scheme_id, 'approve')
  );
END;
$$;

-- ───────────────────────── Super admin: ringkasan & versi skema ─────────────────────────
CREATE OR REPLACE FUNCTION public.get_incentive_admin_summary(_scheme_id uuid)
RETURNS TABLE (
  period text, status text, is_snapshot boolean, target_incl_ppn numeric, realisasi_incl_ppn numeric,
  dpp numeric, ineligible_realisasi numeric, achievement numeric, rate numeric, fund numeric,
  monthly_part numeric, kpi_held numeric, cap_cut numeric, sales_team_amount numeric,
  warehouse_team_amount numeric, cap_used_before numeric, wh_score numeric, wh_payout_pct numeric,
  wh_held_amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  _m text;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  FOR _m IN SELECT to_char(d, 'YYYY-MM') FROM generate_series(date_trunc('month', s.effective_from),
      date_trunc('month', s.effective_to), interval '1 month') d
  LOOP
    RETURN QUERY
      SELECT c.period, COALESCE(p.status, 'open'), c.is_snapshot, c.target_incl_ppn, c.realisasi_incl_ppn, c.dpp,
             c.ineligible_realisasi, c.achievement, c.rate, c.fund, c.monthly_part, c.kpi_held, c.cap_cut,
             c.sales_team_amount, c.warehouse_team_amount, c.cap_used_before, w.score, w.payout_pct,
             CASE WHEN c.is_snapshot THEN w.held_amount
                  WHEN w.payout_pct IS NOT NULL THEN c.warehouse_team_amount - floor(c.warehouse_team_amount * w.payout_pct) END
        FROM public.incentive_compute_period(_scheme_id, _m) c
        LEFT JOIN public.incentive_periods p ON p.scheme_id = _scheme_id AND p.period = _m
        LEFT JOIN public.incentive_warehouse_kpi w ON w.scheme_id = _scheme_id AND w.period = _m;
  END LOOP;
END;
$$;

-- Parameter, tier dan target hanya bisa diubah saat skema 'draft'. Di skema aktif/ditutup, peserta
-- hanya boleh diubah nama, akun dan tanggal aktifnya; perubahan porsi = buat versi baru.
CREATE OR REPLACE FUNCTION public.incentive_scheme_config_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE _status text;
BEGIN
  IF TG_TABLE_NAME = 'incentive_schemes' THEN
    IF TG_OP = 'UPDATE' AND OLD.status <> 'draft'
       AND (to_jsonb(NEW) - 'status' - 'effective_to' - 'updated_at')
           IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'effective_to' - 'updated_at') THEN
      RAISE EXCEPTION 'Parameter skema % tidak bisa diubah setelah aktif; buat versi baru', OLD.code;
    END IF;
    IF TG_OP = 'DELETE' AND OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Skema % tidak bisa dihapus setelah aktif', OLD.code;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT status INTO _status FROM public.incentive_schemes WHERE id = COALESCE(NEW.scheme_id, OLD.scheme_id);
  IF _status IS NULL OR _status = 'draft' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_TABLE_NAME = 'incentive_participants' AND TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'person_name' - 'user_id' - 'active_from' - 'active_to' - 'updated_at')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'person_name' - 'user_id' - 'active_from' - 'active_to' - 'updated_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Konfigurasi skema yang sudah aktif tidak bisa diubah (%); buat versi baru', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER trg_incentive_schemes_config_guard BEFORE UPDATE OR DELETE ON public.incentive_schemes
  FOR EACH ROW EXECUTE FUNCTION public.incentive_scheme_config_guard();
CREATE TRIGGER trg_incentive_rate_tiers_config_guard BEFORE INSERT OR UPDATE OR DELETE ON public.incentive_rate_tiers
  FOR EACH ROW EXECUTE FUNCTION public.incentive_scheme_config_guard();
CREATE TRIGGER trg_incentive_monthly_targets_config_guard BEFORE INSERT OR UPDATE OR DELETE ON public.incentive_monthly_targets
  FOR EACH ROW EXECUTE FUNCTION public.incentive_scheme_config_guard();
CREATE TRIGGER trg_incentive_participants_config_guard BEFORE INSERT OR UPDATE OR DELETE ON public.incentive_participants
  FOR EACH ROW EXECUTE FUNCTION public.incentive_scheme_config_guard();

-- Versi baru: salin skema (draft) mulai _effective_from. Saat versi baru diaktifkan, SO baru
-- otomatis masuk ke versi dengan effective_from terbaru (incentive_find_scheme).
CREATE OR REPLACE FUNCTION public.incentive_clone_scheme(_scheme_id uuid, _code text, _effective_from date)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.incentive_schemes%ROWTYPE;
  _id uuid;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.incentive_schemes WHERE id = _scheme_id;
  IF _effective_from <= s.effective_from OR _effective_from > s.effective_to THEN
    RAISE EXCEPTION 'effective_from versi baru harus di dalam rentang skema dan setelah %', s.effective_from;
  END IF;
  INSERT INTO public.incentive_schemes (code, segment, year, effective_from, effective_to, annual_target,
    monthly_portion, cap_pct, kpi_threshold, ppn_rate, has_warehouse_share, sales_team_share, status)
  VALUES (btrim(_code), s.segment, s.year, _effective_from, s.effective_to, s.annual_target, s.monthly_portion,
    s.cap_pct, s.kpi_threshold, s.ppn_rate, s.has_warehouse_share, s.sales_team_share, 'draft')
  RETURNING id INTO _id;
  INSERT INTO public.incentive_rate_tiers (scheme_id, min_achievement, rate)
  SELECT _id, min_achievement, rate FROM public.incentive_rate_tiers WHERE scheme_id = _scheme_id;
  INSERT INTO public.incentive_monthly_targets (scheme_id, period, target_incl_ppn)
  SELECT _id, period, target_incl_ppn FROM public.incentive_monthly_targets
   WHERE scheme_id = _scheme_id AND period >= to_char(_effective_from, 'YYYY-MM');
  INSERT INTO public.incentive_participants (scheme_id, team, role_label, person_name, user_id, share_in_team,
    kpi_share, active_from, active_to)
  SELECT _id, team, role_label, person_name, user_id, share_in_team, kpi_share, _effective_from, active_to
    FROM public.incentive_participants WHERE scheme_id = _scheme_id
     AND (active_to IS NULL OR active_to >= _effective_from);
  RETURN _id;
END;
$$;

-- ───────────────────────── Grant ─────────────────────────
REVOKE ALL ON FUNCTION public.incentive_calc_month(uuid, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_compute_period(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_ensure_period(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_mark_gugur() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incentive_calc_month(uuid, numeric, numeric, numeric, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_compute_period(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_mark_gugur() TO service_role;

-- RPC yang memeriksa izin di dalamnya: boleh dipanggil user login.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'incentive_set_warehouse_kpi(uuid, text, numeric[])',
    'incentive_lock_period(uuid, text)', 'incentive_submit_period(uuid, text)',
    'incentive_verify_period(uuid, text)', 'incentive_set_person_result(uuid, boolean, numeric, text)',
    'incentive_hr_check_period(uuid, text)', 'incentive_approve_period(uuid, text)',
    'incentive_mark_paid(uuid, text)', 'incentive_calc_annual_kpi(uuid)',
    'get_my_incentive_schemes()', 'get_incentive_sales_view(uuid, text)',
    'get_incentive_admin_summary(uuid)', 'incentive_clone_scheme(uuid, text, date)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- Gugur otomatis tiap hari pukul 00.05 WIB (17.05 UTC).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.schedule('incentive-mark-gugur', '5 17 * * *', 'SELECT public.incentive_mark_gugur()');
  END IF;
END $$;
