import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { Loader2, FilePlus2, Pencil, ArrowRightLeft, Download, Trash2, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  quotationId: string | null;
  quotationNumber?: string;
}

interface Row {
  id: string;
  action: 'created' | 'updated' | 'status_changed' | 'exported' | 'deleted';
  from_value: string | null;
  to_value: string | null;
  user_name: string | null;
  details: any;
  created_at: string;
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', sent: 'Terkirim', accepted: 'Diterima', rejected: 'Ditolak', expired: 'Kadaluarsa',
};

const ACTION_META = {
  created: { icon: FilePlus2, label: 'Dibuat', color: 'bg-blue-500' },
  updated: { icon: Pencil, label: 'Diubah', color: 'bg-slate-500' },
  status_changed: { icon: ArrowRightLeft, label: 'Status', color: 'bg-amber-500' },
  exported: { icon: Download, label: 'Diekspor', color: 'bg-emerald-500' },
  deleted: { icon: Trash2, label: 'Dihapus', color: 'bg-rose-500' },
} as const;

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}d yang lalu`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m yang lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}j yang lalu`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}h yang lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function QuotationHistoryDialog({ open, onOpenChange, quotationId, quotationNumber }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !quotationId) return;
    (async () => {
      setLoading(true);
      const { data } = await (supabase as any)
        .from('quotation_activity_log')
        .select('id, action, from_value, to_value, user_name, details, created_at')
        .eq('quotation_id', quotationId)
        .order('created_at', { ascending: false });
      setRows((data as Row[]) || []);
      setLoading(false);
    })();
  }, [open, quotationId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">Histori Aktivitas</DialogTitle>
          {quotationNumber && <p className="text-xs text-muted-foreground font-mono">{quotationNumber}</p>}
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <p className="text-center py-8 text-sm text-muted-foreground">Belum ada aktivitas tercatat.</p>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto space-y-3 pr-2">
            {rows.map(r => {
              const meta = ACTION_META[r.action] || ACTION_META.updated;
              const Icon = meta.icon;
              let description = '';
              if (r.action === 'status_changed') {
                description = `${STATUS_LABEL[r.from_value || ''] || r.from_value || '—'} → ${STATUS_LABEL[r.to_value || ''] || r.to_value || '—'}`;
              } else if (r.action === 'exported') {
                description = `Format: ${(r.to_value || '').toUpperCase()}`;
              } else if (r.action === 'created') {
                description = r.details?.title ? `Perihal: ${r.details.title}` : '';
              }
              return (
                <div key={r.id} className="flex gap-3 items-start border-l-2 border-border pl-3 pb-1">
                  <div className={`${meta.color} text-white rounded-full p-1.5 shrink-0 -ml-[19px]`}>
                    <Icon className="h-3 w-3" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">{meta.label}</Badge>
                      <span className="text-xs font-medium">{r.user_name || 'System'}</span>
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                        <Clock className="h-2.5 w-2.5" /> {timeAgo(r.created_at)}
                      </span>
                    </div>
                    {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}