-- Tighten accounts write policies: only super_admin / admin can insert/update/delete
DROP POLICY IF EXISTS "Users can insert own accounts" ON public.accounts;
DROP POLICY IF EXISTS "Users can update own accounts" ON public.accounts;
DROP POLICY IF EXISTS "Users can delete own or admin accounts" ON public.accounts;

CREATE POLICY "Admins can insert accounts"
ON public.accounts
FOR INSERT
TO authenticated
WITH CHECK (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
);

CREATE POLICY "Admins can update accounts"
ON public.accounts
FOR UPDATE
TO authenticated
USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
)
WITH CHECK (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
);

CREATE POLICY "Admins can delete accounts"
ON public.accounts
FOR DELETE
TO authenticated
USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
);
