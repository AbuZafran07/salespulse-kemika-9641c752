import { useState, useEffect, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { toast } from '@/hooks/use-toast';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Pre-fill from a deal id (mode "from deal") */
  presetDealId?: string;
  onSaved?: (quotationId: string) => void;
}

interface ItemRow {
  product_id?: string | null;
  product_name: string;
  category?: string;
  unit: string;
  qty: number;
  price_per_unit: number;
  discount_percent: number;
}

interface AccountOpt { id: string; name: string; pic_name?: string; pic_email?: string; pic_contact?: string; }
interface DealOpt { id: string; name: string; account_id: string; reference_number?: string; }
interface ProductOpt { id: string; name: string; unit: string; selling_price?: number; category_name?: string; }

const emptyRow = (): ItemRow => ({ product_name: '', unit: 'pcs', qty: 1, price_per_unit: 0, discount_percent: 0 });

export function QuotationFormDialog({ open, onOpenChange, presetDealId, onSaved }: Props) {
  const { user } = useAuth();
  const [mode, setMode] = useState<'deal' | 'manual'>(presetDealId ? 'deal' : 'manual');
  const [saving, setSaving] = useState(false);
  const [loadingData, setLoadingData] = useState(false);

  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [deals, setDeals] = useState<DealOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);

  const [dealId, setDealId] = useState<string>(presetDealId || '');
  const [accountId, setAccountId] = useState<string>('');
  const [title, setTitle] = useState('Surat Penawaran');
  const [quotationDate, setQuotationDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [validUntil, setValidUntil] = useState<string>(() => {
    const d = new Date(); d.setDate(d.getDate() + 14); return d.toISOString().slice(0, 10);
  });
  const [taxPercent, setTaxPercent] = useState(11);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [picName, setPicName] = useState('');
  const [picEmail, setPicEmail] = useState('');
  const [picContact, setPicContact] = useState('');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('1. Harga sudah termasuk PPN.\n2. Pembayaran: Net 30 hari setelah invoice.\n3. Penawaran berlaku sesuai tanggal validitas di atas.');
  const [items, setItems] = useState<ItemRow[]>([emptyRow()]);
  const [status, setStatus] = useState<'draft' | 'sent'>('draft');

  // Load references
  useEffect(() => {
    if (!open) return;
    (async () => {
      setLoadingData(true);
      const [{ data: accs }, { data: dls }, { data: prds }, { data: cats }] = await Promise.all([
        supabase.rpc('get_accounts_with_pic_for_user'),
        supabase.rpc('get_all_deals_pipeline'),
        supabase.from('products').select('id, name, unit, selling_price, category_id'),
        supabase.from('product_categories').select('id, name'),
      ]);
      const catMap = new Map<string, string>();
      (cats || []).forEach((c: any) => catMap.set(c.id, c.name));
      setAccounts((accs || []) as any);
      setDeals((dls || []).map((d: any) => ({ id: d.id, name: d.name, account_id: d.account_id, reference_number: d.reference_number })));
      setProducts((prds || []).map((p: any) => ({ id: p.id, name: p.name, unit: p.unit || 'pcs', selling_price: Number(p.selling_price) || 0, category_name: catMap.get(p.category_id) || '' })));
      setLoadingData(false);
    })();
  }, [open]);

  // When dealId is set (or preset), auto-fill account + items from deal_products
  useEffect(() => {
    if (!dealId || mode !== 'deal') return;
    (async () => {
      const [{ data: deal }, { data: dps }] = await Promise.all([
        supabase.from('deals').select('*').eq('id', dealId).maybeSingle(),
        supabase.from('deal_products').select('*').eq('deal_id', dealId),
      ]);
      if (deal) {
        setAccountId(deal.account_id || '');
        setTitle(`Penawaran — ${deal.name}`);
      }
      if (dps && dps.length > 0) {
        setItems(dps.map((p: any) => ({
          product_name: p.product_name,
          category: p.category || '',
          unit: p.unit || 'pcs',
          qty: Number(p.qty) || 1,
          price_per_unit: Number(p.price_per_unit) || 0,
          discount_percent: Number(p.discount_pct) || 0,
        })));
      }
    })();
  }, [dealId, mode]);

  // Auto-fill PIC from selected account
  useEffect(() => {
    if (!accountId) return;
    const acc = accounts.find(a => a.id === accountId);
    if (acc) {
      setPicName(acc.pic_name || '');
      setPicEmail(acc.pic_email || '');
      setPicContact(acc.pic_contact || '');
    }
  }, [accountId, accounts]);

  const dealOptions = useMemo(() => deals.map(d => ({
    value: d.id, label: `${d.reference_number || '—'} · ${d.name}`,
  })), [deals]);

  const calc = useMemo(() => {
    const lineTotals = items.map(it => it.qty * it.price_per_unit * (1 - (it.discount_percent || 0) / 100));
    const subtotal = lineTotals.reduce((a, b) => a + b, 0);
    const discAmt = subtotal * (discountPercent / 100);
    const taxable = subtotal - discAmt;
    const taxAmt = taxable * (taxPercent / 100);
    return { lineTotals, subtotal, discAmt, taxAmt, total: taxable + taxAmt };
  }, [items, discountPercent, taxPercent]);

  const updateItem = (idx: number, patch: Partial<ItemRow>) => {
    setItems(items.map((it, i) => i === idx ? { ...it, ...patch } : it));
  };
  const removeItem = (idx: number) => setItems(items.filter((_, i) => i !== idx));
  const addItem = () => setItems([...items, emptyRow()]);

  const onProductPick = (idx: number, productId: string) => {
    const p = products.find(pp => pp.id === productId);
    if (p) {
      updateItem(idx, {
        product_id: p.id,
        product_name: p.name,
        unit: p.unit,
        category: p.category_name,
        price_per_unit: p.selling_price || 0,
      });
    }
  };

  const handleSave = async () => {
    if (!user) return;
    if (!accountId) { toast({ title: 'Pilih Customer', variant: 'destructive' }); return; }
    if (items.length === 0 || items.every(i => !i.product_name)) { toast({ title: 'Tambahkan minimal 1 item', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const { data: q, error } = await supabase.from('quotations').insert({
        deal_id: mode === 'deal' && dealId ? dealId : null,
        account_id: accountId,
        sales_id: user.id,
        title,
        quotation_date: quotationDate,
        valid_until: validUntil || null,
        tax_percent: taxPercent,
        discount_percent: discountPercent,
        subtotal: calc.subtotal,
        discount_amount: calc.discAmt,
        tax_amount: calc.taxAmt,
        total_amount: calc.total,
        pic_name: picName || null,
        pic_email: picEmail || null,
        pic_contact: picContact || null,
        notes: notes || null,
        terms_conditions: terms || null,
        status,
        sent_at: status === 'sent' ? new Date().toISOString() : null,
      } as any).select('id, quotation_number').single();
      if (error) throw error;

      const rows = items.filter(i => i.product_name).map((it, i) => ({
        quotation_id: q.id,
        product_id: it.product_id || null,
        product_name: it.product_name,
        category: it.category || null,
        unit: it.unit,
        qty: it.qty,
        price_per_unit: it.price_per_unit,
        discount_percent: it.discount_percent,
        line_total: calc.lineTotals[i],
        sort_order: i,
      }));
      const { error: itemsErr } = await supabase.from('quotation_items').insert(rows);
      if (itemsErr) throw itemsErr;

      toast({ title: 'Quotation dibuat', description: `Nomor: ${q.quotation_number}` });
      onSaved?.(q.id);
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: 'Gagal menyimpan', description: e.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base">Buat Quotation Baru</DialogTitle>
          <DialogDescription className="text-xs">
            Buat surat penawaran untuk customer. Bisa dari Deal yang sudah ada, atau isi manual.
          </DialogDescription>
        </DialogHeader>

        {loadingData ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            {/* Mode toggle */}
            <div className="border rounded-md p-3">
              <Label className="text-xs font-semibold">Sumber Data</Label>
              <RadioGroup value={mode} onValueChange={(v) => setMode(v as any)} className="flex gap-4 mt-2">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="deal" id="m-deal" />
                  <Label htmlFor="m-deal" className="text-xs cursor-pointer">Dari Deal (auto-fill)</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="manual" id="m-manual" />
                  <Label htmlFor="m-manual" className="text-xs cursor-pointer">Manual</Label>
                </div>
              </RadioGroup>

              {mode === 'deal' && (
                <div className="mt-3">
                  <Label className="text-xs">Pilih Deal</Label>
                  <Select value={dealId} onValueChange={setDealId}>
                    <SelectTrigger className="h-9 mt-1"><SelectValue placeholder="— Pilih deal —" /></SelectTrigger>
                    <SelectContent>
                      {dealOptions.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* Header fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Customer / Account *</Label>
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger className="h-9 mt-1"><SelectValue placeholder="— Pilih customer —" /></SelectTrigger>
                  <SelectContent>
                    {accounts.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Perihal / Judul</Label>
                <Input value={title} onChange={e => setTitle(e.target.value)} className="h-9 mt-1" />
              </div>
              <div>
                <Label className="text-xs">Tanggal Quotation</Label>
                <Input type="date" value={quotationDate} onChange={e => setQuotationDate(e.target.value)} className="h-9 mt-1" />
              </div>
              <div>
                <Label className="text-xs">Berlaku Sampai</Label>
                <Input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} className="h-9 mt-1" />
              </div>
              <div>
                <Label className="text-xs">PIC Nama</Label>
                <Input value={picName} onChange={e => setPicName(e.target.value)} className="h-9 mt-1" />
              </div>
              <div>
                <Label className="text-xs">PIC Email</Label>
                <Input value={picEmail} onChange={e => setPicEmail(e.target.value)} className="h-9 mt-1" />
              </div>
              <div>
                <Label className="text-xs">PIC Kontak</Label>
                <Input value={picContact} onChange={e => setPicContact(e.target.value)} className="h-9 mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Diskon Total (%)</Label>
                  <Input type="number" min={0} max={100} step="0.01" value={discountPercent} onChange={e => setDiscountPercent(Number(e.target.value))} className="h-9 mt-1" />
                </div>
                <div>
                  <Label className="text-xs">PPN (%)</Label>
                  <Input type="number" min={0} max={100} step="0.01" value={taxPercent} onChange={e => setTaxPercent(Number(e.target.value))} className="h-9 mt-1" />
                </div>
              </div>
            </div>

            {/* Items */}
            <div className="border rounded-md p-3">
              <div className="flex items-center justify-between mb-2">
                <Label className="text-xs font-semibold">Item Produk</Label>
                <Button size="sm" variant="outline" onClick={addItem} className="h-7 gap-1"><Plus className="h-3 w-3" /> Tambah</Button>
              </div>
              <div className="space-y-2">
                {items.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-end border-b border-dashed pb-2">
                    <div className="col-span-4">
                      <Label className="text-[10px] text-muted-foreground">Produk</Label>
                      <Select value={it.product_id || ''} onValueChange={(v) => onProductPick(idx, v)}>
                        <SelectTrigger className="h-8 text-xs mt-0.5">
                          <SelectValue placeholder={it.product_name || 'Pilih / ketik'} />
                        </SelectTrigger>
                        <SelectContent>
                          {products.map(p => <SelectItem key={p.id} value={p.id} className="text-xs">{p.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Input value={it.product_name} onChange={e => updateItem(idx, { product_name: e.target.value })} placeholder="Nama produk (manual)" className="h-7 mt-1 text-xs" />
                    </div>
                    <div className="col-span-1">
                      <Label className="text-[10px] text-muted-foreground">Unit</Label>
                      <Input value={it.unit} onChange={e => updateItem(idx, { unit: e.target.value })} className="h-8 mt-0.5 text-xs" />
                    </div>
                    <div className="col-span-1">
                      <Label className="text-[10px] text-muted-foreground">Qty</Label>
                      <Input type="number" min={0} value={it.qty} onChange={e => updateItem(idx, { qty: Number(e.target.value) })} className="h-8 mt-0.5 text-xs" />
                    </div>
                    <div className="col-span-2">
                      <Label className="text-[10px] text-muted-foreground">Harga</Label>
                      <Input type="number" min={0} value={it.price_per_unit} onChange={e => updateItem(idx, { price_per_unit: Number(e.target.value) })} className="h-8 mt-0.5 text-xs" />
                    </div>
                    <div className="col-span-1">
                      <Label className="text-[10px] text-muted-foreground">Disc %</Label>
                      <Input type="number" min={0} max={100} value={it.discount_percent} onChange={e => updateItem(idx, { discount_percent: Number(e.target.value) })} className="h-8 mt-0.5 text-xs" />
                    </div>
                    <div className="col-span-2 text-right">
                      <Label className="text-[10px] text-muted-foreground">Subtotal</Label>
                      <div className="h-8 flex items-center justify-end text-xs font-semibold tabular-nums">
                        Rp {Math.round(calc.lineTotals[idx] || 0).toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <Button size="icon" variant="ghost" onClick={() => removeItem(idx)} className="h-8 w-8">
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Totals */}
              <div className="flex justify-end mt-3">
                <div className="w-72 text-xs space-y-1">
                  <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">Rp {Math.round(calc.subtotal).toLocaleString('id-ID')}</span></div>
                  <div className="flex justify-between text-muted-foreground"><span>Diskon ({discountPercent}%)</span><span className="tabular-nums">- Rp {Math.round(calc.discAmt).toLocaleString('id-ID')}</span></div>
                  <div className="flex justify-between text-muted-foreground"><span>PPN ({taxPercent}%)</span><span className="tabular-nums">Rp {Math.round(calc.taxAmt).toLocaleString('id-ID')}</span></div>
                  <div className="flex justify-between font-bold text-sm border-t pt-1"><span>TOTAL</span><span className="tabular-nums">Rp {Math.round(calc.total).toLocaleString('id-ID')}</span></div>
                </div>
              </div>
            </div>

            <div>
              <Label className="text-xs">Catatan</Label>
              <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="mt-1 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Syarat & Ketentuan</Label>
              <Textarea value={terms} onChange={e => setTerms(e.target.value)} rows={3} className="mt-1 text-xs" />
            </div>

            <div className="flex items-center gap-3">
              <Label className="text-xs">Simpan sebagai:</Label>
              <RadioGroup value={status} onValueChange={(v) => setStatus(v as any)} className="flex gap-4">
                <div className="flex items-center gap-1"><RadioGroupItem value="draft" id="s-draft" /><Label htmlFor="s-draft" className="text-xs">Draft</Label></div>
                <div className="flex items-center gap-1"><RadioGroupItem value="sent" id="s-sent" /><Label htmlFor="s-sent" className="text-xs">Terkirim (Sent)</Label></div>
              </RadioGroup>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button onClick={handleSave} disabled={saving || loadingData} className="gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Simpan Quotation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}