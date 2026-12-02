-- Modul Insentif — dasar insentif = total SO dikurangi PPN aktual (Prompt H2).
-- * realisasi_incl_ppn = total SO (total_value, incl PPN & ongkir) — tidak berubah.
-- * Jika payload membawa tax_amount (angka ≥ 0 dan ≤ total): ppn = tax_amount (dibulatkan ke rupiah),
--   dpp = total − ppn. SO tanpa PPN (tax_amount 0) tidak lagi dipotong ÷1,11.
-- * Jika tax_amount tidak ada / tidak valid: aturan lama dpp = floor(total ÷ 1,11), ppn = total − dpp,
--   dan reason ledger diberi catatan "PPN aktual tidak dikirim, memakai ÷1,11".
-- * Koreksi (wms-so-updated) memakai aturan yang sama untuk nilai baru; selisih dihitung terhadap
--   nilai bersih di ledger.

CREATE OR REPLACE FUNCTION public.incentive_split_total_actual(
  _total numeric, _tax_amount numeric, _ppn_rate numeric,
  OUT dpp numeric, OUT ppn numeric, OUT used_actual boolean)
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE WHEN ok THEN _total - round(_tax_amount) ELSE floor(_total / (1 + _ppn_rate)) END,
         CASE WHEN ok THEN round(_tax_amount) ELSE _total - floor(_total / (1 + _ppn_rate)) END,
         ok
    FROM (SELECT _tax_amount IS NOT NULL AND round(_tax_amount) >= 0 AND round(_tax_amount) <= _total AS ok) v
$$;

-- tax_amount dari payload WMS (PPN aktual = grand_total − total_amount − shipping_cost).
CREATE OR REPLACE FUNCTION public.incentive_tax_from_payload(_p jsonb)
RETURNS numeric
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN jsonb_typeof(_p->'tax_amount') = 'number' THEN (_p->>'tax_amount')::numeric END $$;

DROP FUNCTION public.incentive_backfill_from_wms_log(date);
DROP FUNCTION public.incentive_record_so_approved(text, uuid, numeric, boolean, timestamptz, text, text, uuid);
DROP FUNCTION public.incentive_record_so_adjustment(text, numeric, timestamptz, text, text, uuid);

CREATE FUNCTION public.incentive_record_so_approved(
  _so_number text,
  _deal_id uuid,
  _total_incl_ppn numeric,
  _has_customer_po boolean DEFAULT false,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL,
  _wms_so_id uuid DEFAULT NULL,
  _tax_amount numeric DEFAULT NULL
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
  SELECT * INTO _split FROM public.incentive_split_total_actual(_total_incl_ppn, _tax_amount, _scheme.ppn_rate);

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, wms_so_id, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_scheme.id, 'approved', _so_number, _wms_so_id, _deal_id, _sales_id, _segment, _split.dpp, _split.ppn, 0,
     COALESCE(_has_customer_po, false), _at, '', _source,
     NULLIF(concat_ws('; ', CASE WHEN _event_at IS NULL THEN 'approved_at tidak dikirim' END,
       CASE WHEN NOT _split.used_actual THEN 'PPN aktual tidak dikirim, memakai ÷1,11' END, _reason), ''))
  ON CONFLICT (so_number) WHERE event_type = 'approved' DO NOTHING
  RETURNING id INTO _id;

  IF _id IS NULL THEN
    RETURN jsonb_build_object('status','duplicate');
  END IF;
  RETURN jsonb_build_object('status','inserted','event_id',_id,'scheme_code',_scheme.code,
    'period',public.incentive_period_of(_at),'dpp',_split.dpp,'ppn',_split.ppn);
END;
$$;

CREATE FUNCTION public.incentive_record_so_adjustment(
  _so_number text,
  _new_total_incl_ppn numeric,
  _event_at timestamptz DEFAULT NULL,
  _source text DEFAULT 'webhook',
  _reason text DEFAULT NULL,
  _wms_so_id uuid DEFAULT NULL,
  _new_tax_amount numeric DEFAULT NULL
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
  SELECT * INTO _split FROM public.incentive_split_total_actual(_new_total_incl_ppn, _new_tax_amount, _rate);
  IF _split.dpp - _net_dpp = 0 AND _split.ppn - _net_ppn = 0 THEN
    RETURN jsonb_build_object('status','no_change');
  END IF;

  INSERT INTO public.incentive_so_events
    (scheme_id, event_type, so_number, wms_so_id, deal_id, sales_id, segment, dpp, ppn, realisasi_incl_ppn,
     has_customer_po, event_at, period, source, reason)
  VALUES
    (_base.scheme_id, 'adjustment', _so_number, COALESCE(_wms_so_id, _base.wms_so_id), _base.deal_id, _base.sales_id,
     _base.segment, _split.dpp - _net_dpp, _split.ppn - _net_ppn, 0, _base.has_customer_po,
     COALESCE(_event_at, now()), '', _source,
     NULLIF(concat_ws('; ', _reason, CASE WHEN NOT _split.used_actual THEN 'PPN aktual tidak dikirim, memakai ÷1,11' END), ''))
  RETURNING id INTO _id;
  RETURN jsonb_build_object('status','inserted','event_id',_id,
    'delta_dpp',_split.dpp - _net_dpp,'delta_ppn',_split.ppn - _net_ppn);
END;
$$;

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
          public.incentive_uuid_or_null(_log.payload->>'wms_so_id'),
          public.incentive_tax_from_payload(_log.payload));
        IF _res->>'status' = 'inserted' THEN _approved := _approved + 1; ELSE _skipped := _skipped + 1; END IF;
      ELSIF _log.event_type = 'so_updated' THEN
        IF _total IS NULL THEN CONTINUE; END IF;
        _res := public.incentive_record_so_adjustment(_so, _total, _log.created_at, 'backfill',
          'backfill dari wms_sync_log ' || _log.id, public.incentive_uuid_or_null(_log.payload->>'wms_so_id'),
          public.incentive_tax_from_payload(_log.payload));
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

REVOKE ALL ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, boolean, timestamptz, text, text, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.incentive_record_so_adjustment(text, numeric, timestamptz, text, text, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_approved(text, uuid, numeric, boolean, timestamptz, text, text, uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.incentive_record_so_adjustment(text, numeric, timestamptz, text, text, uuid, numeric) TO service_role;
REVOKE ALL ON FUNCTION public.incentive_backfill_from_wms_log(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.incentive_backfill_from_wms_log(date) TO authenticated, service_role;
