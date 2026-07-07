import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, Save, RotateCcw, Info } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { useQuotationTemplate, DEFAULT_TEMPLATE, type QuotationTemplate } from '@/hooks/useQuotationTemplate';

export function QuotationTemplateEditor() {
  const { template, loading, refetch } = useQuotationTemplate();
  const [form, setForm] = useState<QuotationTemplate>(DEFAULT_TEMPLATE);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setForm(template); }, [template]);

  const upd = <K extends keyof QuotationTemplate>(k: K, v: QuotationTemplate[K]) =>
    setForm(prev => ({ ...prev, [k]: v }));

  const handleSave = async () => {
    setSaving(true);
    const { error } = await (supabase as any)
      .from('quotation_templates')
      .upsert({ ...form, id: 'default' }, { onConflict: 'id' });
    setSaving(false);
    if (error) { toast({ title: 'Gagal menyimpan', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'Template quotation tersimpan' });
    refetch();
  };

  const handleReset = () => {
    if (!confirm('Reset ke pengaturan default?')) return;
    setForm({ ...DEFAULT_TEMPLATE, id: 'default' });
  };

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Template Surat Penawaran</h3>
          <p className="text-xs text-muted-foreground">Kop, alamat, footer, dan format nomor yang dipakai saat export PDF/DOCX/XLSX.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleReset} className="gap-2"><RotateCcw className="h-3.5 w-3.5" /> Reset</Button>
          <Button size="sm" onClick={handleSave} disabled={saving} className="gap-2">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Simpan
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">Kop Surat & Kontak</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-xs">Nama Perusahaan</Label>
              <Input value={form.company_name} onChange={e => upd('company_name', e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Alamat</Label>
              <Textarea rows={3} value={form.company_address || ''} onChange={e => upd('company_address', e.target.value)} placeholder="Jl. ..." />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Telepon</Label>
                <Input value={form.company_phone || ''} onChange={e => upd('company_phone', e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Email</Label>
                <Input value={form.company_email || ''} onChange={e => upd('company_email', e.target.value)} />
              </div>
            </div>
            <div>
              <Label className="text-xs">Website</Label>
              <Input value={form.company_website || ''} onChange={e => upd('company_website', e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Logo URL (opsional)</Label>
              <Input value={form.logo_url || ''} onChange={e => upd('logo_url', e.target.value)} placeholder="https://..." />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">Format Nomor & Default</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-xs">Format Nomor Quotation</Label>
              <Input value={form.number_format} onChange={e => upd('number_format', e.target.value)} className="font-mono" />
              <p className="text-[10px] text-muted-foreground mt-1 flex items-start gap-1">
                <Info className="h-3 w-3 mt-0.5 shrink-0" />
                Placeholder: <code>YYYY</code> tahun, <code>MM</code> bulan, <code>DD</code> tanggal, <code>YYYYMMDD</code> gabungan, <code>NNN</code> nomor urut (jumlah N = padding).
                Contoh: <code>QTN/YYYYMMDD.NNN</code> → QTN/20260707.001
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Default Pajak (%)</Label>
                <Input type="number" value={form.default_tax_percent} onChange={e => upd('default_tax_percent', Number(e.target.value))} />
              </div>
              <div>
                <Label className="text-xs">Masa Berlaku (hari)</Label>
                <Input type="number" value={form.default_validity_days} onChange={e => upd('default_validity_days', Number(e.target.value))} />
              </div>
            </div>
            <div>
              <Label className="text-xs">Nama pada Tanda Tangan</Label>
              <Input value={form.signature_name || ''} onChange={e => upd('signature_name', e.target.value)} placeholder="Kosongkan untuk pakai nama sales" />
            </div>
            <div>
              <Label className="text-xs">Jabatan Tanda Tangan</Label>
              <Input value={form.signature_title || ''} onChange={e => upd('signature_title', e.target.value)} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">Syarat & Ketentuan Default</CardTitle></CardHeader>
          <CardContent>
            <Textarea rows={5} value={form.default_terms_conditions || ''} onChange={e => upd('default_terms_conditions', e.target.value)}
              placeholder="Contoh: Pembayaran 30 hari setelah invoice diterbitkan..." />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">Informasi Bank & Footer</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-xs">Informasi Bank / Pembayaran</Label>
              <Textarea rows={3} value={form.bank_info || ''} onChange={e => upd('bank_info', e.target.value)}
                placeholder="Bank BCA — 1234567890 — a.n. PT KEMIKA" />
            </div>
            <div>
              <Label className="text-xs">Footer</Label>
              <Textarea rows={2} value={form.footer_text || ''} onChange={e => upd('footer_text', e.target.value)} />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}