-- Modul Insentif Penjualan 2027 (B2G & B2B) — tahap 1: tabel, RLS, ledger SO, seed.
-- Prinsip:
--   * Semua tabel insentif hanya bisa dibaca langsung oleh super_admin.
--     User lain membaca lewat RPC SECURITY DEFINER (tahap 2) yang menyaring kolom sensitif.
--   * incentive_so_events adalah ledger append-only: UPDATE/DELETE/TRUNCATE ditolak trigger
--     (berlaku juga untuk service_role). Koreksi = baris baru.
--   * Periode ledger dihitung dari event_at dalam zona Asia/Jakarta.

-- ───────────────────────── Helper ─────────────────────────
CREATE OR REPLACE FUNCTION public.incentive_is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$ SELECT COALESCE(public.has_system_role(auth.uid(), 'super_admin'), false) $$;

-- Jam bisnis modul insentif (bisa diganti di test).
CREATE OR REPLACE FUNCTION public.incentive_now()
RETURNS timestamptz
LANGUAGE sql STABLE
AS $$ SELECT now() $$;

CREATE OR REPLACE FUNCTION public.incentive_period_of(_ts timestamptz)
RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT to_char(_ts AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') $$;

-- ───────────────────────── Tabel ─────────────────────────
CREATE TABLE public.incentive_schemes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  segment text NOT NULL CHECK (segment IN ('B2G','B2B','B2C')),
  year integer NOT NULL,
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  annual_target numeric(18,0) NOT NULL CHECK (annual_target >= 0),
  monthly_portion numeric(6,4) NOT NULL DEFAULT 0.80 CHECK (monthly_portion BETWEEN 0 AND 1),
  cap_pct numeric(8,6) NOT NULL DEFAULT 0.01 CHECK (cap_pct >= 0),
  kpi_threshold numeric(6,4) NOT NULL DEFAULT 0.85 CHECK (kpi_threshold BETWEEN 0 AND 1),
  ppn_rate numeric(6,4) NOT NULL DEFAULT 0.11 CHECK (ppn_rate >= 0),
  has_warehouse_share boolean NOT NULL DEFAULT false,
  sales_team_share numeric(6,4) NOT NULL DEFAULT 1.00 CHECK (sales_team_share BETWEEN 0 AND 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to >= effective_from)
);

CREATE TABLE public.incentive_rate_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  min_achievement numeric(8,4) NOT NULL CHECK (min_achievement >= 0),
  rate numeric(8,6) NOT NULL CHECK (rate >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, min_achievement)
);

CREATE TABLE public.incentive_monthly_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  target_incl_ppn numeric(18,0) NOT NULL CHECK (target_incl_ppn >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, period)
);

CREATE TABLE public.incentive_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  team text NOT NULL CHECK (team IN ('sales','warehouse')),
  role_label text NOT NULL,
  person_name text NOT NULL,
  user_id uuid,
  share_in_team numeric(6,4) NOT NULL DEFAULT 0 CHECK (share_in_team BETWEEN 0 AND 1),
  kpi_share numeric(6,4) NOT NULL DEFAULT 0 CHECK (kpi_share BETWEEN 0 AND 1),
  active_from date,
  active_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_incentive_participants_scheme ON public.incentive_participants (scheme_id, team);
CREATE INDEX idx_incentive_participants_user ON public.incentive_participants (user_id);

-- deal_id / sales_id sengaja tanpa FK: ledger immutable, sehingga ON DELETE SET NULL/CASCADE
-- akan gagal dan memblokir penghapusan deal. Nilainya adalah snapshot.
CREATE TABLE public.incentive_so_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('approved','adjustment','cancel','manual')),
  so_number text,
  deal_id uuid,
  sales_id uuid,
  segment text,
  dpp numeric(18,2) NOT NULL,
  ppn numeric(18,2) NOT NULL DEFAULT 0,
  realisasi_incl_ppn numeric(18,2) NOT NULL,
  has_customer_po boolean NOT NULL DEFAULT false,
  event_at timestamptz NOT NULL,
  period text NOT NULL,
  original_period text, -- terisi jika event dipindah dari periode yang sudah dikunci
  source text NOT NULL CHECK (source IN ('webhook','backfill','manual')),
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (event_type <> 'manual' OR length(btrim(COALESCE(reason,''))) > 0)
);
CREATE UNIQUE INDEX uq_incentive_so_events_approved
  ON public.incentive_so_events (so_number) WHERE event_type = 'approved';
