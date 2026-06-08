
-- 1) Fix kpi_submissions SELECT policy to include supervisor scope
DROP POLICY IF EXISTS "Supervisors can read team submissions" ON public.kpi_submissions;
CREATE POLICY "Supervisors can read team submissions"
ON public.kpi_submissions
FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  OR public.is_supervisor_of(auth.uid(), user_id)
  OR public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
);

-- 2) Restrict 'online-users' realtime topic to admins only
DROP POLICY IF EXISTS "Scoped realtime channel access" ON realtime.messages;
CREATE POLICY "Scoped realtime channel access"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  (
    realtime.topic() LIKE 'user-notifications:%'
    AND realtime.topic() = ('user-notifications:' || (auth.uid())::text)
  )
  OR (
    realtime.topic() = ANY (ARRAY['deletion-requests-count'::text, 'pending-approvals'::text, 'live-activities'::text, 'online-users'::text])
    AND public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
  )
);
