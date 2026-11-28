import type { IncentivePeriodStatus } from './types';

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export const rp = (v: number | null | undefined) =>
  v == null ? '–' : `${v < 0 ? '−' : ''}Rp ${Math.abs(v).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`;

export const pct = (v: number | null | undefined, digits = 1) =>
  v == null ? '–' : `${(v * 100).toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;

/** Tarif kecil seperti 0,448% — tampilkan sampai 3 desimal tanpa nol di belakang. */
export const ratePct = (v: number) => `${(v * 100).toLocaleString('id-ID', { maximumFractionDigits: 3 })}%`;

export const periodLabel = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};

export const periodsOfYear = (year: number) =>
  Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

/** Periode berjalan dalam WIB (YYYY-MM). */
export const currentPeriodWib = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' })
    .formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
};

export const wibDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB' : '–';

export const wibDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium' }) : '–';

export const STATUS_LABEL: Record<IncentivePeriodStatus, string> = {
  open: 'Berjalan', locked: 'Dikunci', submitted: 'Diajukan', verified: 'Diverifikasi',
  hr_checked: 'Dicek HR', approved: 'Disetujui', paid: 'Dibayar', gugur: 'Gugur',
};

export const STATUS_ORDER: IncentivePeriodStatus[] = ['open', 'locked', 'submitted', 'verified', 'hr_checked', 'approved', 'paid'];

export const statusVariant = (s: IncentivePeriodStatus): 'default' | 'secondary' | 'destructive' | 'outline' =>
  s === 'gugur' ? 'destructive' : s === 'paid' || s === 'approved' ? 'default' : s === 'open' ? 'outline' : 'secondary';
