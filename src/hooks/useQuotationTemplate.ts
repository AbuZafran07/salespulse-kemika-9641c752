import { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface QuotationTemplate {
  id: string;
  company_name: string;
  company_address: string | null;
  company_phone: string | null;
  company_email: string | null;
  company_website: string | null;
  logo_url: string | null;
  number_format: string;
  footer_text: string | null;
  default_terms_conditions: string | null;
  default_tax_percent: number;
  default_validity_days: number;
  bank_info: string | null;
  signature_name: string | null;
  signature_title: string | null;
}

export const DEFAULT_TEMPLATE: QuotationTemplate = {
  id: 'default',
  company_name: 'KEMIKA',
  company_address: '',
  company_phone: '',
  company_email: '',
  company_website: '',
  logo_url: null,
  number_format: 'QTN/YYYYMMDD.NNN',
  footer_text: 'Terima kasih atas kepercayaan Anda.',
  default_terms_conditions: '',
  default_tax_percent: 11,
  default_validity_days: 30,
  bank_info: '',
  signature_name: '',
  signature_title: 'Sales Representative',
};

export function useQuotationTemplate() {
  const [template, setTemplate] = useState<QuotationTemplate>(DEFAULT_TEMPLATE);
  const [loading, setLoading] = useState(true);

  const fetchTemplate = useCallback(async () => {
    setLoading(true);
    const { data } = await (supabase as any)
      .from('quotation_templates')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    if (data) setTemplate({ ...DEFAULT_TEMPLATE, ...data });
    setLoading(false);
  }, []);

  useEffect(() => { fetchTemplate(); }, [fetchTemplate]);

  return { template, loading, refetch: fetchTemplate };
}

export async function fetchQuotationTemplate(): Promise<QuotationTemplate> {
  const { data } = await (supabase as any)
    .from('quotation_templates')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();
  return data ? { ...DEFAULT_TEMPLATE, ...data } : DEFAULT_TEMPLATE;
}