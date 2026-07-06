
-- 1) Revoke public/anon EXECUTE from SECURITY DEFINER functions that shouldn't be callable anonymously
REVOKE EXECUTE ON FUNCTION public.can_manage_accounts(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.guard_accounts_editor_flag() FROM PUBLIC, anon;

-- 2) Tighten accounts SELECT policy: remove USING(true) and scope to admin/staff/owner/supervisor/deal-participant
DROP POLICY IF EXISTS "Authenticated users can read all accounts" ON public.accounts;

CREATE POLICY "Accounts visible per RBAC scope"
ON public.accounts
FOR SELECT
TO authenticated
USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role, 'staff'::system_role])
  OR sales_id = auth.uid()
  OR public.is_supervisor_of(auth.uid(), sales_id)
  OR EXISTS (
    SELECT 1 FROM public.deals d
    WHERE d.account_id = accounts.id AND d.sales_id = auth.uid()
  )
);
