import { useState, useRef, useMemo, DragEvent } from 'react';
import { Deal, DealStage, Segment, formatIDRFull, formatDate } from '@/types/sales';
import { CalendarClock, MapPin, Percent, Building2, Package, User } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { DealDetailDialog } from '@/components/pipeline/DealDetailDialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/StatusBadge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { Pencil, Trash2, GripVertical, Search, Filter, X, Copy, ChevronDown, Users } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { StageTransitionDialog } from '@/components/pipeline/StageTransitionDialog';
import { InvoiceTransitionDialog } from '@/components/pipeline/InvoiceTransitionDialog';
import { DeleteDealRequestDialog } from '@/components/pipeline/DeleteDealRequestDialog';
import { LostDealDialog } from '@/components/pipeline/LostDealDialog';
import { LostReason } from '@/types/sales';

const stageOrder: DealStage[] = ['prospect', 'quotation', 'negotiation', 'po_secured', 'invoice_issued', 'canceled', 'lost'];
const stageLabels: Record<string, string> = {
  prospect: 'Prospect',
  quotation: 'Quotation',
  negotiation: 'Negotiation',
  po_secured: 'PO Secured/Won',
  invoice_issued: 'Invoice Issued',
  canceled: 'Canceled',
  lost: 'Lost',
};
const stageColors: Record<string, 'green' | 'yellow' | 'red'> = {
  prospect: 'red',
  quotation: 'yellow',
  negotiation: 'yellow',
  po_secured: 'green',
  invoice_issued: 'green',
  canceled: 'red',
  lost: 'red',
};

const stageBgColors: Record<string, string> = {
  prospect: 'bg-background border-border',
  quotation: 'bg-background border-border',
  negotiation: 'bg-background border-border',
  po_secured: 'bg-background border-border',
  invoice_issued: 'bg-background border-border',
  canceled: 'bg-background border-border',
  lost: 'bg-background border-border',
};

const stageHeaderColors: Record<string, string> = {
  prospect: 'bg-gradient-to-r from-indigo-700 to-indigo-500',
  quotation: 'bg-gradient-to-r from-amber-600 to-amber-400',
  negotiation: 'bg-gradient-to-r from-orange-700 to-orange-500',
  po_secured: 'bg-gradient-to-r from-sky-700 to-sky-500',
  invoice_issued: 'bg-gradient-to-r from-emerald-700 to-emerald-500',
  canceled: 'bg-gradient-to-r from-slate-600 to-slate-400',
  lost: 'bg-gradient-to-r from-rose-800 to-rose-600',
};

import { AccountPIC } from '@/components/pipeline/DealDetailDialog';

interface KanbanBoardProps {
  deals: Deal[];
  getAccountName: (accountId: string) => string;
  getAccountPIC?: (accountId: string) => AccountPIC | undefined;
  getSalesName?: (salesId: string) => string;
  onEdit?: (deal: Deal) => void;
  onDelete?: (deal: Deal, reason: string) => void;
  onDuplicate?: (deal: Deal) => void;
  onStageChange?: (dealId: string, newStage: DealStage, extraData?: { poNumber?: string; closeDate?: string; lostReason?: LostReason; lostNotes?: string }) => void;
  readOnly?: boolean;
}

const segmentOptions: { value: string; label: string }[] = [
  { value: 'B2G', label: 'B2G' },
  { value: 'B2B', label: 'B2B' },
  { value: 'B2C', label: 'B2C/e-Commerce' },
];

const stageFilterOptions = stageOrder.map(s => ({ value: s, label: stageLabels[s] }));

function getMonthOptions(): { value: string; label: string }[] {
  const months = [];
  const now = new Date();
  for (let i = -6; i <= 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('id-ID', { year: 'numeric', month: 'short' });
    months.push({ value: val, label });
  }
  return months;
}

interface MultiSelectCheckboxProps {
  icon?: React.ReactNode;
  placeholder: string;
  widthClass?: string;
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (v: string) => void;
  onClear: () => void;
}

