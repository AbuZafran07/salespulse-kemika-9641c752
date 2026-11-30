-- Modul Insentif — revisi aturan (Pasal 8, versi 2):
-- * Dasar nilai SO = total SO dari WMS (termasuk PPN dan ongkir; ongkir tidak dikurangi).
--   realisasi_incl_ppn = total, dpp = floor(total / (1 + ppn_rate)), ppn = total − dpp.
--   subtotal_gross / tax_amount / shipping_cost tidak lagi dipakai untuk ledger.
-- * Kolom wms_so_id (uuid SO di WMS, nullable) di ledger dan di get_incentive_sales_view.
-- * Tabel tarif: < 50% = 0%, 50% – < 70% = 0,2%, lainnya tetap.
-- * Tidak ada program Kejar Kuartal: insentif dihitung per bulan, tidak ditebus di akhir kuartal.

ALTER TABLE public.incentive_so_events ADD COLUMN wms_so_id uuid;
CREATE INDEX idx_incentive_so_events_wms_so_id ON public.incentive_so_events (wms_so_id);

-- Pecah total (incl PPN) menjadi DPP dan PPN. Untuk ppn_rate 0,11: dpp = floor(total ÷ 1,11).
CREATE OR REPLACE FUNCTION public.incentive_split_total(_total numeric, _ppn_rate numeric, OUT dpp numeric, OUT ppn numeric)
LANGUAGE sql IMMUTABLE
AS $$ SELECT floor(_total / (1 + _ppn_rate)), _total - floor(_total / (1 + _ppn_rate)) $$;

-- Total SO dari payload WMS: total_value (grand total incl PPN & ongkir), fallback grand_total.
CREATE OR REPLACE FUNCTION public.incentive_total_from_payload(_p jsonb)
RETURNS numeric
LANGUAGE sql IMMUTABLE
AS $$
  SELECT COALESCE(
    CASE WHEN jsonb_typeof(_p->'total_value') = 'number' THEN (_p->>'total_value')::numeric END,
    CASE WHEN jsonb_typeof(_p->'grand_total') = 'number' THEN (_p->>'grand_total')::numeric END)
$$;

CREATE OR REPLACE FUNCTION public.incentive_uuid_or_null(_v text)
RETURNS uuid
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN _v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN _v::uuid END $$;

DROP FUNCTION public.incentive_backfill_from_wms_log(date);
DROP FUNCTION public.incentive_record_so_approved(text, uuid, numeric, numeric, boolean, timestamptz, text, text);
DROP FUNCTION public.incentive_record_so_adjustment(text, numeric, numeric, timestamptz, text, text);
DROP FUNCTION public.incentive_dpp_from_payload(jsonb);

CREATE FUNCTION public.incentive_record_so_approved(
  _so_number text,
  _deal_id uuid,
  _total_incl_ppn numeric,
  _has_customer_po boolean DEFAULT false,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL,
  _wms_so_id uuid DEFAULT NULL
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
  _split record;
  _id uuid;
BEGIN
  IF _so_number IS NULL OR btrim(_so_number) = '' THEN
    RETURN jsonb_build_object('status','invalid','reason','so_number kosong');
  END IF;
  IF _total_incl_ppn IS NULL THEN
    RETURN jsonb_build_object('status','invalid','reason','total SO kosong');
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
  SELECT * INTO _split FROM public.incentive_split_total(_total_incl_ppn, _scheme.ppn_rate);

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, wms_so_id, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_scheme.id, 'approved', _so_number, _wms_so_id, _deal_id, _sales_id, _segment, _split.dpp, _split.ppn, 0,
     COALESCE(_has_customer_po, false), _at, '', _source,
     CASE WHEN _event_at IS NULL THEN concat_ws('; ', 'approved_at tidak dikirim', _reason) ELSE _reason END)
  ON CONFLICT (so_number) WHERE event_type = 'approved' DO NOTHING
  RETURNING id INTO _id;

  IF _id IS NULL THEN
    RETURN jsonb_build_object('status','duplicate');
  END IF;
  RETURN jsonb_build_object('status','inserted','event_id',_id,'scheme_code',_scheme.code,
    'period',public.incentive_period_of(_at),'dpp',_split.dpp,'ppn',_split.ppn);
