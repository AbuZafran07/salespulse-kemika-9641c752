// Tautan ke SO di WMS. URL dasar dari env VITE_WMS_URL (tidak di-hardcode).
export const WMS_URL: string | null = (import.meta.env.VITE_WMS_URL as string | undefined)?.trim().replace(/\/+$/, '') || null;

/** {WMS_URL}/sales-order?id=<uuid>, atau ?so=<nomor SO> untuk SO lama tanpa wms_so_id. */
export function wmsSoUrl(soNumber: string | null | undefined, wmsSoId: string | null | undefined, base = WMS_URL): string | null {
  if (!base) return null;
  if (wmsSoId) return `${base}/sales-order?id=${encodeURIComponent(wmsSoId)}`;
  if (soNumber) return `${base}/sales-order?so=${encodeURIComponent(soNumber)}`;
  return null;
}

export function openWmsSo(soNumber: string | null | undefined, wmsSoId: string | null | undefined) {
  const url = wmsSoUrl(soNumber, wmsSoId);
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
}
