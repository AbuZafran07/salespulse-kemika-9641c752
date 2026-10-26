// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const { from, client } = vi.hoisted(() => {
  const from = vi.fn();
  return { from, client: { from } };
});
vi.mock('@lovable.dev/mcp-js', () => ({ defineTool: (definition: unknown) => definition }));
vi.mock('../supabase', () => ({ supabaseForUser: () => client }));
import tool from './list-deals';

async function list(rows: Record<string, unknown>[]) {
  const query = {
    select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: rows, error: null, count: rows.length }),
  };
  from.mockImplementation((table: string) => {
    if (table !== 'deals') throw new Error('Aging must not query restricted audit logs');
    return query;
  });
  const handler = tool.handler as unknown as (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[] }>;
  const result = await handler({ limit: 200, offset: 0 }, { isAuthenticated: () => true });
  return { body: JSON.parse(result.content[0].text), query };
}

describe('list_deals caller-visible stage aging', () => {
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('reports one day for an old deal moved yesterday without needing super-admin audit access', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-10-26T01:07:00Z'));
    const { body, query } = await list([{ id: 'deal', sales_id: null, created_at: '2026-06-01T00:00:00Z', stage_changed_at: '2026-10-25T01:07:00Z' }]);
    expect(body.deals[0].days_in_stage).toBe(1);
    expect(body.deals[0].last_stage_change_at).toBe('2026-10-25T01:07:00Z');
    expect(body.deals[0].days_in_stage_basis).toBe('stage_changed_at');
    expect(query.select.mock.calls[0][0].split(',')).toContain('stage_changed_at');
    expect(from).toHaveBeenCalledTimes(1);
  });

  it('labels creation fallback instead of claiming a verified stage change', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-10-26T01:07:00Z'));
    const { body } = await list([{ id: 'new', sales_id: null, created_at: '2026-10-24T01:07:00Z', stage_changed_at: null }]);
    expect(body.deals[0].days_in_stage).toBe(2);
    expect(body.deals[0].last_stage_change_at).toBeNull();
    expect(body.deals[0].days_in_stage_basis).toBe('created_at');
  });

  it('counts elapsed whole days rather than UTC midnight boundaries', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-10-26T01:07:00Z'));
    const { body } = await list([{ id: 'recent', sales_id: null, created_at: '2026-06-01T00:00:00Z', stage_changed_at: '2026-10-25T23:00:00Z' }]);
    expect(body.deals[0].days_in_stage).toBe(0);
  });

  it('returns all 200 stage ages without an audit query row cap', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-10-26T01:07:00Z'));
    const { body } = await list(Array.from({ length: 200 }, (_, id) => ({ id, sales_id: null, created_at: '2026-06-01T00:00:00Z', stage_changed_at: '2026-10-25T01:07:00Z' })));
    expect(body.deals).toHaveLength(200);
    expect(body.deals.every((d: { days_in_stage: number }) => d.days_in_stage === 1)).toBe(true);
    expect(from).toHaveBeenCalledTimes(1);
  });
});