END;
$$;

-- Perubahan nilai SO: total baru → selisih DPP & PPN terhadap nilai bersih saat ini, di bulan berjalan.
CREATE FUNCTION public.incentive_record_so_adjustment(
  _so_number text,
  _new_total_incl_ppn numeric,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL,
  _wms_so_id uuid DEFAULT NULL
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
  _split record;
  _id uuid;
BEGIN
  SELECT * INTO _base FROM public.incentive_so_events WHERE so_number = _so_number AND event_type = 'approved';
  IF _base.id IS NULL THEN
    RETURN jsonb_build_object('status','not_in_ledger');
  END IF;
  SELECT ppn_rate INTO _rate FROM public.incentive_schemes WHERE id = _base.scheme_id;
  SELECT COALESCE(sum(dpp),0), COALESCE(sum(ppn),0) INTO _net_dpp, _net_ppn
    FROM public.incentive_so_events WHERE so_number = _so_number;
  SELECT * INTO _split FROM public.incentive_split_total(_new_total_incl_ppn, _rate);
  IF _split.dpp - _net_dpp = 0 AND _split.ppn - _net_ppn = 0 THEN
    RETURN jsonb_build_object('status','no_change');
  END IF;

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, wms_so_id, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_base.scheme_id, 'adjustment', _so_number, COALESCE(_wms_so_id, _base.wms_so_id), _base.deal_id, _base.sales_id,
     _base.segment, _split.dpp - _net_dpp, _split.ppn - _net_ppn, 0, _base.has_customer_po,
     COALESCE(_event_at, now()), '', _source, _reason)
  RETURNING id INTO _id;
  RETURN jsonb_build_object('status','inserted','event_id',_id,
    'delta_dpp',_split.dpp - _net_dpp,'delta_ppn',_split.ppn - _net_ppn);
END;
$$;

-- Pembatalan: sama seperti sebelumnya, kini membawa wms_so_id dari event approved.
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
    (scheme_id, event_type, so_number, wms_so_id, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_base.scheme_id, 'cancel', _so_number, _base.wms_so_id, _base.deal_id, _base.sales_id, _base.segment,
     -_net_dpp, -_net_ppn, 0, _base.has_customer_po, COALESCE(_event_at, now()), '', _source, _reason)
  RETURNING id INTO _id;
  RETURN jsonb_build_object('status','inserted','event_id',_id);
END;
$$;

-- Backfill: sama seperti sebelumnya (hanya SO yang belum ada di ledger, diputar kronologis), dengan dasar total SO.
CREATE FUNCTION public.incentive_backfill_from_wms_log(_from date DEFAULT DATE '2027-01-01')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _so text;
  _log record;
  _deal_id uuid;
  _total numeric;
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
      _total := public.incentive_total_from_payload(_log.payload);
      IF _log.event_type = 'so_approved' THEN
        IF _log.created_at < _from_ts THEN CONTINUE; END IF;
        SELECT id INTO _deal_id FROM public.deals WHERE reference_number = _log.reference_number;
        IF _deal_id IS NULL OR _total IS NULL THEN _skipped := _skipped + 1; CONTINUE; END IF;
        _res := public.incentive_record_so_approved(
          _so, _deal_id, _total,
          length(btrim(COALESCE(_log.payload->>'customer_po',''))) > 0,
          COALESCE(NULLIF(_log.payload->>'approved_at','')::timestamptz, _log.created_at),
          'backfill', 'backfill dari wms_sync_log ' || _log.id,
          public.incentive_uuid_or_null(_log.payload->>'wms_so_id'));
        IF _res->>'status' = 'inserted' THEN _approved := _approved + 1; ELSE _skipped := _skipped + 1; END IF;
      ELSIF _log.event_type = 'so_updated' THEN
        IF _total IS NULL THEN CONTINUE; END IF;
        _res := public.incentive_record_so_adjustment(_so, _total, _log.created_at, 'backfill',
          'backfill dari wms_sync_log ' || _log.id, public.incentive_uuid_or_null(_log.payload->>'wms_so_id'));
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