CREATE INDEX idx_incentive_so_events_scheme_period ON public.incentive_so_events (scheme_id, period);
CREATE INDEX idx_incentive_so_events_so ON public.incentive_so_events (so_number);

CREATE TABLE public.incentive_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','locked','submitted','verified','hr_checked','approved','paid','gugur')),
  locked_at timestamptz, locked_by uuid,
  submitted_at timestamptz, submitted_by uuid,
  verified_at timestamptz, verified_by uuid,
  hr_checked_at timestamptz, hr_checked_by uuid,
  approved_at timestamptz, approved_by uuid,
  paid_at timestamptz, paid_by uuid,
  gugur_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, period)
);

CREATE TABLE public.incentive_period_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id uuid NOT NULL UNIQUE REFERENCES public.incentive_periods(id) ON DELETE CASCADE,
  realisasi_incl_ppn numeric(18,2) NOT NULL DEFAULT 0,
  dpp numeric(18,2) NOT NULL DEFAULT 0,
  achievement numeric(12,6) NOT NULL DEFAULT 0,
  rate numeric(8,6) NOT NULL DEFAULT 0,
  fund numeric(18,0) NOT NULL DEFAULT 0,
  monthly_part numeric(18,0) NOT NULL DEFAULT 0,
  kpi_held numeric(18,0) NOT NULL DEFAULT 0,
  cap_cut numeric(18,0) NOT NULL DEFAULT 0,
  sales_team_amount numeric(18,0) NOT NULL DEFAULT 0,
  warehouse_team_amount numeric(18,0) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.incentive_person_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id uuid NOT NULL REFERENCES public.incentive_periods(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.incentive_participants(id) ON DELETE RESTRICT,
  team text NOT NULL CHECK (team IN ('sales','warehouse')),
  gross_amount numeric(18,0) NOT NULL DEFAULT 0,
  prorata_factor numeric(6,4) NOT NULL DEFAULT 1 CHECK (prorata_factor BETWEEN 0 AND 1),
  eligible boolean NOT NULL DEFAULT true,
  ineligible_reason text,
  final_amount numeric(18,0) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_id, participant_id)
);

CREATE TABLE public.incentive_warehouse_kpi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  score numeric(6,4) CHECK (score BETWEEN 0 AND 1),
  payout_pct numeric(4,2) CHECK (payout_pct IN (0, 0.5, 1)),
  held_amount numeric(18,0) NOT NULL DEFAULT 0,
  components jsonb NOT NULL DEFAULT '{}'::jsonb,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','wms')),
  input_by uuid,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, period)
);

CREATE TABLE public.incentive_annual_kpi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES public.incentive_schemes(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.incentive_participants(id) ON DELETE RESTRICT,
  kpi_score numeric(6,4) CHECK (kpi_score >= 0),
  allocation numeric(18,0) NOT NULL DEFAULT 0,
  paid_amount numeric(18,0) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','calculated','approved','paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, participant_id)
);

