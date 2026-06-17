
-- 1. Add flag column
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS accounts_editor boolean NOT NULL DEFAULT false;

-- 2. Helper function: can the user manage accounts?
CREATE OR REPLACE FUNCTION public.can_manage_accounts(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.get_user_system_role(_user_id) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE user_id = _user_id AND accounts_editor = true
    )
$$;

-- 3. Replace accounts RLS policies to include the flag
DROP POLICY IF EXISTS "Admins can manage accounts" ON public.accounts;
DROP POLICY IF EXISTS "Admins can insert accounts" ON public.accounts;
DROP POLICY IF EXISTS "Admins can update accounts" ON public.accounts;
DROP POLICY IF EXISTS "Admins can delete accounts" ON public.accounts;

CREATE POLICY "Account editors can insert accounts"
ON public.accounts FOR INSERT TO authenticated
WITH CHECK (public.can_manage_accounts(auth.uid()));

CREATE POLICY "Account editors can update accounts"
ON public.accounts FOR UPDATE TO authenticated
USING (public.can_manage_accounts(auth.uid()))
WITH CHECK (public.can_manage_accounts(auth.uid()));

CREATE POLICY "Account editors can delete accounts"
ON public.accounts FOR DELETE TO authenticated
USING (public.can_manage_accounts(auth.uid()));

-- 4. Trigger: only super_admin may change accounts_editor flag
CREATE OR REPLACE FUNCTION public.guard_accounts_editor_flag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.accounts_editor IS DISTINCT FROM OLD.accounts_editor THEN
    IF public.get_user_system_role(auth.uid()) <> 'super_admin'::system_role THEN
      RAISE EXCEPTION 'Only Super Admin can change the accounts_editor flag.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'INSERT' AND COALESCE(NEW.accounts_editor, false) = true THEN
    IF public.get_user_system_role(auth.uid()) <> 'super_admin'::system_role THEN
      NEW.accounts_editor := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_accounts_editor_flag ON public.profiles;
CREATE TRIGGER trg_guard_accounts_editor_flag
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_accounts_editor_flag();