REVOKE ALL ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, boolean, timestamptz, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_record_so_adjustment(text, numeric, timestamptz, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, boolean, timestamptz, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_adjustment(text, numeric, timestamptz, text, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.incentive_backfill_from_wms_log(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.incentive_backfill_from_wms_log(date) TO authenticated, service_role;

-- Tabel tarif baru (hanya skema 2027 yang masih draft; penjaga konfigurasi menolak bila sudah aktif).
UPDATE public.incentive_rate_tiers t SET rate = 0
  FROM public.incentive_schemes s
 WHERE s.id = t.scheme_id AND s.code IN ('B2G-2027','B2B-2027') AND t.min_achievement = 0;
INSERT INTO public.incentive_rate_tiers (scheme_id, min_achievement, rate)
SELECT s.id, 0.50, 0.002 FROM public.incentive_schemes s
 WHERE s.code IN ('B2G-2027','B2B-2027')
ON CONFLICT (scheme_id, min_achievement) DO UPDATE SET rate = EXCLUDED.rate;

-- Sales view: tambah wms_so_id per SO & penyesuaian (tetap tanpa data sensitif).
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
  _approvals jsonb;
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
             'is_me', pt.user_id = auth.uid(), 'gross_amount', r.gross_amount, 'amount', r.final_amount, 'eligible', r.eligible,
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
             'is_me', pt.user_id = auth.uid(), 'gross_amount', floor(c.sales_team_amount * pt.share_in_team),
             'amount', floor(c.sales_team_amount * pt.share_in_team),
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
           'so_number', e.so_number, 'wms_so_id', e.wms_so_id, 'customer', a.name, 'sales_name', sp.full_name, 'approved_at', e.event_at,
           'dpp', e.dpp, 'ppn', e.ppn, 'realisasi_incl_ppn', e.realisasi_incl_ppn, 'has_customer_po', e.has_customer_po,
           'original_period', e.original_period) ORDER BY e.event_at), '[]'::jsonb)
    INTO _sos
    FROM public.incentive_so_events e
    LEFT JOIN public.deals d ON d.id = e.deal_id
    LEFT JOIN public.accounts a ON a.id = d.account_id
    LEFT JOIN public.profiles sp ON sp.user_id = e.sales_id
   WHERE e.scheme_id = _scheme_id AND e.period = _period AND e.event_type = 'approved';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'so_number', e.so_number, 'wms_so_id', e.wms_so_id, 'customer', a.name, 'sales_name', sp.full_name, 'event_type', e.event_type,
           'event_at', e.event_at, 'dpp', e.dpp, 'ppn', e.ppn, 'realisasi_incl_ppn', e.realisasi_incl_ppn,
           'has_customer_po', e.has_customer_po, 'reason', e.reason) ORDER BY e.event_at), '[]'::jsonb)
    INTO _adj
    FROM public.incentive_so_events e
    LEFT JOIN public.deals d ON d.id = e.deal_id
    LEFT JOIN public.accounts a ON a.id = d.account_id
    LEFT JOIN public.profiles sp ON sp.user_id = e.sales_id
   WHERE e.scheme_id = _scheme_id AND e.period = _period AND e.event_type <> 'approved';

  -- Riwayat persetujuan untuk kotak tanda tangan (nama + waktu).
  SELECT jsonb_build_object(
           'locked', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.locked_by), 'at', p.locked_at),
           'submitted', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.submitted_by), 'at', p.submitted_at),
           'verified', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.verified_by), 'at', p.verified_at),
           'hr_checked', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.hr_checked_by), 'at', p.hr_checked_at),
           'approved', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.approved_by), 'at', p.approved_at),
           'paid', jsonb_build_object('name', (SELECT full_name FROM public.profiles WHERE user_id = p.paid_by), 'at', p.paid_at))
    INTO _approvals;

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
    'approvals', _approvals,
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
