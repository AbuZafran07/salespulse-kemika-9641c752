import { useState, useEffect, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader2, Download, FileSpreadsheet } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import * as XLSX from 'xlsx';
import { toast } from '@/hooks/use-toast';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

interface Row {
  dealId: string;
  dealName: string;
  reference: string;
  accountName: string;
  salesId: string;
  salesName: string;
  category: string;
  productName: string;
  unit: string;
  qty: number;
  pricePerUnit: number;
  otherCost: number;
  lineTotal: number;
  closeDate: string;
  month: number; // 1-12
  year: number;
  segment: string;
  stage: string;
}

const MONTH_LABELS = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];

export function ProductExportDialog({ open, onOpenChange }: Props) {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [selCat, setSelCat] = useState<Set<string>>(new Set());
  const [selSales, setSelSales] = useState<Set<string>>(new Set());
  const [selMonth, setSelMonth] = useState<Set<number>>(new Set());
  const [selYear, setSelYear] = useState<Set<number>>(new Set());
  const [format, setFormat] = useState<'xlsx' | 'csv' | 'pdf'>('xlsx');

  useEffect(() => {
    if (!open) return;
    (async () => {
      setLoading(true);
      try {
        const [{ data: dps }, { data: deals }, { data: accs }, { data: profs }] = await Promise.all([
          supabase.rpc('get_all_deal_products_pipeline'),
          supabase.rpc('get_all_deals_pipeline'),
          supabase.rpc('get_accounts_basic'),
          supabase.from('profiles').select('user_id, full_name'),
        ]);
        const accMap = new Map<string, string>();
        (accs || []).forEach((a: any) => accMap.set(a.id, a.name));
        const salesMap = new Map<string, string>();
        (profs || []).forEach((p: any) => salesMap.set(p.user_id, p.full_name || '—'));
        const dealMap = new Map<string, any>();
        (deals || []).forEach((d: any) => dealMap.set(d.id, d));

        const out: Row[] = [];
        (dps || []).forEach((dp: any) => {
          const deal = dealMap.get(dp.deal_id);
          if (!deal) return;
          const isWon = deal.stage === 'po_secured' || deal.stage === 'invoice_issued';
          if (!isWon) return;
          const close = deal.expected_close_date ? new Date(deal.expected_close_date) : null;
          if (!close) return;
          const qty = Number(dp.qty) || 0;
          const price = Number(dp.price_per_unit) || 0;
          const other = Number(dp.other_cost) || 0;
          out.push({
            dealId: deal.id,
            dealName: deal.name || '—',
            reference: deal.reference_number || '',
            accountName: accMap.get(deal.account_id) || '—',
            salesId: deal.sales_id || '',
            salesName: salesMap.get(deal.sales_id) || '—',
            category: dp.category || '—',
            productName: dp.product_name || '—',
            unit: dp.unit || '',
            qty,
            pricePerUnit: price,
            otherCost: other,
            lineTotal: qty * price + other,
            closeDate: deal.expected_close_date,
            month: close.getMonth() + 1,
            year: close.getFullYear(),
            segment: deal.segment || '',
            stage: deal.stage || '',
          });
        });
        setRows(out);

        // Default: select all
        setSelCat(new Set(out.map(r => r.category)));
        setSelSales(new Set(out.map(r => r.salesName)));
        setSelMonth(new Set(out.map(r => r.month)));
        setSelYear(new Set(out.map(r => r.year)));
      } catch (e: any) {
        toast({ title: 'Gagal memuat data', description: e.message, variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    })();
  }, [open]);

  const categories = useMemo(() => Array.from(new Set(rows.map(r => r.category))).sort(), [rows]);
  const salesPeople = useMemo(() => Array.from(new Set(rows.map(r => r.salesName))).sort(), [rows]);
  const years = useMemo(() => Array.from(new Set(rows.map(r => r.year))).sort((a, b) => b - a), [rows]);
  const months = useMemo(() => Array.from(new Set(rows.map(r => r.month))).sort((a, b) => a - b), [rows]);

  const filtered = useMemo(() => rows.filter(r =>
    selCat.has(r.category) && selSales.has(r.salesName) && selMonth.has(r.month) && selYear.has(r.year)
  ), [rows, selCat, selSales, selMonth, selYear]);

  const toggle = <T,>(set: Set<T>, val: T, setter: (s: Set<T>) => void) => {
    const n = new Set(set);
    if (n.has(val)) n.delete(val); else n.add(val);
    setter(n);
  };

  const setAll = <T,>(items: T[], setter: (s: Set<T>) => void, all: boolean) => {
    setter(all ? new Set(items) : new Set());
  };

  const handleExport = () => {
    if (filtered.length === 0) {
      toast({ title: 'Tidak ada data', description: 'Filter tidak menghasilkan baris apa pun.', variant: 'destructive' });
      return;
    }
    const data = filtered.map((r, i) => ({
      '#': i + 1,
      'Tahun': r.year,
      'Bulan': MONTH_LABELS[r.month - 1],
      'Sales Person': r.salesName,
      'Kategori': r.category,
      'Produk': r.productName,
      'Unit': r.unit,
      'Qty': r.qty,
      'Price/Unit (Rp)': r.pricePerUnit,
      'Other Cost (Rp)': r.otherCost,
      'Line Total (Rp)': r.lineTotal,
      'Reference': r.reference,
      'Deal': r.dealName,
      'Account/Customer': r.accountName,
      'Segment': r.segment,
      'Stage': r.stage,
      'Close Date': r.closeDate,
    }));
    const ts = new Date().toISOString().slice(0, 10);
    const baseName = `product-performance-detail-${ts}`;
    let fileName = '';
    if (format === 'xlsx') {
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Product Detail');
      fileName = `${baseName}.xlsx`;
      XLSX.writeFile(wb, fileName);
    } else if (format === 'csv') {
      const ws = XLSX.utils.json_to_sheet(data);
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      fileName = `${baseName}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fileName; a.click();
      URL.revokeObjectURL(url);
    } else {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      doc.setFontSize(12);
      doc.text('Product Performance — Detail Produk', 40, 30);
      doc.setFontSize(8);
      doc.text(`Diekspor: ${new Date().toLocaleString('id-ID')}  •  ${filtered.length} baris`, 40, 44);
      const headers = Object.keys(data[0]);
      const body = data.map(row => headers.map(h => {
        const v = (row as any)[h];
        if (typeof v === 'number' && (h.includes('Rp') || h === 'Qty')) return v.toLocaleString('id-ID');
        return v ?? '';
      }));
      autoTable(doc, {
        head: [headers],
        body,
        startY: 55,
        styles: { fontSize: 6, cellPadding: 2 },
        headStyles: { fillColor: [30, 41, 59], textColor: 255 },
        theme: 'striped',
      });
      fileName = `${baseName}.pdf`;
      doc.save(fileName);
    }
    toast({
      title: 'Export berhasil',
      description: `${filtered.length} baris diekspor sebagai ${fileName}. File tersimpan di folder Downloads browser Anda.`,
    });
  };

  const Section = <T extends string | number>(props: {
    title: string;
    items: T[];
    sel: Set<T>;
    setter: (s: Set<T>) => void;
    label?: (v: T) => string;
  }) => {
    const allChecked = props.items.length > 0 && props.items.every(i => props.sel.has(i));
    return (
      <div className="border border-border rounded-md p-3">
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-semibold">{props.title}</h4>
          <button
            type="button"
            className="text-[10px] text-primary hover:underline"
            onClick={() => setAll(props.items, props.setter as any, !allChecked)}
          >
            {allChecked ? 'Kosongkan' : 'Pilih Semua'}
          </button>
        </div>
        <ScrollArea className="h-[180px] pr-2">
          <div className="space-y-1.5">
            {props.items.length === 0 && <p className="text-[11px] text-muted-foreground italic">Tidak ada data.</p>}
            {props.items.map(item => (
              <label key={String(item)} className="flex items-center gap-2 text-xs cursor-pointer hover:bg-muted/50 rounded px-1 py-0.5">
                <Checkbox
                  checked={props.sel.has(item)}
                  onCheckedChange={() => toggle(props.sel, item, props.setter as any)}
                />
                <span className="truncate">{props.label ? props.label(item) : String(item)}</span>
              </label>
            ))}
          </div>
        </ScrollArea>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
            Export Detail Produk
          </DialogTitle>
          <DialogDescription className="text-xs">
            Pilih Kategori, Sales Person, Bulan, dan Tahun untuk difilter sebelum diekspor ke Excel (.xlsx).
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 overflow-y-auto">
              <Section title="Kategori" items={categories} sel={selCat} setter={setSelCat} />
              <Section title="Sales Person" items={salesPeople} sel={selSales} setter={setSelSales} />
              <Section title="Bulan" items={months} sel={selMonth} setter={setSelMonth} label={(m) => MONTH_LABELS[(m as number) - 1]} />
              <Section title="Tahun" items={years} sel={selYear} setter={setSelYear} />
            </div>
            <div className="border border-border rounded-md p-3 mt-1">
              <h4 className="text-xs font-semibold mb-2">Format Export</h4>
              <RadioGroup value={format} onValueChange={(v) => setFormat(v as any)} className="flex flex-wrap gap-4">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="xlsx" id="fmt-xlsx" />
                  <Label htmlFor="fmt-xlsx" className="text-xs cursor-pointer">Excel (.xlsx)</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="csv" id="fmt-csv" />
                  <Label htmlFor="fmt-csv" className="text-xs cursor-pointer">CSV (.csv)</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="pdf" id="fmt-pdf" />
                  <Label htmlFor="fmt-pdf" className="text-xs cursor-pointer">PDF (.pdf)</Label>
                </div>
              </RadioGroup>
              <p className="text-[10px] text-muted-foreground mt-2">
                📁 File akan diunduh ke folder <span className="font-semibold text-foreground">Downloads</span> browser Anda (mis. <code>~/Downloads</code> di macOS/Linux, <code>C:\Users\&lt;user&gt;\Downloads</code> di Windows). Lokasi dapat berbeda jika browser Anda diatur untuk menanyakan tujuan simpan.
              </p>
            </div>
            <div className="text-xs text-muted-foreground pt-2 border-t border-border">
              <span className="font-semibold text-foreground tabular-nums">{filtered.length}</span> dari {rows.length} baris terpilih untuk export.
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button onClick={handleExport} disabled={loading || filtered.length === 0} className="gap-2">
            <Download className="h-4 w-4" /> Export Excel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}