
-- Enum status quotation
CREATE TYPE public.quotation_status AS ENUM ('draft', 'sent', 'accepted', 'rejected', 'expired');

-- Table quotations
CREATE TABLE public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_number text UNIQUE NOT NULL,
  quotation_date date NOT NULL DEFAULT CURRENT_DATE,
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  account_id uuid REFERENCES public.accounts(id) ON DELETE RESTRICT,
  sales_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'Surat Penawaran',
  valid_until date,
  currency text NOT NULL DEFAULT 'IDR',
  tax_percent numeric NOT NULL DEFAULT 11,
  discount_percent numeric NOT NULL DEFAULT 0,
  subtotal numeric NOT NULL DEFAULT 0,
  discount_amount numeric NOT NULL DEFAULT 0,
  tax_amount numeric NOT NULL DEFAULT 0,
  total_amount numeric NOT NULL DEFAULT 0,
  pic_name text,
  pic_email text,
  pic_contact text,
  notes text,
  terms_conditions text,
  status public.quotation_status NOT NULL DEFAULT 'draft',
  sent_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_quotations_sales_id ON public.quotations(sales_id);
CREATE INDEX idx_quotations_account_id ON public.quotations(account_id);
CREATE INDEX idx_quotations_deal_id ON public.quotations(deal_id);
CREATE INDEX idx_quotations_status ON public.quotations(status);
CREATE INDEX idx_quotations_date ON public.quotations(quotation_date DESC);

-- Table quotation_items
CREATE TABLE public.quotation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  category text,
  unit text NOT NULL DEFAULT 'pcs',
  qty numeric NOT NULL DEFAULT 1,
  price_per_unit numeric NOT NULL DEFAULT 0,
  discount_percent numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL DEFAULT 0,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_quotation_items_quotation_id ON public.quotation_items(quotation_id);

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotations TO authenticated;
GRANT ALL ON public.quotations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotation_items TO authenticated;
GRANT ALL ON public.quotation_items TO service_role;

-- RLS
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotation_items ENABLE ROW LEVEL SECURITY;

-- SELECT: admin/staff all; sales own + supervised
CREATE POLICY "quotations_select" ON public.quotations
FOR SELECT TO authenticated USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role, 'staff'::system_role])
  OR sales_id = auth.uid()
  OR public.is_supervisor_of(auth.uid(), sales_id)
);

-- INSERT: owner or admin
CREATE POLICY "quotations_insert" ON public.quotations
FOR INSERT TO authenticated WITH CHECK (
  sales_id = auth.uid()
  OR public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
);

-- UPDATE: admin all; owner only when draft OR only status columns
CREATE POLICY "quotations_update" ON public.quotations
FOR UPDATE TO authenticated USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
  OR sales_id = auth.uid()
) WITH CHECK (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
  OR sales_id = auth.uid()
);

-- DELETE: admin, or owner when draft
CREATE POLICY "quotations_delete" ON public.quotations
FOR DELETE TO authenticated USING (
  public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
  OR (sales_id = auth.uid() AND status = 'draft')
);

-- quotation_items policies (delegate visibility to parent)
CREATE POLICY "quotation_items_select" ON public.quotation_items
FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.quotations q WHERE q.id = quotation_id AND (
    public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role, 'staff'::system_role])
    OR q.sales_id = auth.uid()
    OR public.is_supervisor_of(auth.uid(), q.sales_id)
  ))
);

CREATE POLICY "quotation_items_write" ON public.quotation_items
FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM public.quotations q WHERE q.id = quotation_id AND (
    public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
    OR q.sales_id = auth.uid()
  ))
) WITH CHECK (
  EXISTS (SELECT 1 FROM public.quotations q WHERE q.id = quotation_id AND (
    public.get_user_system_role(auth.uid()) = ANY (ARRAY['super_admin'::system_role, 'admin'::system_role])
    OR q.sales_id = auth.uid()
  ))
);

-- Auto updated_at
CREATE TRIGGER trg_quotations_updated_at
  BEFORE UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Auto-generate quotation_number
CREATE OR REPLACE FUNCTION public.generate_quotation_number(_date date DEFAULT CURRENT_DATE)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _prefix text;
  _upper text;
  _last text;
  _seq int := 0;
  _tail text;
BEGIN
  _prefix := 'QTN/' || to_char(_date, 'YYYYMMDD') || '.';
  _upper  := 'QTN/' || to_char(_date, 'YYYYMMDD') || '/';

  SELECT quotation_number INTO _last
  FROM public.quotations
  WHERE quotation_number >= _prefix AND quotation_number < _upper
  ORDER BY quotation_number DESC
  LIMIT 1;

  IF _last IS NOT NULL THEN
    _tail := substring(_last from length(_prefix) + 1);
    IF _tail ~ '^[0-9]+$' THEN
      _seq := _tail::int;
    END IF;
  END IF;

  RETURN _prefix || lpad((_seq + 1)::text, 3, '0');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_quotation_number(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_quotation_number(date) TO authenticated, service_role;

-- Trigger to set number on insert if not provided
CREATE OR REPLACE FUNCTION public.set_quotation_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _attempts int := 0;
BEGIN
  IF NEW.quotation_number IS NOT NULL AND NEW.quotation_number <> '' THEN
    RETURN NEW;
  END IF;
  WHILE _attempts < 5 LOOP
    BEGIN
      NEW.quotation_number := public.generate_quotation_number(COALESCE(NEW.quotation_date, CURRENT_DATE));
      RETURN NEW;
    EXCEPTION WHEN unique_violation THEN
      _attempts := _attempts + 1;
    END;
  END LOOP;
  RAISE EXCEPTION 'Failed to generate unique quotation_number';
END;
$$;

CREATE TRIGGER trg_set_quotation_number
  BEFORE INSERT ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.set_quotation_number();