CREATE TABLE public.incentive_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  scheme_id uuid REFERENCES public.incentive_schemes(id) ON DELETE CASCADE, -- NULL = semua skema
  view_level text NOT NULL DEFAULT 'self' CHECK (view_level IN ('team','self')),
  can_submit boolean NOT NULL DEFAULT false,
  can_lock boolean NOT NULL DEFAULT false,
  can_verify boolean NOT NULL DEFAULT false,
  can_hr_check boolean NOT NULL DEFAULT false,
  can_approve boolean NOT NULL DEFAULT false,
  granted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_incentive_access_user_scheme
  ON public.incentive_access (user_id, COALESCE(scheme_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ───────────────────────── Trigger ─────────────────────────
-- updated_at memakai fungsi yang sudah ada.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['incentive_schemes','incentive_monthly_targets','incentive_participants',
    'incentive_periods','incentive_period_results','incentive_person_results','incentive_warehouse_kpi',
    'incentive_annual_kpi','incentive_access']
  LOOP
    EXECUTE format('CREATE TRIGGER update_%1$s_updated_at BEFORE UPDATE ON public.%1$I
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()', t);
  END LOOP;
END $$;

-- Audit trigger yang sudah ada untuk semua tabel insentif.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['incentive_schemes','incentive_rate_tiers','incentive_monthly_targets',
    'incentive_participants','incentive_so_events','incentive_periods','incentive_period_results',
    'incentive_person_results','incentive_warehouse_kpi','incentive_annual_kpi','incentive_access']
  LOOP
    EXECUTE format('CREATE TRIGGER audit_%1$s AFTER INSERT OR UPDATE OR DELETE ON public.%1$I
      FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger()', t);
  END LOOP;
END $$;

-- Ledger: isi kolom turunan. Event yang jatuh di periode yang sudah dikunci dipindah ke
-- bulan berjalan (WIB); event_at tetap asli, periode asal disimpan di original_period.
CREATE OR REPLACE FUNCTION public.incentive_so_events_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  _status text;
  _current text := public.incentive_period_of(public.incentive_now());
BEGIN
  NEW.period := public.incentive_period_of(NEW.event_at);
  NEW.original_period := NULL;
  NEW.realisasi_incl_ppn := NEW.dpp + NEW.ppn;
  NEW.created_by := COALESCE(NEW.created_by, auth.uid());
  NEW.created_at := now();

  SELECT status INTO _status FROM public.incentive_periods
   WHERE scheme_id = NEW.scheme_id AND period = NEW.period;
  IF _status IS NOT NULL AND _status <> 'open' THEN
    NEW.original_period := NEW.period;
    NEW.period := GREATEST(_current, NEW.period);
    NEW.reason := concat_ws('; ', NEW.reason,
      format('dipindah dari periode %s (status %s) ke %s', NEW.original_period, _status, NEW.period));
    SELECT status INTO _status FROM public.incentive_periods
     WHERE scheme_id = NEW.scheme_id AND period = NEW.period;
    IF _status IS NOT NULL AND _status <> 'open' THEN
      RAISE EXCEPTION 'Periode % dan bulan berjalan % sudah dikunci; event ledger ditolak',
        NEW.original_period, NEW.period USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_incentive_so_events_before_insert BEFORE INSERT ON public.incentive_so_events
  FOR EACH ROW EXECUTE FUNCTION public.incentive_so_events_before_insert();

CREATE OR REPLACE FUNCTION public.incentive_so_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'incentive_so_events adalah ledger append-only; % tidak diizinkan. Buat baris koreksi.', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER trg_incentive_so_events_no_update BEFORE UPDATE OR DELETE ON public.incentive_so_events
  FOR EACH ROW EXECUTE FUNCTION public.incentive_so_events_immutable();
CREATE TRIGGER trg_incentive_so_events_no_truncate BEFORE TRUNCATE ON public.incentive_so_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.incentive_so_events_immutable();

-- Akses: catat pemberi akses; super_admin tidak boleh memberi dirinya izin approve.
CREATE OR REPLACE FUNCTION public.incentive_access_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.granted_by := COALESCE(auth.uid(), NEW.granted_by);
  IF NEW.can_approve AND NEW.granted_by IS NOT NULL AND NEW.user_id = NEW.granted_by THEN
    RAISE EXCEPTION 'Tidak boleh memberi izin approve untuk diri sendiri'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_incentive_access_guard BEFORE INSERT OR UPDATE ON public.incentive_access
  FOR EACH ROW EXECUTE FUNCTION public.incentive_access_guard();

-- ───────────────────────── RLS ─────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['incentive_schemes','incentive_rate_tiers','incentive_monthly_targets',
    'incentive_participants','incentive_periods','incentive_period_results',
    'incentive_person_results','incentive_warehouse_kpi','incentive_annual_kpi','incentive_access']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "Super admin full access" ON public.%I FOR ALL TO authenticated
      USING (public.incentive_is_super_admin()) WITH CHECK (public.incentive_is_super_admin())', t);
  END LOOP;
END $$;

-- User boleh melihat baris aksesnya sendiri (untuk menampilkan menu & daftar skema).
CREATE POLICY "Users read own incentive access" ON public.incentive_access
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Ledger: SELECT hanya super_admin, tidak ada policy INSERT/UPDATE/DELETE.
ALTER TABLE public.incentive_so_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Super admin read ledger" ON public.incentive_so_events
  FOR SELECT TO authenticated USING (public.incentive_is_super_admin());

-- ───────────────────────── Fungsi pencatatan ledger ─────────────────────────
-- Skema aktif untuk segmen & waktu tertentu (tanggal WIB).
CREATE OR REPLACE FUNCTION public.incentive_find_scheme(_segment text, _at timestamptz)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT id FROM public.incentive_schemes
   WHERE status = 'active' AND segment = _segment
     AND (_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN effective_from AND effective_to
   ORDER BY effective_from DESC
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.incentive_record_so_approved(
  _so_number text,
  _deal_id uuid,
  _dpp numeric,
  _ppn numeric DEFAULT NULL,
  _has_customer_po boolean DEFAULT false,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _sales_id uuid;
  _segment text;
  _at timestamptz := COALESCE(_event_at, now());
  _scheme record;
  _ppn_final numeric;
  _id uuid;
BEGIN
  IF _so_number IS NULL OR btrim(_so_number) = '' THEN
    RETURN jsonb_build_object('status','invalid','reason','so_number kosong');
  END IF;
  IF EXISTS (SELECT 1 FROM public.incentive_so_events WHERE so_number = _so_number AND event_type = 'approved') THEN
    RETURN jsonb_build_object('status','duplicate');
  END IF;

  SELECT d.sales_id, a.segment INTO _sales_id, _segment
    FROM public.deals d LEFT JOIN public.accounts a ON a.id = d.account_id
   WHERE d.id = _deal_id;
  IF _segment IS NULL THEN
    RETURN jsonb_build_object('status','no_segment');
  END IF;

  SELECT * INTO _scheme FROM public.incentive_schemes WHERE id = public.incentive_find_scheme(_segment, _at);
  IF _scheme.id IS NULL THEN
    RETURN jsonb_build_object('status','no_scheme','segment',_segment,'period',public.incentive_period_of(_at));
  END IF;

  _ppn_final := COALESCE(_ppn, floor(_dpp * _scheme.ppn_rate));

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_scheme.id, 'approved', _so_number, _deal_id, _sales_id, _segment, _dpp, _ppn_final, 0,
     COALESCE(_has_customer_po, false), _at, '', _source,
     CASE WHEN _event_at IS NULL THEN concat_ws('; ', 'approved_at tidak dikirim', _reason) ELSE _reason END)
  ON CONFLICT (so_number) WHERE event_type = 'approved' DO NOTHING
  RETURNING id INTO _id;

  IF _id IS NULL THEN
    RETURN jsonb_build_object('status','duplicate');
  END IF;
  RETURN jsonb_build_object('status','inserted','event_id',_id,'scheme_code',_scheme.code,
    'period',public.incentive_period_of(_at));
END;
$$;

-- Perubahan nilai SO: catat selisih (baru − bersih saat ini) di bulan berjalan.
CREATE OR REPLACE FUNCTION public.incentive_record_so_adjustment(
  _so_number text,
  _new_dpp numeric,
  _new_ppn numeric DEFAULT NULL,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _base public.incentive_so_events%ROWTYPE;
  _rate numeric;
  _net_dpp numeric;
  _net_ppn numeric;
  _ppn_final numeric;
  _id uuid;
BEGIN
  SELECT * INTO _base FROM public.incentive_so_events WHERE so_number = _so_number AND event_type = 'approved';
  IF _base.id IS NULL THEN
    RETURN jsonb_build_object('status','not_in_ledger');
  END IF;
  SELECT ppn_rate INTO _rate FROM public.incentive_schemes WHERE id = _base.scheme_id;
  SELECT COALESCE(sum(dpp),0), COALESCE(sum(ppn),0) INTO _net_dpp, _net_ppn
    FROM public.incentive_so_events WHERE so_number = _so_number;
  _ppn_final := COALESCE(_new_ppn, floor(_new_dpp * _rate));
  IF _new_dpp - _net_dpp = 0 AND _ppn_final - _net_ppn = 0 THEN
    RETURN jsonb_build_object('status','no_change');
  END IF;

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_base.scheme_id, 'adjustment', _so_number, _base.deal_id, _base.sales_id, _base.segment,
     _new_dpp - _net_dpp, _ppn_final - _net_ppn, 0, _base.has_customer_po,
     COALESCE(_event_at, now()), '', _source, _reason)
  RETURNING id INTO _id;
  RETURN jsonb_build_object('status','inserted','event_id',_id,
    'delta_dpp',_new_dpp - _net_dpp,'delta_ppn',_ppn_final - _net_ppn);
END;
$$;

-- Pembatalan/penghapusan SO: minus nilai bersih saat ini.
CREATE OR REPLACE FUNCTION public.incentive_record_so_cancel(
  _so_number text,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _base public.incentive_so_events%ROWTYPE;
  _net_dpp numeric;
  _net_ppn numeric;
  _id uuid;
BEGIN
  SELECT * INTO _base FROM public.incentive_so_events WHERE so_number = _so_number AND event_type = 'approved';
  IF _base.id IS NULL THEN
    RETURN jsonb_build_object('status','not_in_ledger');
  END IF;
  SELECT COALESCE(sum(dpp),0), COALESCE(sum(ppn),0) INTO _net_dpp, _net_ppn
    FROM public.incentive_so_events WHERE so_number = _so_number;
  IF _net_dpp = 0 AND _net_ppn = 0 THEN
    RETURN jsonb_build_object('status','already_zero');
  END IF;

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_base.scheme_id, 'cancel', _so_number, _base.deal_id, _base.sales_id, _base.segment,
     -_net_dpp, -_net_ppn, 0, _base.has_customer_po, COALESCE(_event_at, now()), '', _source, _reason)
  RETURNING id INTO _id;
  RETURN jsonb_build_object('status','inserted','event_id',_id);
END;
$$;

-- Penyesuaian manual: hanya super_admin, wajib alasan, selalu bulan berjalan.
CREATE OR REPLACE FUNCTION public.add_manual_incentive_adjustment(
  _scheme_id uuid,
  _dpp numeric,
  _reason text,
  _ppn numeric DEFAULT NULL,
  _so_number text DEFAULT NULL,
  _sales_id uuid DEFAULT NULL,
  _has_customer_po boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _scheme public.incentive_schemes%ROWTYPE;
  _id uuid;
BEGIN
  IF NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin yang boleh menambah penyesuaian manual' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _reason IS NULL OR length(btrim(_reason)) = 0 THEN
    RAISE EXCEPTION 'Alasan penyesuaian wajib diisi' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _scheme FROM public.incentive_schemes WHERE id = _scheme_id;
  IF _scheme.id IS NULL THEN
    RAISE EXCEPTION 'Skema tidak ditemukan';
  END IF;
  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason, created_by)
  VALUES
    (_scheme_id, 'manual', _so_number, _sales_id, _scheme.segment, _dpp,
     COALESCE(_ppn, floor(_dpp * _scheme.ppn_rate)), 0, _has_customer_po, now(), '', 'manual',
     btrim(_reason), auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END;
$$;

-- DPP dari payload WMS: subtotal_gross → total_value → total_amount →
-- (grand_total − tax − shipping, hanya jika tax_amount dikirim). Shipping tidak dihitung.
CREATE OR REPLACE FUNCTION public.incentive_dpp_from_payload(_p jsonb)
RETURNS numeric
LANGUAGE sql IMMUTABLE
AS $$
  SELECT COALESCE(
    CASE WHEN jsonb_typeof(_p->'subtotal_gross') = 'number' THEN (_p->>'subtotal_gross')::numeric END,
    CASE WHEN jsonb_typeof(_p->'total_value') = 'number' THEN (_p->>'total_value')::numeric END,
    CASE WHEN jsonb_typeof(_p->'total_amount') = 'number' THEN (_p->>'total_amount')::numeric END,
    CASE WHEN jsonb_typeof(_p->'grand_total') = 'number' AND jsonb_typeof(_p->'tax_amount') = 'number'
      THEN (_p->>'grand_total')::numeric - (_p->>'tax_amount')::numeric
           - COALESCE(CASE WHEN jsonb_typeof(_p->'shipping_cost') = 'number' THEN (_p->>'shipping_cost')::numeric END, 0)
    END)
$$;

-- Backfill satu kali dari wms_sync_log. Hanya memproses SO yang belum ada di ledger sama sekali,
-- lalu memutar ulang event approved/updated/cancelled/deleted secara kronologis, sehingga aman dijalankan ulang.
CREATE OR REPLACE FUNCTION public.incentive_backfill_from_wms_log(_from date DEFAULT DATE '2027-01-01')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _so text;
  _log record;
  _deal_id uuid;
  _dpp numeric;
  _res jsonb;
  _approved int := 0;
  _adjusted int := 0;
  _cancelled int := 0;
  _skipped int := 0;
  _from_ts timestamptz := (_from::timestamp AT TIME ZONE 'Asia/Jakarta');
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super_admin yang boleh menjalankan backfill' USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR _so IN
    SELECT DISTINCT l.wms_so_number FROM public.wms_sync_log l
     WHERE l.event_type = 'so_approved' AND l.status = 'processed'
       AND l.created_at >= _from_ts AND l.wms_so_number IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.incentive_so_events e WHERE e.so_number = l.wms_so_number)
  LOOP
    FOR _log IN
      SELECT * FROM public.wms_sync_log
       WHERE wms_so_number = _so AND status = 'processed'
         AND event_type IN ('so_approved','so_updated','so_cancelled','so_deleted')
       ORDER BY created_at, id
    LOOP
      _dpp := public.incentive_dpp_from_payload(_log.payload);
      IF _log.event_type = 'so_approved' THEN
        IF _log.created_at < _from_ts THEN CONTINUE; END IF;
        SELECT id INTO _deal_id FROM public.deals WHERE reference_number = _log.reference_number;
        IF _deal_id IS NULL OR _dpp IS NULL THEN _skipped := _skipped + 1; CONTINUE; END IF;
        _res := public.incentive_record_so_approved(
          _so, _deal_id, _dpp,
          CASE WHEN jsonb_typeof(_log.payload->'tax_amount') = 'number' THEN (_log.payload->>'tax_amount')::numeric END,
          length(btrim(COALESCE(_log.payload->>'customer_po',''))) > 0,
          COALESCE(NULLIF(_log.payload->>'approved_at','')::timestamptz, _log.created_at),
          'backfill', 'backfill dari wms_sync_log ' || _log.id);
        IF _res->>'status' = 'inserted' THEN _approved := _approved + 1; ELSE _skipped := _skipped + 1; END IF;
      ELSIF _log.event_type = 'so_updated' THEN
        IF _dpp IS NULL THEN CONTINUE; END IF;
        _res := public.incentive_record_so_adjustment(_so, _dpp,
          CASE WHEN jsonb_typeof(_log.payload->'tax_amount') = 'number' THEN (_log.payload->>'tax_amount')::numeric END,
          _log.created_at, 'backfill', 'backfill dari wms_sync_log ' || _log.id);
        IF _res->>'status' = 'inserted' THEN _adjusted := _adjusted + 1; END IF;
      ELSE
        _res := public.incentive_record_so_cancel(_so,
          COALESCE(NULLIF(_log.payload->>'cancelled_at','')::timestamptz, _log.created_at),
          'backfill', 'backfill dari wms_sync_log ' || _log.id);
        IF _res->>'status' = 'inserted' THEN _cancelled := _cancelled + 1; END IF;
      END IF;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('approved',_approved,'adjusted',_adjusted,'cancelled',_cancelled,'skipped',_skipped);
END;
$$;

-- Fungsi pencatatan hanya untuk edge function (service_role). Penyesuaian manual & backfill
-- boleh dipanggil user login tetapi memeriksa super_admin di dalamnya.
REVOKE ALL ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, numeric, boolean, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_record_so_adjustment(text, numeric, numeric, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_record_so_cancel(text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_find_scheme(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, numeric, boolean, timestamptz, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_adjustment(text, numeric, numeric, timestamptz, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_cancel(text, timestamptz, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_find_scheme(text, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.add_manual_incentive_adjustment(uuid, numeric, text, numeric, text, uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.incentive_backfill_from_wms_log(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_manual_incentive_adjustment(uuid, numeric, text, numeric, text, uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.incentive_backfill_from_wms_log(date) TO authenticated, service_role;

-- ───────────────────────── Seed ─────────────────────────
INSERT INTO public.incentive_schemes
  (code, segment, year, effective_from, effective_to, annual_target, monthly_portion, cap_pct,
   kpi_threshold, ppn_rate, has_warehouse_share, sales_team_share, status)
VALUES
  ('B2G-2027','B2G',2027,'2027-01-01','2027-12-31',26500000000,0.80,0.01,0.85,0.11,true,0.80,'draft'),
  ('B2B-2027','B2B',2027,'2027-01-01','2027-12-31', 4500000000,0.80,0.01,0.85,0.11,false,1.00,'draft');

INSERT INTO public.incentive_rate_tiers (scheme_id, min_achievement, rate)
SELECT s.id, t.min_ach, t.rate
  FROM public.incentive_schemes s
 CROSS JOIN (VALUES (0.00,0.002),(0.70,0.003),(0.80,0.006),(0.90,0.007),
                    (1.00,0.008),(1.10,0.009),(1.20,0.010)) AS t(min_ach, rate)
 WHERE s.code IN ('B2G-2027','B2B-2027');

-- B2G: bobot musiman per kuartal, dibulatkan ke bawah.
INSERT INTO public.incentive_monthly_targets (scheme_id, period, target_incl_ppn)
SELECT s.id, format('2027-%s', lpad(m::text, 2, '0')),
       floor(s.annual_target * (CASE WHEN m <= 3 THEN 613033333
                                     WHEN m <= 6 THEN 1802000000
                                     WHEN m <= 9 THEN 3400833333
                                     ELSE 3018366667 END)::numeric / 26502699999)
  FROM public.incentive_schemes s CROSS JOIN generate_series(1,12) m
 WHERE s.code = 'B2G-2027';

INSERT INTO public.incentive_monthly_targets (scheme_id, period, target_incl_ppn)
SELECT s.id, format('2027-%s', lpad(m::text, 2, '0')), 375000000
  FROM public.incentive_schemes s CROSS JOIN generate_series(1,12) m
 WHERE s.code = 'B2B-2027';

-- Peserta. user_id ditautkan hanya bila nama profil cocok persis dan unik; sisanya diisi manual.
INSERT INTO public.incentive_participants (scheme_id, team, role_label, person_name, user_id, share_in_team, kpi_share, active_from)
SELECT s.id, p.team, p.role_label, p.person_name,
       (SELECT CASE WHEN count(*) = 1 THEN (array_agg(pr.user_id))[1] END
          FROM public.profiles pr WHERE lower(btrim(pr.full_name)) = lower(p.person_name)),
       p.share_in_team, p.kpi_share, DATE '2027-01-01'
  FROM public.incentive_schemes s
  JOIN (VALUES
    ('B2G-2027','sales','SPV','Ibrahim',0.40,0.50),
    ('B2G-2027','sales','Sales','Fahrur Rozi',0.25,0.20),
    ('B2G-2027','sales','Sales','Muhammad Iqbal',0.25,0.20),
    ('B2G-2027','sales','Admin Sales','Naufal Arrafi',0.10,0.10),
    ('B2G-2027','warehouse','Head WH','Sunarso',0.35,0),
    ('B2G-2027','warehouse','Admin WH','Admin WH (menyusul)',0.25,0),
    ('B2G-2027','warehouse','Driver','Muhammad Yurfan',0.20,0),
    ('B2G-2027','warehouse','Helper','Deni',0.20,0),
    ('B2B-2027','sales','Sales B2B','Luthfi Afifi',0.95,0.90),
    ('B2B-2027','sales','Admin Sales','Admin Sales B2B (menyusul)',0.05,0.10)
  ) AS p(code, team, role_label, person_name, share_in_team, kpi_share) ON p.code = s.code;
