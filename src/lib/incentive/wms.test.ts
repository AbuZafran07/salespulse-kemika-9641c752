import { describe, expect, it } from 'vitest';
import { wmsSoUrl } from './wms';

describe('wmsSoUrl', () => {
  const base = 'https://wms.example.com';
  it('prefers the WMS uuid', () => {
    expect(wmsSoUrl('SO/20260326.01', '30000000-0000-0000-0000-0000000000b1', base))
      .toBe('https://wms.example.com/sales-order?id=30000000-0000-0000-0000-0000000000b1');
  });
  it('falls back to the encoded SO number for older SOs', () => {
    expect(wmsSoUrl('SO/20260326.01', null, base)).toBe('https://wms.example.com/sales-order?so=SO%2F20260326.01');
  });
  it('returns null when WMS_URL is not configured or there is nothing to link', () => {
    expect(wmsSoUrl('SO-1', null, null)).toBeNull();
    expect(wmsSoUrl(null, null, base)).toBeNull();
  });
});
