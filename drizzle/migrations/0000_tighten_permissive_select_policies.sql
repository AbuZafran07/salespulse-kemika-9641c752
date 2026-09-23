-- Helper: caller must be an active, provisioned user of this workspace
CREATE OR REPLACE FUNCTION public.is_active_app_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.is_active = true
  )
$$;

REVOKE EXECUTE ON FUNCTION public.is_active_app_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_app_user() TO authenticated, service_role;

-- Reference / master data: replace USING (true) with an active-user predicate
DROP POLICY IF EXISTS "Authenticated can read positions" ON public.positions;
CREATE POLICY "Active users can read positions"
ON public.positions FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read units" ON public.units;
CREATE POLICY "Active users can read units"
ON public.units FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read categories" ON public.product_categories;
CREATE POLICY "Active users can read categories"
ON public.product_categories FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read products" ON public.products;
CREATE POLICY "Active users can read products"
ON public.products FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read product_sales" ON public.product_sales;
CREATE POLICY "Active users can read product_sales"
ON public.product_sales FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read kpi_master" ON public.kpi_master;
CREATE POLICY "Active users can read kpi_master"
ON public.kpi_master FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read kpi_definitions" ON public.kpi_definitions;
CREATE POLICY "Active users can read kpi_definitions"
ON public.kpi_definitions FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read kpi_templates" ON public.kpi_templates;
CREATE POLICY "Active users can read kpi_templates"
ON public.kpi_templates FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Authenticated can read kpi_template_items" ON public.kpi_template_items;
CREATE POLICY "Active users can read kpi_template_items"
ON public.kpi_template_items FOR SELECT TO authenticated
USING (public.is_active_app_user());

DROP POLICY IF EXISTS "Quotation templates readable by authenticated" ON public.quotation_templates;
CREATE POLICY "Active users can read quotation templates"
ON public.quotation_templates FOR SELECT TO authenticated
USING (public.is_active_app_user());

-- Storage: avatars readable by the owner, by admins, or by active users for
-- avatars that belong to an active teammate profile
DROP POLICY IF EXISTS "Authenticated users can read avatars" ON storage.objects;
CREATE POLICY "Avatar reads scoped to owner or active teammates"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'avatars'
  AND (
    owner_id = (SELECT auth.uid()::text)
    OR public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
    OR (
      public.is_active_app_user()
      AND EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.is_active = true
          AND p.avatar_url IS NOT NULL
          AND p.avatar_url LIKE '%' || storage.objects.name || '%'
      )
    )
  )
);
