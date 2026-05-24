-- Auto-fill invoices.gross_profit from linked deal.expected_margin if not provided
CREATE OR REPLACE FUNCTION public.autofill_invoice_gross_profit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _margin numeric;
BEGIN
  -- Only when gross_profit is missing/zero AND we can derive it from linked deal
  IF (NEW.gross_profit IS NULL OR NEW.gross_profit = 0)
     AND NEW.deal_id IS NOT NULL
     AND COALESCE(NEW.net_sales, 0) > 0
  THEN
    SELECT expected_margin INTO _margin
    FROM public.deals
    WHERE id = NEW.deal_id;

    IF _margin IS NOT NULL AND _margin > 0 THEN
      NEW.gross_profit := ROUND(NEW.net_sales * _margin / 100.0, 2);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_autofill_invoice_gross_profit ON public.invoices;
CREATE TRIGGER trg_autofill_invoice_gross_profit
BEFORE INSERT OR UPDATE ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.autofill_invoice_gross_profit();