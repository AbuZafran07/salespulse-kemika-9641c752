
-- ============ Quotation Templates ============
CREATE TABLE public.quotation_templates (
  id text PRIMARY KEY DEFAULT 'default',
  company_name text NOT NULL DEFAULT 'KEMIKA',
  company_address text DEFAULT '',
  company_phone text DEFAULT '',
  company_email text DEFAULT '',
  company_website text DEFAULT '',
  logo_url text,
  number_format text NOT NULL DEFAULT 'QTN/YYYYMMDD.NNN',
  footer_text text DEFAULT 'Terima kasih atas kepercayaan Anda.',
  default_terms_conditions text DEFAULT '',
  default_tax_percent numeric NOT NULL DEFAULT 11,
  default_validity_days integer NOT NULL DEFAULT 30,
  bank_info text DEFAULT '',
  signature_name text DEFAULT '',
  signature_title text DEFAULT 'Sales Representative',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotation_templates TO authenticated;
GRANT ALL ON public.quotation_templates TO service_role;

ALTER TABLE public.quotation_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Quotation templates readable by authenticated"
  ON public.quotation_templates FOR SELECT TO authenticated USING (true);

CREATE POLICY "Only admins can insert quotation templates"
  ON public.quotation_templates FOR INSERT TO authenticated
  WITH CHECK (public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role]));

CREATE POLICY "Only admins can update quotation templates"
  ON public.quotation_templates FOR UPDATE TO authenticated
  USING (public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role]))
  WITH CHECK (public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role]));

CREATE POLICY "Only admins can delete quotation templates"
  ON public.quotation_templates FOR DELETE TO authenticated
  USING (public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role]));

CREATE TRIGGER trg_quotation_templates_updated_at
  BEFORE UPDATE ON public.quotation_templates
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.quotation_templates (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

-- ============ Update generate_quotation_number to use template format ============
CREATE OR REPLACE FUNCTION public.generate_quotation_number(_date date DEFAULT CURRENT_DATE)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _fmt text;
  _prefix_pattern text;
  _prefix text;
  _last text;
  _seq int := 0;
  _tail text;
  _pad int;
BEGIN
  SELECT number_format INTO _fmt FROM public.quotation_templates WHERE id = 'default';
  IF _fmt IS NULL OR _fmt = '' THEN
    _fmt := 'QTN/YYYYMMDD.NNN';
  END IF;

  -- Substitute date placeholders
  _fmt := replace(_fmt, 'YYYYMMDD', to_char(_date, 'YYYYMMDD'));
  _fmt := replace(_fmt, 'YYYY', to_char(_date, 'YYYY'));
  _fmt := replace(_fmt, 'MM', to_char(_date, 'MM'));
  _fmt := replace(_fmt, 'DD', to_char(_date, 'DD'));

  -- Detect sequence padding (count consecutive N chars)
  _pad := length((regexp_match(_fmt, 'N+'))[1]);
  IF _pad IS NULL OR _pad = 0 THEN
    _pad := 3;
    _fmt := _fmt || 'NNN';
  END IF;

  -- Prefix is everything before the N-sequence
  _prefix := split_part(_fmt, repeat('N', _pad), 1);
  _prefix_pattern := _prefix || '%';

  SELECT quotation_number INTO _last
  FROM public.quotations
  WHERE quotation_number LIKE _prefix_pattern
  ORDER BY quotation_number DESC
  LIMIT 1;

  IF _last IS NOT NULL THEN
    _tail := substring(_last from length(_prefix) + 1 for _pad);
    IF _tail ~ '^[0-9]+$' THEN
      _seq := _tail::int;
    END IF;
  END IF;

  RETURN _prefix || lpad((_seq + 1)::text, _pad, '0');
END;
$function$;

-- ============ Quotation Activity Log ============
DO $$ BEGIN
  CREATE TYPE public.quotation_action AS ENUM ('created', 'updated', 'status_changed', 'exported', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE public.quotation_activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  quotation_number text,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  user_name text,
  action public.quotation_action NOT NULL,
  from_value text,
  to_value text,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_quotation_activity_log_quotation ON public.quotation_activity_log(quotation_id, created_at DESC);

GRANT SELECT, INSERT ON public.quotation_activity_log TO authenticated;
GRANT ALL ON public.quotation_activity_log TO service_role;

ALTER TABLE public.quotation_activity_log ENABLE ROW LEVEL SECURITY;

-- SELECT: same visibility as quotations (owner + supervisor chain + admin/staff)
CREATE POLICY "View quotation activity based on quotation access"
  ON public.quotation_activity_log FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.quotations q
      WHERE q.id = quotation_activity_log.quotation_id
        AND (
          public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role, 'staff'::system_role])
          OR q.sales_id = auth.uid()
          OR public.is_supervisor_of(auth.uid(), q.sales_id)
        )
    )
  );

-- INSERT: any authenticated user acting on their own behalf
CREATE POLICY "Insert quotation activity own"
  ON public.quotation_activity_log FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() OR user_id IS NULL);

-- ============ Auto-log trigger for quotations ============
CREATE OR REPLACE FUNCTION public.log_quotation_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _uname text;
BEGIN
  SELECT full_name INTO _uname FROM public.profiles WHERE user_id = _uid LIMIT 1;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.quotation_activity_log (quotation_id, quotation_number, user_id, user_name, action, to_value, details)
    VALUES (NEW.id, NEW.quotation_number, _uid, COALESCE(_uname, 'System'), 'created', NEW.status::text,
            jsonb_build_object('title', NEW.title, 'total_amount', NEW.total_amount));
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO public.quotation_activity_log (quotation_id, quotation_number, user_id, user_name, action, from_value, to_value)
      VALUES (NEW.id, NEW.quotation_number, _uid, COALESCE(_uname, 'System'), 'status_changed', OLD.status::text, NEW.status::text);
    ELSIF NEW.total_amount IS DISTINCT FROM OLD.total_amount
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.terms_conditions IS DISTINCT FROM OLD.terms_conditions THEN
      INSERT INTO public.quotation_activity_log (quotation_id, quotation_number, user_id, user_name, action, details)
      VALUES (NEW.id, NEW.quotation_number, _uid, COALESCE(_uname, 'System'), 'updated',
              jsonb_build_object('total_amount', NEW.total_amount, 'title', NEW.title));
    END IF;
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.quotation_activity_log (quotation_id, quotation_number, user_id, user_name, action, from_value)
    VALUES (OLD.id, OLD.quotation_number, _uid, COALESCE(_uname, 'System'), 'deleted', OLD.status::text);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;

CREATE TRIGGER trg_quotations_activity_log
  AFTER INSERT OR UPDATE OR DELETE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.log_quotation_activity();
