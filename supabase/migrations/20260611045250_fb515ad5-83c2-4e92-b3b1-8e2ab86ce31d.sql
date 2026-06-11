DROP POLICY IF EXISTS "Users can read authorized accounts" ON public.accounts;
CREATE POLICY "Authenticated users can read all accounts"
ON public.accounts
FOR SELECT
TO authenticated
USING (true);