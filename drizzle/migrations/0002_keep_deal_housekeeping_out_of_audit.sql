-- Preserve business timestamps for deal housekeeping; all other tables retain existing behavior.
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'deals'
     AND (to_jsonb(NEW) - 'days_in_stage' - 'updated_at')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'days_in_stage' - 'updated_at') THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- Keep real deal edits, INSERTs and DELETEs audited, but skip housekeeping/no-op UPDATEs.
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
    -- Ignore only deal maintenance; do not suppress business edits on any table.
    IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'deals'
       AND (_new - 'days_in_stage' - 'updated_at')
           IS NOT DISTINCT FROM (_old - 'days_in_stage' - 'updated_at') THEN
      RETURN NEW;
    END IF;
    _record_id := NEW.id::text;
    _changed_fields := ARRAY[]::text[];
    FOR _key IN SELECT jsonb_object_keys(_new)
    LOOP
      IF _old->_key IS DISTINCT FROM _new->_key THEN
        _changed_fields := _changed_fields || _key;
      END IF;
    END LOOP;
    IF array_length(_changed_fields, 1) > 0
       AND NOT (_changed_fields = ARRAY['days_in_stage']::text[]) THEN
      INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, changed_fields, changed_by, changed_at)
      VALUES (TG_TABLE_NAME, _record_id, 'UPDATE', _old, _new, _changed_fields, auth.uid(), now());
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$function$;

-- No refresh invocation, bulk UPDATE, timestamp repair, or historical audit deletion here.