function MultiSelectCheckbox({ icon, placeholder, widthClass = 'w-[150px]', options, selected, onToggle, onClear }: MultiSelectCheckboxProps) {
  const label = selected.length === 0
    ? placeholder
    : selected.length === 1
      ? (options.find(o => o.value === selected[0])?.label ?? placeholder)
      : `${selected.length} selected`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className={cn('h-8 text-xs justify-between font-normal', widthClass)}>
          <span className="inline-flex items-center truncate gap-1">
            {icon}
            <span className="truncate">{label}</span>
          </span>
          <ChevronDown className="h-3 w-3 opacity-60 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-1" align="start">
        <div className="max-h-64 overflow-y-auto">
          {options.length === 0 ? (
            <div className="px-2 py-3 text-xs text-muted-foreground text-center">No options</div>
          ) : options.map(o => {
            const checked = selected.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => onToggle(o.value)}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-accent text-left"
              >
                <Checkbox checked={checked} className="pointer-events-none" />
                <span className="truncate">{o.label}</span>
              </button>
            );
          })}
        </div>
        {selected.length > 0 && (
          <div className="border-t mt-1 pt-1">
            <button
              type="button"
              onClick={onClear}
              className="w-full text-left px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent rounded inline-flex items-center"
            >
              <X className="h-3 w-3 mr-1" /> Clear selection
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function KanbanBoard({ deals, getAccountName, getAccountPIC, getSalesName, onEdit, onDelete, onDuplicate, onStageChange, readOnly }: KanbanBoardProps) {
  // Generate stable color map per sales person
  const salesColorMap = useMemo(() => {
    const palette = [
      { bg: 'hsla(210, 55%, 92%, 0.6)', border: 'hsl(210, 60%, 45%)' },
      { bg: 'hsla(174, 50%, 90%, 0.6)', border: 'hsl(174, 55%, 35%)' },
      { bg: 'hsla(270, 45%, 92%, 0.6)', border: 'hsl(270, 50%, 50%)' },
      { bg: 'hsla(35, 60%, 90%, 0.6)', border: 'hsl(35, 65%, 42%)' },
      { bg: 'hsla(350, 50%, 92%, 0.6)', border: 'hsl(350, 55%, 48%)' },
      { bg: 'hsla(150, 45%, 90%, 0.6)', border: 'hsl(150, 50%, 35%)' },
      { bg: 'hsla(230, 50%, 92%, 0.6)', border: 'hsl(230, 55%, 50%)' },
      { bg: 'hsla(15, 55%, 91%, 0.6)', border: 'hsl(15, 60%, 45%)' },
      { bg: 'hsla(190, 50%, 90%, 0.6)', border: 'hsl(190, 55%, 38%)' },
      { bg: 'hsla(315, 40%, 92%, 0.6)', border: 'hsl(315, 45%, 48%)' },
    ];
    const ids = [...new Set(deals.map(d => d.salesId))].sort();
    const map = new Map<string, { bg: string; border: string }>();
    ids.forEach((id, i) => map.set(id, palette[i % palette.length]));
    return map;
  }, [deals]);

  const [dragOverStage, setDragOverStage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Deal | null>(null);
  const [detailDeal, setDetailDeal] = useState<Deal | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<string[]>([]);
  const [salesFilter, setSalesFilter] = useState<string[]>([]);
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [stageConfirm, setStageConfirm] = useState<{ deal: Deal; targetStage: DealStage } | null>(null);
  const dragDealId = useRef<string | null>(null);

  const monthOptions = useMemo(() => getMonthOptions(), []);

  const salesOptions = useMemo(() => {
    const ids = [...new Set(deals.map(d => d.salesId))];
    return ids
      .map(id => ({ value: id, label: getSalesName ? getSalesName(id) : id }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [deals, getSalesName]);

  const toggle = (setter: React.Dispatch<React.SetStateAction<string[]>>) => (v: string) =>
    setter(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]);

  const filteredDeals = useMemo(() => {
    return deals.filter(d => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = d.name.toLowerCase().includes(q);
        const matchAccount = getAccountName(d.accountId).toLowerCase().includes(q);
        const matchRef = (d.referenceNumber || '').toLowerCase().includes(q);
        const matchSO = (d.wmsSoNumber || '').toLowerCase().includes(q);
        const matchPO = (d.poNumber || '').toLowerCase().includes(q);
        const matchInv = (d.arInvoiceNumber || '').toLowerCase().includes(q);
        if (!matchName && !matchAccount && !matchRef && !matchSO && !matchPO && !matchInv) return false;
      }
      if (segmentFilter.length > 0 && !segmentFilter.includes(d.segment)) return false;
      if (salesFilter.length > 0 && !salesFilter.includes(d.salesId)) return false;
      if (stageFilter.length > 0 && !stageFilter.includes(d.stage)) return false;
      if (monthFilter.length > 0) {
        // Use expectedCloseDate only (no createdAt fallback) — must align with
        // the "All Open Deals" table which only filters by expectedCloseDate.
        const dealDate = d.expectedCloseDate;
        if (!dealDate) return false;
        const dt = new Date(dealDate);
        const dealMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        if (!monthFilter.includes(dealMonth)) return false;
      }
      return true;
    });
  }, [deals, searchQuery, segmentFilter, salesFilter, stageFilter, monthFilter, getAccountName]);

  const hasActiveFilters = !!searchQuery || segmentFilter.length > 0 || salesFilter.length > 0 || stageFilter.length > 0 || monthFilter.length > 0;

  const kanbanData = stageOrder.map(stage => {
    const stageDeals = filteredDeals.filter(d => d.stage === stage);
    // Default sort: ascending by relevant date per stage
    // - prospect/quotation/negotiation → createdAt
    // - po_secured → PO date (stored in expectedCloseDate when PO secured)
    // - invoice_issued → arInvoiceDate
    const getSortDate = (d: typeof stageDeals[number]): string => {
      if (stage === 'po_secured') return d.expectedCloseDate || d.createdAt || '';
      if (stage === 'invoice_issued') return d.arInvoiceDate || d.expectedCloseDate || d.createdAt || '';
      return d.createdAt || '';
    };
    const isDescending = stage === 'po_secured' || stage === 'invoice_issued';
    stageDeals.sort((a, b) => {
      const da = getSortDate(a);
      const db = getSortDate(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return isDescending ? db.localeCompare(da) : da.localeCompare(db);
    });
    const totalValue = stageDeals.reduce((s, d) => s + d.value, 0);
    return { stage, label: stageLabels[stage], color: stageColors[stage], deals: stageDeals, totalValue };
  });

  const handleDragStart = (e: DragEvent, dealId: string) => {
    dragDealId.current = dealId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dealId);
  };

  const handleDragOver = (e: DragEvent, stage: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverStage(stage);
  };

  const handleDragLeave = () => {
    setDragOverStage(null);
  };

  const finalStages: DealStage[] = ['po_secured', 'invoice_issued', 'canceled', 'lost'];
  const formStages: DealStage[] = ['po_secured', 'invoice_issued'];

  const handleDrop = (e: DragEvent, targetStage: string) => {
    e.preventDefault();
    setDragOverStage(null);
    const dealId = dragDealId.current;
    if (dealId && onStageChange) {
      const deal = deals.find(d => d.id === dealId);
      if (deal && deal.stage !== targetStage) {
        if (formStages.includes(targetStage as DealStage)) {
          setStageConfirm({ deal, targetStage: targetStage as DealStage });
        } else if (finalStages.includes(targetStage as DealStage)) {
          setStageConfirm({ deal, targetStage: targetStage as DealStage });
        } else {
          onStageChange(dealId, targetStage as DealStage);
        }
      }
    }
    dragDealId.current = null;
  };

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <CardTitle className="text-sm font-semibold">Pipeline Kanban</CardTitle>
              {hasActiveFilters && (
                <span className="text-xs text-muted-foreground font-normal">
                  {filteredDeals.filter(d => !['canceled', 'lost'].includes(d.stage)).length} open / {filteredDeals.length} total / {deals.length} all deals
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Cari deal, akun, REF, SO, PO, atau invoice..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <MultiSelectCheckbox
                icon={<Filter className="h-3 w-3 mr-1 text-muted-foreground" />}
                placeholder="All Segments"
                widthClass="w-[150px]"
                options={segmentOptions}
                selected={segmentFilter}
                onToggle={toggle(setSegmentFilter)}
                onClear={() => setSegmentFilter([])}
              />
              <MultiSelectCheckbox
                icon={<Users className="h-3 w-3 mr-1 text-muted-foreground" />}
                placeholder="All Sales Person"
                widthClass="w-[170px]"
                options={salesOptions}
                selected={salesFilter}
                onToggle={toggle(setSalesFilter)}
                onClear={() => setSalesFilter([])}
              />
              <MultiSelectCheckbox
                placeholder="All Stages"
                widthClass="w-[150px]"
                options={stageFilterOptions}
                selected={stageFilter}
                onToggle={toggle(setStageFilter)}
                onClear={() => setStageFilter([])}
              />
              <MultiSelectCheckbox
                placeholder="All Months"
                widthClass="w-[150px]"
                options={monthOptions}
                selected={monthFilter}
                onToggle={toggle(setMonthFilter)}
                onClear={() => setMonthFilter([])}
              />
              {hasActiveFilters && (
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => { setSearchQuery(''); setSegmentFilter([]); setSalesFilter([]); setStageFilter([]); setMonthFilter([]); }}>
                  <X className="h-3 w-3 mr-1" /> Clear
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0 pb-4">
          <ScrollArea className="w-full">
            <div className="flex gap-4 px-4 pb-2" style={{ width: 'max-content' }}>
              {kanbanData.map(col => (
                <div
                  key={col.stage}
                  style={{ width: 290, minWidth: 290, maxWidth: 290 }}
                  className={`flex flex-col shrink-0 rounded-xl border transition-all ${stageBgColors[col.stage]} ${dragOverStage === col.stage ? 'ring-2 ring-primary ring-offset-2' : ''}`}
                  onDragOver={(e) => handleDragOver(e, col.stage)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, col.stage)}
                >
                  {/* Column Header - colored bar */}
                  <div className={`py-2.5 ${stageHeaderColors[col.stage]} rounded-t-xl px-[12px]`}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-white truncate">{col.label}</span>
                      <span className="text-xs font-bold text-white bg-white/20 rounded-full px-2 py-0.5 shrink-0">{col.deals.length}</span>
                    </div>
                    <p className="text-white/80 truncate mt-0.5 font-bold text-xs">{formatIDRFull(col.totalValue)}</p>
                  </div>

                  <ScrollArea showHorizontalScrollbar={false} className="max-h-[calc(100vh-340px)] w-full [&>div>div]:!overflow-x-hidden">
                  <div className="p-3 space-y-2.5">
                    {col.deals.length === 0 ? (
                      <p className="text-xs text-muted-foreground text-center py-6">No deals</p>
                    ) : (
                      col.deals.map(d => (
                        <TooltipProvider key={d.id} delayDuration={500}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                        <div
                          draggable={!readOnly}
                          onDragStart={(e) => !readOnly && handleDragStart(e, d.id)}
                          className={`rounded-lg shadow-sm p-2 overflow-hidden box-border flex flex-col ${readOnly ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'} hover:shadow-lg transition-shadow group`}
                          style={{ width: 264, minWidth: 264, maxWidth: 264, height: 140, minHeight: 140, maxHeight: 140, backgroundColor: salesColorMap.get(d.salesId)?.bg || 'hsl(var(--card))', border: `1.5px solid ${salesColorMap.get(d.salesId)?.border || 'hsl(var(--border))'}` }}
                          onClick={(e) => { if ((e.target as HTMLElement).closest('button')) return; setDetailDeal(d); }}
                        >
                        {/* Main content area */}
                        <div className="flex-1 space-y-0.5 min-h-0 overflow-hidden">
                          {/* 1. Header - Account Name */}
                          <div className="flex items-start justify-between gap-1 overflow-hidden">
                            <p
                              className="text-[12px] text-primary font-bold leading-tight line-clamp-1 flex-1 min-w-0"
                              title={getAccountName(d.accountId)}
                            >
                              {getAccountName(d.accountId)}
                            </p>
                            <div className="flex items-center gap-0 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                              {onDuplicate && (
                                <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={(e) => { e.stopPropagation(); onDuplicate(d); }} title="Duplikasi deal">
                                  <Copy className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                                </Button>
                              )}
                              {onEdit && (
                                <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={(e) => { e.stopPropagation(); onEdit(d); }}>
                                  <Pencil className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                                </Button>
                              )}
                              {onDelete && (
                                <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={(e) => { e.stopPropagation(); setDeleteTarget(d); }}>
                                  <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                                </Button>
                              )}
                            </div>
                          </div>

                          {/* 1b. Reference / WMS SO Number badge */}
                          {(d.wmsSoNumber || d.referenceNumber) && (
                            <div className="flex items-center gap-1 overflow-hidden">
                              {d.wmsSoNumber ? (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1 py-0 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 truncate"
                                  title={`SO WMS: ${d.wmsSoNumber}${d.wmsSoDate ? ' (' + d.wmsSoDate + ')' : ''}`}
                                >
                                  ✓ {d.wmsSoNumber}
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1 py-0 rounded bg-muted text-muted-foreground truncate"
                                  title={`No. Referensi: ${d.referenceNumber} (akan diganti No. SO setelah approve di WMS)`}
                                >
                                  {d.referenceNumber}
                                </span>
                              )}
                              {/* AR Invoice badge */}
                              {d.arInvoiceNumber && (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1 py-0 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 truncate"
                                  title={`No. Invoice: ${d.arInvoiceNumber}${d.arInvoiceDate ? ' (' + d.arInvoiceDate + ')' : ''}`}
                                >
                                  📄 {d.arInvoiceNumber}
                                </span>
                              )}
                              {/* AR Status badge */}
                              {d.arStatus === 'paid' && (
                                <span className="inline-flex items-center text-[9px] font-bold px-1 py-0 rounded bg-emerald-500 text-white" title={`LUNAS pada ${d.arPaidDate || ''}`}>
                                  ✓ LUNAS
                                </span>
                              )}
                              {d.arStatus === 'partial_paid' && (
                                <span className="inline-flex items-center text-[9px] font-bold px-1 py-0 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" title="Pembayaran sebagian">
                                  Partial
                                </span>
                              )}
                              {d.arStatus === 'overdue' && (
                                <span className="inline-flex items-center text-[9px] font-bold px-1 py-0 rounded bg-rose-500 text-white" title="Overdue">
                                  Overdue
                                </span>
                              )}
                            </div>
                          )}

                          {/* 2. Location (optional) */}
                          {d.location && (
                            <div className="flex items-center gap-1 overflow-hidden">
                              <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                              <p className="text-[10px] text-muted-foreground line-clamp-1 min-w-0" title={d.location}>{d.location}</p>
                            </div>
                          )}

                          {/* 3. Products - inline */}
                          {d.products && d.products.length > 0 && (
                            <div className="flex items-center gap-1 overflow-hidden">
                              <Package className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                              <p
                                className="text-[10px] font-light text-muted-foreground line-clamp-1 leading-tight min-w-0"
                                title={d.products.map(p => `${p.productName} ×${p.qty}`).join(', ')}
                              >
                                {d.products.slice(0, 1).map(p => `${p.productName} ×${p.qty}`).join(', ')}
                                {d.products.length > 1 && ` +${d.products.length - 1}`}
                              </p>
                            </div>
                          )}

                          {/* 4. Value */}
                          <p className="text-[11px] font-bold text-foreground line-clamp-1" title={formatIDRFull(d.value)}>{formatIDRFull(d.value)}</p>
                        </div>

                        <div className="shrink-0 space-y-0.5 pt-0.5 border-t border-border/50 overflow-hidden">
                          <div className="flex items-center justify-between overflow-hidden">
                            <div className="flex items-center gap-1 text-destructive truncate">
                              <CalendarClock className="h-3 w-3 shrink-0" />
                              <p className="text-[10px] font-bold leading-none truncate">{formatDate(d.expectedCloseDate)}</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                              {d.expectedMargin != null && d.expectedMargin > 0 && (
                                <span className="text-muted-foreground font-semibold">M:{d.expectedMargin}%</span>
                              )}
                              <span
                                className={`font-bold ${
                                  d.probability === 100 ? 'text-emerald-600 dark:text-emerald-400'
                                  : d.probability >= 80 ? 'text-blue-600 dark:text-blue-400'
                                  : d.probability >= 50 ? 'text-yellow-600 dark:text-yellow-400'
                                  : d.probability > 0 ? 'text-purple-600 dark:text-purple-400'
                                  : 'text-red-600 dark:text-red-400'
                                }`}
                              >{d.probability}%</span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between overflow-hidden">
                            {getSalesName ? (
                              <div className="flex items-center gap-1 overflow-hidden min-w-0">
                                <User className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                                <p className="text-[10px] font-semibold text-muted-foreground truncate">{getSalesName(d.salesId)}</p>
                              </div>
                            ) : <div />}
                            {d.segment && (
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ml-1 ${
                                d.segment === 'B2G' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                                : d.segment === 'B2B' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                              }`}>
                                {d.segment}
                              </span>
                            )}
                          </div>
                        </div>
                        </div>
                            </TooltipTrigger>
                            <TooltipPrimitive.Portal>
                              <TooltipContent side="right" align="start" className="max-w-[320px] p-3 space-y-1.5 text-xs z-[9999]">
                                {/* 1. Account Name (header) */}
                                <p className="font-bold text-primary text-sm leading-snug">{getAccountName(d.accountId)}</p>

                                {/* Reference / SO Number */}
                                {d.wmsSoNumber ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                                      ✓ SO WMS: {d.wmsSoNumber}
                                    </span>
                                    {d.wmsSoDate && (
                                      <span className="text-[10px] text-muted-foreground">{d.wmsSoDate}</span>
                                    )}
                                  </div>
                                ) : d.referenceNumber ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                      Ref: {d.referenceNumber}
                                    </span>
                                    <span className="text-[9px] text-muted-foreground/70 italic">menunggu SO WMS</span>
                                  </div>
                                ) : null}

                                {/* 2. Location */}
                                {d.location && (
                                  <div className="flex items-center gap-1.5">
                                    <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                                    <span className="text-muted-foreground">{d.location}</span>
                                  </div>
                                )}

                                {/* Deal Name */}
                                <p className="text-[11px] font-semibold text-foreground">{d.name}</p>

                                {/* 3. Products - all items */}
                                {d.products && d.products.length > 0 && (
                                  <div className="space-y-0.5">
                                    <div className="flex items-start gap-1.5">
                                      <Package className="h-3 w-3 text-muted-foreground shrink-0 mt-0.5" />
                                      <div className="space-y-0.5">
                                        {d.products.map((p, i) => (
                                          <p key={i} className="text-muted-foreground leading-tight">
                                            {p.productName} × {p.qty} {p.unit}
                                            {p.pricePerUnit > 0 && <span className="ml-1 text-foreground/60">@ {formatIDRFull(p.pricePerUnit)}</span>}
                                          </p>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* 4. Value */}
                                <p className="font-bold text-foreground text-sm">{formatIDRFull(d.value)}</p>

                                {/* 5. Close Date + Margin + Probability */}
                                <div className="flex items-center justify-between pt-1 border-t border-border/50">
                                  <div className="flex items-center gap-1">
                                    <CalendarClock className="h-3 w-3 text-destructive shrink-0" />
                                    <span className="text-destructive font-bold">{formatDate(d.expectedCloseDate)}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {(d.expectedMargin != null && d.expectedMargin > 0) && (
                                      <span className="text-muted-foreground font-semibold">M:{d.expectedMargin}%</span>
                                    )}
                                    <span className="font-bold">{d.probability}%</span>
                                  </div>
                                </div>

                                {/* 6. Sales + Segment */}
                                <div className="flex items-center justify-between">
                                  {getSalesName ? (
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <User className="h-3 w-3 text-muted-foreground shrink-0" />
                                      <span className="text-muted-foreground truncate">{getSalesName(d.salesId)}</span>
                                    </div>
                                  ) : <div />}
                                  {d.segment && (
                                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ml-1 ${
                                      d.segment === 'B2G' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                                      : d.segment === 'B2B' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                    }`}>{d.segment}</span>
                                  )}
                                </div>

                                {/* Notes */}
                                {d.notes && <p className="text-muted-foreground italic border-t border-border/50 pt-1 break-words">{d.notes}</p>}
                              </TooltipContent>
                            </TooltipPrimitive.Portal>
                          </Tooltip>
                        </TooltipProvider>
                      ))
                    )}
                  </div>
                  </ScrollArea>
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Stage Transition Form for PO Secured */}
      {stageConfirm && stageConfirm.targetStage === 'po_secured' && (
        <StageTransitionDialog
          open={true}
          onOpenChange={(open) => !open && setStageConfirm(null)}
          dealName={stageConfirm.deal.name}
          targetStage={stageConfirm.targetStage}
          onConfirm={(data) => {
            if (onStageChange) {
              onStageChange(stageConfirm.deal.id, stageConfirm.targetStage, data);
            }
            setStageConfirm(null);
          }}
        />
      )}

      {/* Invoice Transition Form for Invoice Issued */}
      {stageConfirm && stageConfirm.targetStage === 'invoice_issued' && (
        <InvoiceTransitionDialog
          open={true}
          onOpenChange={(open) => !open && setStageConfirm(null)}
          deal={stageConfirm.deal}
          getAccountName={getAccountName}
          onConfirm={(data) => {
            if (onStageChange) {
              onStageChange(stageConfirm.deal.id, stageConfirm.targetStage, data);
            }
            setStageConfirm(null);
          }}
        />
      )}

      {/* Confirmation for Canceled */}
      <AlertDialog open={!!stageConfirm && stageConfirm?.targetStage === 'canceled'} onOpenChange={(open) => !open && setStageConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Konfirmasi Perpindahan Stage</AlertDialogTitle>
            <AlertDialogDescription>
              Apakah Anda yakin ingin memindahkan deal "{stageConfirm?.deal.name}" ke tahap <span className="font-semibold">Canceled</span>?
              <span className="block mt-1 text-xs text-destructive">Deal akan ditandai sebagai Canceled.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (stageConfirm && onStageChange) {
                  onStageChange(stageConfirm.deal.id, stageConfirm.targetStage);
                }
                setStageConfirm(null);
              }}
            >
              Ya, Pindahkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Lost Deal Dialog — requires reason */}
      <LostDealDialog
        open={!!stageConfirm && stageConfirm?.targetStage === 'lost'}
        onOpenChange={(open) => !open && setStageConfirm(null)}
        dealName={stageConfirm?.deal.name ?? ''}
        onConfirm={(data) => {
          if (stageConfirm && onStageChange) {
            onStageChange(stageConfirm.deal.id, 'lost', { lostReason: data.lostReason, lostNotes: data.lostNotes });
          }
          setStageConfirm(null);
        }}
      />

      {/* Delete Request Dialog */}
      {deleteTarget && onDelete && (
        <DeleteDealRequestDialog
          open={!!deleteTarget}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          dealName={deleteTarget.name}
          onSubmit={async (reason) => {
            onDelete(deleteTarget, reason);
          }}
        />
      )}

      <DealDetailDialog
        deal={detailDeal}
        open={!!detailDeal}
        onOpenChange={(open) => !open && setDetailDeal(null)}
        getAccountName={getAccountName}
        getSalesName={getSalesName}
        getAccountPIC={getAccountPIC}
      />
    </>
  );
}
