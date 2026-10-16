-- 1. Audit trail for deals: record INSERT/UPDATE/DELETE (incl. stage changes) in audit_logs
CREATE TRIGGER audit_deals
AFTER INSERT OR UPDATE OR DELETE ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();

-- 2. Skip audit rows whose only change is the daily days_in_stage refresh (keeps audit log noise-free)
CREATE OR REPLACE FUNCTION public.audit_log_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _changed_fields text[];
  _old jsonb;
  _new jsonb;
  _record_id text;
  _key text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    _old := to_jsonb(OLD);
    _record_id := OLD.id::text;
    INSERT INTO public.audit_logs (table_name, record_id, action, old_data, changed_by, changed_at)
    VALUES (TG_TABLE_NAME, _record_id, 'DELETE', _old, auth.uid(), now());
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    _new := to_jsonb(NEW);
    _record_id := NEW.id::text;
    INSERT INTO public.audit_logs (table_name, record_id, action, new_data, changed_by, changed_at)
    VALUES (TG_TABLE_NAME, _record_id, 'INSERT', _new, auth.uid(), now());
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    _old := to_jsonb(OLD);
    _new := to_jsonb(NEW);
    _record_id := NEW.id::text;
    _changed_fields := ARRAY[]::text[];
    FOR _key IN SELECT jsonb_object_keys(_new)
    LOOP
      IF _old->_key IS DISTINCT FROM _new->_key THEN
        _changed_fields := _changed_fields || _key;
      END IF;
    END LOOP;
    -- Only log if something actually changed (ignore updated_at-only and days_in_stage-only changes)
    IF array_length(_changed_fields, 1) > 0
       AND NOT (_changed_fields = ARRAY['days_in_stage']::text[])
    THEN
      INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, changed_fields, changed_by, changed_at)
      VALUES (TG_TABLE_NAME, _record_id, 'UPDATE', _old, _new, _changed_fields, auth.uid(), now());
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$function$;

-- 3. Track when the current stage started; backfill from updated_at (best available approximation)
ALTER TABLE public.deals ADD COLUMN stage_changed_at timestamp with time zone;
UPDATE public.deals SET stage_changed_at = COALESCE(updated_at, created_at);
COMMENT ON COLUMN public.deals.stage_changed_at IS 'Timestamp of the last stage change; basis for days_in_stage. Backfilled from updated_at.';

-- 4. Keep stage_changed_at and days_in_stage correct on every deal update
CREATE OR REPLACE FUNCTION public.track_deal_stage_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    NEW.stage_changed_at := now();
    NEW.days_in_stage := 0;
  ELSE
    NEW.days_in_stage := GREATEST(CURRENT_DATE - COALESCE(NEW.stage_changed_at, NEW.created_at)::date, 0);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_track_deal_stage_change
BEFORE UPDATE ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.track_deal_stage_change();

-- 5. Daily refresh (01:00 WIB = 18:00 UTC) so untouched deals also age
CREATE OR REPLACE FUNCTION public.refresh_deal_days_in_stage()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _count integer;
BEGIN
  UPDATE public.deals
  SET days_in_stage = GREATEST(CURRENT_DATE - COALESCE(stage_changed_at, created_at)::date, 0)
  WHERE days_in_stage IS DISTINCT FROM GREATEST(CURRENT_DATE - COALESCE(stage_changed_at, created_at)::date, 0);
  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_deal_days_in_stage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_deal_days_in_stage() TO service_role;

SELECT cron.schedule('refresh-deal-days-in-stage', '0 18 * * *', $$SELECT public.refresh_deal_days_in_stage()$$);