
-- 1. Remove deals from realtime publication (no client code subscribes; prevents bypassing RLS via broadcast)
ALTER PUBLICATION supabase_realtime DROP TABLE public.deals;

-- 2. Lock down SECURITY DEFINER functions: revoke from PUBLIC and anon; keep authenticated only where needed.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef = true
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon;', r.proname, r.args);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role;', r.proname, r.args);
  END LOOP;
END $$;

-- 3. Trigger functions don't need EXECUTE for any client role; revoke explicitly.
REVOKE EXECUTE ON FUNCTION
  public.audit_log_trigger(),
  public.handle_new_user(),
  public.auto_link_invoice_to_deal(),
  public.auto_link_orphan_invoices_on_deal_insert(),
  public.autofill_invoice_gross_profit(),
  public.cleanup_invoices_on_deal_stage_change(),
  public.guard_profile_self_update(),
  public.guard_user_roles_self_demotion(),
  public.set_deal_reference_number(),
  public.sync_deal_products_on_category_update(),
  public.sync_deal_products_on_product_update(),
  public.update_updated_at_column()
FROM PUBLIC, anon, authenticated;
