UPDATE public.invoices AS i
SET gross_profit = ROUND(i.net_sales * d.expected_margin / 100.0, 2)
FROM public.deals AS d
WHERE i.deal_id = d.id
  AND i.gross_profit = 0
  AND d.expected_margin IS NOT NULL
  AND d.expected_margin > 0;