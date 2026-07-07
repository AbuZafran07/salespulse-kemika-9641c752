import { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { FileText, Plus, MoreVertical, Trash2, Loader2, FileSpreadsheet, FileType2, Send, CheckCircle2, XCircle, Clock, History, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { toast } from '@/hooks/use-toast';
import { QuotationFormDialog } from '@/components/quotations/QuotationFormDialog';
import { QuotationHistoryDialog } from '@/components/quotations/QuotationHistoryDialog';
import { exportQuotationPDFWithTemplate, exportQuotationXLSXWithTemplate, exportQuotationDOCXWithTemplate, type QuotationExportData } from '@/lib/quotationExport';
import { fetchQuotationTemplate } from '@/hooks/useQuotationTemplate';

interface QRow {
  id: string;
  quotation_number: string;
  quotation_date: string;
  valid_until: string | null;
  title: string;
  account_id: string;
  account_name?: string;
  sales_id: string;
  sales_name?: string;
  total_amount: number;
  status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired';
}

const STATUS_META: Record<string, { label: string; className: string; icon: any }> = {
  draft: { label: 'Draft', className: 'bg-slate-500', icon: FileText },
  sent: { label: 'Terkirim', className: 'bg-blue-500', icon: Send },
  accepted: { label: 'Diterima', className: 'bg-emerald-500', icon: CheckCircle2 },
  rejected: { label: 'Ditolak', className: 'bg-rose-500', icon: XCircle },
  expired: { label: 'Kadaluarsa', className: 'bg-amber-500', icon: Clock },
};

interface Props {
  /** If true, show all quotations (admin/reports view). Otherwise, RLS filters to owned + supervised. */
  adminView?: boolean;
}

export default function MyQuotations({ adminView = false }: Props) {
  const { user, userRole } = useAuth();
  const [rows, setRows] = useState<QRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<QRow | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');

  const isAdmin = userRole?.system_role === 'super_admin' || userRole?.system_role === 'admin';

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('quotations')
      .select('id, quotation_number, quotation_date, valid_until, title, account_id, sales_id, total_amount, status')
      .order('quotation_date', { ascending: false });
    if (error) {
      toast({ title: 'Gagal memuat', description: error.message, variant: 'destructive' });
      setLoading(false);
      return;
    }
    const accIds = Array.from(new Set((data || []).map(r => r.account_id).filter(Boolean)));
    const salesIds = Array.from(new Set((data || []).map(r => r.sales_id).filter(Boolean)));
    const [{ data: accs }, { data: profs }] = await Promise.all([
      accIds.length ? supabase.rpc('get_accounts_basic') : Promise.resolve({ data: [] as any[] }),
      salesIds.length ? supabase.from('profiles').select('user_id, full_name') : Promise.resolve({ data: [] as any[] }),
    ]);
    const accMap = new Map<string, string>();
    (accs || []).forEach((a: any) => accMap.set(a.id, a.name));
    const salesMap = new Map<string, string>();
    (profs || []).forEach((p: any) => salesMap.set(p.user_id, p.full_name || '—'));

    const enriched = (data || []).map(r => ({
      ...r,
      total_amount: Number(r.total_amount) || 0,
      account_name: accMap.get(r.account_id) || '—',
      sales_name: salesMap.get(r.sales_id) || '—',
    })) as QRow[];

    // Auto-mark expired (visual only — DB stays as 'sent')
    const today = new Date().toISOString().slice(0, 10);
    enriched.forEach(r => {
      if (r.status === 'sent' && r.valid_until && r.valid_until < today) {
        r.status = 'expired';
      }
    });

    setRows(enriched);
    setLoading(false);
  }, []);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const years = useMemo(() => Array.from(new Set(rows.map(r => new Date(r.quotation_date).getFullYear()))).sort((a, b) => b - a), [rows]);

  const filtered = useMemo(() => rows.filter(r => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (yearFilter !== 'all' && String(new Date(r.quotation_date).getFullYear()) !== yearFilter) return false;
    if (monthFilter !== 'all' && String(new Date(r.quotation_date).getMonth() + 1) !== monthFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!r.quotation_number.toLowerCase().includes(q) && !r.account_name?.toLowerCase().includes(q) && !r.title.toLowerCase().includes(q)) return false;
    }
    return true;
  }), [rows, statusFilter, monthFilter, yearFilter, search]);

  const stats = useMemo(() => {
    const total = filtered.length;
    const totalValue = filtered.reduce((s, r) => s + r.total_amount, 0);
    const accepted = filtered.filter(r => r.status === 'accepted').length;
    const acceptedValue = filtered.filter(r => r.status === 'accepted').reduce((s, r) => s + r.total_amount, 0);
    return { total, totalValue, accepted, acceptedValue };
  }, [filtered]);

  const handleDelete = async (row: QRow) => {
    if (!confirm(`Hapus quotation ${row.quotation_number}?`)) return;
    const { error } = await supabase.from('quotations').delete().eq('id', row.id);
    if (error) { toast({ title: 'Gagal hapus', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'Quotation dihapus' });
    fetchRows();
  };

  const handleUpdateStatus = async (row: QRow, newStatus: QRow['status']) => {
    const patch: any = { status: newStatus };
    if (newStatus === 'sent') patch.sent_at = new Date().toISOString();
    if (newStatus === 'accepted' || newStatus === 'rejected') patch.responded_at = new Date().toISOString();
    const { error } = await supabase.from('quotations').update(patch).eq('id', row.id);
    if (error) { toast({ title: 'Gagal update', description: error.message, variant: 'destructive' }); return; }
    toast({ title: `Status: ${STATUS_META[newStatus].label}` });
    fetchRows();
  };

  const buildExportData = async (row: QRow): Promise<QuotationExportData | null> => {
    const [{ data: q }, { data: items }] = await Promise.all([
      supabase.from('quotations').select('*').eq('id', row.id).single(),
      supabase.from('quotation_items').select('*').eq('quotation_id', row.id).order('sort_order'),
    ]);
    if (!q) return null;
    return {
      quotation_number: q.quotation_number,
      quotation_date: q.quotation_date,
      valid_until: q.valid_until,
      title: q.title,
      account_name: row.account_name || '—',
      pic_name: q.pic_name,
      pic_email: q.pic_email,
      pic_contact: q.pic_contact,
      sales_name: row.sales_name || '—',
      subtotal: Number(q.subtotal) || 0,
      discount_percent: Number(q.discount_percent) || 0,
      discount_amount: Number(q.discount_amount) || 0,
      tax_percent: Number(q.tax_percent) || 0,
      tax_amount: Number(q.tax_amount) || 0,
      total_amount: Number(q.total_amount) || 0,
      notes: q.notes,
      terms_conditions: q.terms_conditions,
      status: q.status,
      items: (items || []).map((it: any, i: number) => ({
        no: i + 1,
        product_name: it.product_name,
        category: it.category,
        unit: it.unit,
        qty: Number(it.qty) || 0,
        price_per_unit: Number(it.price_per_unit) || 0,
        discount_percent: Number(it.discount_percent) || 0,
        line_total: Number(it.line_total) || 0,
      })),
    };
  };

  const handleExport = async (row: QRow, format: 'pdf' | 'xlsx' | 'docx') => {
    const data = await buildExportData(row);
    if (!data) { toast({ title: 'Gagal load data', variant: 'destructive' }); return; }
    const tpl = await fetchQuotationTemplate();
    let filename = '';
    if (format === 'pdf') filename = exportQuotationPDFWithTemplate(data, tpl);
    else if (format === 'xlsx') filename = exportQuotationXLSXWithTemplate(data, tpl);
    else filename = await exportQuotationDOCXWithTemplate(data, tpl);

    // Log export activity
    let userName = 'User';
    if (user?.id) {
      const { data: prof } = await supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle();
      userName = prof?.full_name || user.email || 'User';
    }
    await (supabase as any).from('quotation_activity_log').insert({
      quotation_id: row.id,
      quotation_number: row.quotation_number,
      user_id: user?.id,
      user_name: userName,
      action: 'exported',
      to_value: format,
      details: { filename },
    });

    toast({
      title: 'Export berhasil',
      description: `File ${filename} tersimpan di folder Downloads browser Anda.`,
    });
  };

  const openHistory = (row: QRow) => {
    setHistoryTarget(row);
    setHistoryOpen(true);
  };

  const clearFilters = () => {
    setSearch(''); setStatusFilter('all'); setMonthFilter('all'); setYearFilter('all');
  };

  const statusCounts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length, draft: 0, sent: 0, accepted: 0, rejected: 0, expired: 0 };
    rows.forEach(r => { c[r.status] = (c[r.status] || 0) + 1; });
    return c;
  }, [rows]);

  const hasActiveFilter = search !== '' || statusFilter !== 'all' || monthFilter !== 'all' || yearFilter !== 'all';

  const MONTH_LABELS = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">{adminView ? 'Semua Quotation' : 'My Quotations'}</h2>
          <p className="text-sm text-muted-foreground">{adminView ? 'Daftar seluruh surat penawaran dari semua sales.' : 'Kelola surat penawaran Anda kepada customer.'}</p>
        </div>
        <Button onClick={() => setFormOpen(true)} className="gap-2">
          <Plus className="h-4 w-4" /> Buat Quotation Baru
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="border-0 bg-gradient-to-br from-slate-700 to-slate-600">
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-white/70">Total Quotation</p>
            <p className="text-2xl font-bold text-white tabular-nums">{stats.total}</p>
          </CardContent>
        </Card>
        <Card className="border-0 bg-gradient-to-br from-blue-600 to-blue-500">
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-white/70">Nilai Total</p>
            <p className="text-lg font-bold text-white tabular-nums">Rp {Math.round(stats.totalValue).toLocaleString('id-ID')}</p>
          </CardContent>
        </Card>
        <Card className="border-0 bg-gradient-to-br from-emerald-600 to-emerald-500">
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-white/70">Diterima</p>
            <p className="text-2xl font-bold text-white tabular-nums">{stats.accepted}</p>
          </CardContent>
        </Card>
        <Card className="border-0 bg-gradient-to-br from-teal-600 to-teal-500">
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-white/70">Nilai Diterima</p>
            <p className="text-lg font-bold text-white tabular-nums">Rp {Math.round(stats.acceptedValue).toLocaleString('id-ID')}</p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Filter & Pencarian</CardTitle>
            {hasActiveFilter && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="h-7 gap-1 text-xs">
                <X className="h-3 w-3" /> Bersihkan
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Status quick chips */}
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant={statusFilter === 'all' ? 'default' : 'outline'}
              onClick={() => setStatusFilter('all')}
              className="h-7 text-xs gap-1.5"
            >
              Semua <Badge variant="secondary" className="h-4 px-1 text-[10px]">{statusCounts.all}</Badge>
            </Button>
            {Object.entries(STATUS_META).map(([k, v]) => (
              <Button
                key={k}
                size="sm"
                variant={statusFilter === k ? 'default' : 'outline'}
                onClick={() => setStatusFilter(k)}
                className="h-7 text-xs gap-1.5"
              >
                <v.icon className="h-3 w-3" /> {v.label}
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">{statusCounts[k] || 0}</Badge>
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Input placeholder="Cari nomor, customer, judul..." value={search} onChange={e => setSearch(e.target.value)} className="h-9" />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Status</SelectItem>
                {Object.entries(STATUS_META).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={monthFilter} onValueChange={setMonthFilter}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Bulan" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Bulan</SelectItem>
                {MONTH_LABELS.slice(1).map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={yearFilter} onValueChange={setYearFilter}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Tahun" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Tahun</SelectItem>
                {years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Menampilkan <span className="font-semibold text-foreground">{filtered.length}</span> dari {rows.length} quotation
          </p>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-gradient-to-r from-slate-800 to-slate-700 hover:from-slate-800 hover:to-slate-700">
                  <TableHead className="text-white">No. Quotation</TableHead>
                  <TableHead className="text-white">Tanggal</TableHead>
                  <TableHead className="text-white">Customer</TableHead>
                  <TableHead className="text-white">Perihal</TableHead>
                  {adminView && <TableHead className="text-white">Sales</TableHead>}
                  <TableHead className="text-white text-right">Total</TableHead>
                  <TableHead className="text-white">Berlaku s/d</TableHead>
                  <TableHead className="text-white">Status</TableHead>
                  <TableHead className="text-white text-center w-[60px]">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={adminView ? 9 : 8} className="text-center py-10 text-muted-foreground text-sm">
                      Belum ada quotation. Klik "Buat Quotation Baru" untuk mulai.
                    </TableCell>
                  </TableRow>
                )}
                {filtered.map(row => {
                  const meta = STATUS_META[row.status];
                  const isOwner = row.sales_id === user?.id;
                  const canDelete = isAdmin || (isOwner && row.status === 'draft');
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.quotation_number}</TableCell>
                      <TableCell className="text-xs">{new Date(row.quotation_date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
                      <TableCell className="text-xs font-medium">{row.account_name}</TableCell>
                      <TableCell className="text-xs">{row.title}</TableCell>
                      {adminView && <TableCell className="text-xs">{row.sales_name}</TableCell>}
                      <TableCell className="text-right text-xs font-semibold tabular-nums">Rp {Math.round(row.total_amount).toLocaleString('id-ID')}</TableCell>
                      <TableCell className="text-xs">{row.valid_until ? new Date(row.valid_until).toLocaleDateString('id-ID') : '—'}</TableCell>
                      <TableCell>
                        <Badge className={`${meta.className} text-white text-[10px] gap-1`}>
                          <meta.icon className="h-2.5 w-2.5" /> {meta.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-7 w-7"><MoreVertical className="h-4 w-4" /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56">
                            <DropdownMenuLabel className="text-xs">Download</DropdownMenuLabel>
                            <DropdownMenuItem onClick={() => handleExport(row, 'pdf')} className="text-xs gap-2">
                              <FileText className="h-3.5 w-3.5 text-rose-500" /> PDF (.pdf)
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleExport(row, 'docx')} className="text-xs gap-2">
                              <FileType2 className="h-3.5 w-3.5 text-blue-500" /> Word (.docx)
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleExport(row, 'xlsx')} className="text-xs gap-2">
                              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" /> Excel (.xlsx)
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => openHistory(row)} className="text-xs gap-2">
                              <History className="h-3.5 w-3.5 text-indigo-500" /> Lihat Histori
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="text-xs">Update Status</DropdownMenuLabel>
                            {row.status === 'draft' && <DropdownMenuItem className="text-xs" onClick={() => handleUpdateStatus(row, 'sent')}>Tandai Terkirim</DropdownMenuItem>}
                            {(row.status === 'sent' || row.status === 'expired') && <>
                              <DropdownMenuItem className="text-xs text-emerald-600" onClick={() => handleUpdateStatus(row, 'accepted')}>Tandai Diterima</DropdownMenuItem>
                              <DropdownMenuItem className="text-xs text-rose-600" onClick={() => handleUpdateStatus(row, 'rejected')}>Tandai Ditolak</DropdownMenuItem>
                            </>}
                            {canDelete && <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => handleDelete(row)} className="text-xs text-destructive gap-2">
                                <Trash2 className="h-3.5 w-3.5" /> Hapus
                              </DropdownMenuItem>
                            </>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground text-center">
        💡 File yang di-export tersimpan di folder <span className="font-semibold">Downloads</span> browser Anda (mis. <code>~/Downloads</code> atau <code>C:\Users\&lt;user&gt;\Downloads</code>).
      </p>

      <QuotationFormDialog open={formOpen} onOpenChange={setFormOpen} onSaved={fetchRows} />
      <QuotationHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        quotationId={historyTarget?.id || null}
        quotationNumber={historyTarget?.quotation_number}
      />
    </div>
  );
}