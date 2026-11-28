-- Modul Insentif — tahap 4: data untuk ekspor dokumen + pencatatan ekspor.
-- * get_incentive_sales_view: tambah bruto per orang, PPN & nama sales per SO, dan riwayat
--   persetujuan (nama + waktu) untuk kotak tanda tangan. Tetap tanpa dana, atap, tarif asli,
--   porsi, maupun data Warehouse.
-- * incentive_export_log + log_incentive_export(): setiap ekspor dicatat ke download_history dan,
--   lewat audit trigger yang sudah ada, ke audit_logs.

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
           'so_number', e.so_number, 'customer', a.name, 'sales_name', sp.full_name, 'approved_at', e.event_at,
           'dpp', e.dpp, 'ppn', e.ppn, 'realisasi_incl_ppn', e.realisasi_incl_ppn, 'has_customer_po', e.has_customer_po,
           'original_period', e.original_period) ORDER BY e.event_at), '[]'::jsonb)
    INTO _sos
    FROM public.incentive_so_events e
    LEFT JOIN public.deals d ON d.id = e.deal_id
    LEFT JOIN public.accounts a ON a.id = d.account_id
    LEFT JOIN public.profiles sp ON sp.user_id = e.sales_id
   WHERE e.scheme_id = _scheme_id AND e.period = _period AND e.event_type = 'approved';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'so_number', e.so_number, 'customer', a.name, 'sales_name', sp.full_name, 'event_type', e.event_type,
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

CREATE TABLE public.incentive_export_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  scheme_id uuid REFERENCES public.incentive_schemes(id) ON DELETE SET NULL,
  scheme_code text,
  period text,
  doc_type text NOT NULL CHECK (doc_type IN ('submission_form','so_report','warehouse_kpi')),
  variant text NOT NULL DEFAULT 'standard' CHECK (variant IN ('standard','full')),
  file_format text NOT NULL CHECK (file_format IN ('pdf','xlsx')),
  file_name text NOT NULL,
  record_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_incentive_export_log_scheme_period ON public.incentive_export_log (scheme_id, period);
ALTER TABLE public.incentive_export_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Super admin read export log" ON public.incentive_export_log
  FOR SELECT TO authenticated USING (public.incentive_is_super_admin());
CREATE TRIGGER audit_incentive_export_log AFTER INSERT OR UPDATE OR DELETE ON public.incentive_export_log
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();

-- Ekspor hanya dicatat, isinya tidak disimpan (file_url kosong): admin non-super bisa membaca
-- download_history semua user, jadi tautan berkas Versi Lengkap tidak boleh ada di sana.
CREATE OR REPLACE FUNCTION public.log_incentive_export(
  _doc_type text, _scheme_id uuid, _period text, _variant text, _file_format text, _file_name text,
  _record_count integer DEFAULT 0)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _code text;
  _id uuid;
  _label text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Harus login' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (public.incentive_is_super_admin() OR public.incentive_has_perm(_scheme_id, 'view')) THEN
    RAISE EXCEPTION 'Tidak punya akses ke skema ini' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (_variant = 'full' OR _doc_type = 'warehouse_kpi') AND NOT public.incentive_is_super_admin() THEN
    RAISE EXCEPTION 'Dokumen ini hanya untuk super_admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT code INTO _code FROM public.incentive_schemes WHERE id = _scheme_id;

  INSERT INTO public.incentive_export_log (user_id, scheme_id, scheme_code, period, doc_type, variant,
    file_format, file_name, record_count)
  VALUES (auth.uid(), _scheme_id, _code, _period, _doc_type, COALESCE(_variant, 'standard'), _file_format,
    _file_name, COALESCE(_record_count, 0))
  RETURNING id INTO _id;

  _label := CASE _doc_type
    WHEN 'submission_form' THEN 'Formulir Pengajuan Insentif' || CASE WHEN _variant = 'full' THEN ' (Versi Lengkap)' ELSE '' END
    WHEN 'so_report' THEN 'Laporan SO Insentif'
    ELSE 'Laporan KPI Warehouse' END;
  INSERT INTO public.download_history (user_id, report_type, report_name, file_format, file_name, filters, record_count)
  VALUES (auth.uid(), 'incentive_' || _doc_type, _label || ' ' || COALESCE(_code, '') || ' ' || COALESCE(_period, ''),
    _file_format, _file_name,
    jsonb_build_object('scheme_code', _code, 'period', _period, 'variant', COALESCE(_variant, 'standard')),
    COALESCE(_record_count, 0));
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.log_incentive_export(text, uuid, text, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_incentive_export(text, uuid, text, text, text, text, integer) TO authenticated;
