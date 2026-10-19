// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const original = readFileSync('drizzle/migrations/0001_deals_audit_trigger_and_days_in_stage.sql', 'utf8');
const fix = readFileSync('drizzle/migrations/0002_keep_deal_housekeeping_out_of_audit.sql', 'utf8');
const functionSql = (name: string) => {
  const start = original.indexOf(`CREATE OR REPLACE FUNCTION public.${name}()`);
  const end = original.indexOf('$function$;', start);
  if (start < 0 || end < 0) throw new Error(`Missing function ${name}`);
  return original.slice(start, end + '$function$;'.length);
};

describe('deals housekeeping database triggers', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
      CREATE TABLE public.audit_logs (
        table_name text, record_id text, action text, old_data jsonb,
        new_data jsonb, changed_fields text[], changed_by uuid, changed_at timestamptz
      );
      CREATE TABLE public.deals (
        id integer PRIMARY KEY, name text, stage text DEFAULT 'negotiation',
        created_at timestamptz DEFAULT '2026-06-01 00:00:00+00',
        stage_changed_at timestamptz DEFAULT '2026-06-01 00:00:00+00',
        updated_at timestamptz DEFAULT '2026-10-15 00:00:00+00', days_in_stage integer DEFAULT 0
      );
      CREATE TABLE public.accounts (id integer PRIMARY KEY, name text, updated_at timestamptz);
      CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
      ${functionSql('audit_log_trigger')}
      ${functionSql('track_deal_stage_change')}
      ${functionSql('refresh_deal_days_in_stage')}
      CREATE TRIGGER trg_track_deal_stage_change BEFORE UPDATE ON public.deals
        FOR EACH ROW EXECUTE FUNCTION public.track_deal_stage_change();
      CREATE TRIGGER update_deals_updated_at BEFORE UPDATE ON public.deals
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
      CREATE TRIGGER audit_deals AFTER INSERT OR UPDATE OR DELETE ON public.deals
        FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();
      CREATE TRIGGER update_accounts_updated_at BEFORE UPDATE ON public.accounts
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
      CREATE TRIGGER audit_accounts AFTER INSERT OR UPDATE OR DELETE ON public.accounts
        FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();
    `);
  }, 30000);
  afterAll(async () => { await db.close(); });

  it('reproduces the old nightly bug then applies the actual corrective migration', async () => {
    await db.exec(`INSERT INTO public.deals(id,name) VALUES (1,'Original'); DELETE FROM public.audit_logs;
      SELECT public.refresh_deal_days_in_stage();`);
    const { rows } = await db.query<{ changed_fields: string[] }>('SELECT changed_fields FROM public.audit_logs');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.changed_fields).toEqual(expect.arrayContaining(['updated_at', 'days_in_stage']));
    await db.exec(fix);
    await db.exec('DELETE FROM public.deals; DELETE FROM public.audit_logs;');
  });

  it('ages 650 deals without audit rows or last-updated/filter changes', async () => {
    await db.exec(`INSERT INTO public.deals(id,name) SELECT i,'Deal '||i FROM generate_series(1,650) i;
      DELETE FROM public.audit_logs;`);
    const { rows: refresh } = await db.query<{ count: number }>('SELECT public.refresh_deal_days_in_stage() AS count');
    expect(refresh[0]?.count).toBe(650);
    const { rows } = await db.query<{ aged: number; unchanged: number; recent: number; logs: number }>(`
      SELECT count(*) FILTER (WHERE days_in_stage = GREATEST(CURRENT_DATE - DATE '2026-06-01',0))::int AS aged,
        count(*) FILTER (WHERE updated_at = '2026-10-15 00:00:00+00')::int AS unchanged,
        count(*) FILTER (WHERE updated_at >= '2026-10-16 00:00:00+00')::int AS recent,
        (SELECT count(*)::int FROM public.audit_logs) AS logs FROM public.deals`);
    expect(rows[0]).toEqual({ aged: 650, unchanged: 650, recent: 0, logs: 0 });
    const { rows: repeat } = await db.query<{ count: number }>('SELECT public.refresh_deal_days_in_stage() AS count');
    expect(repeat[0]?.count).toBe(0);
  });

  it('ignores timestamp-only and no-op deal writes', async () => {
    await db.exec(`UPDATE public.deals SET updated_at=now() WHERE id=1;
      UPDATE public.deals SET name=name WHERE id=1;`);
    const { rows } = await db.query<{ logs: number; preserved: boolean }>(`
      SELECT (SELECT count(*)::int FROM public.audit_logs) AS logs,
        updated_at='2026-10-15 00:00:00+00' AS preserved FROM public.deals WHERE id=1`);
    expect(rows[0]).toEqual({ logs: 0, preserved: true });
  });

  it('still timestamps and audits real stage changes', async () => {
    await db.exec(`UPDATE public.deals SET stage='po_secured' WHERE id=1;`);
    const { rows } = await db.query<{ days_in_stage: number; stamped: boolean; changed_fields: string[] }>(`
      SELECT d.days_in_stage, d.updated_at > '2026-10-15 00:00:00+00' AS stamped, a.changed_fields
      FROM public.deals d JOIN public.audit_logs a ON a.record_id=d.id::text WHERE d.id=1`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.days_in_stage).toBe(0);
    expect(rows[0]?.stamped).toBe(true);
    expect(rows[0]?.changed_fields).toEqual(expect.arrayContaining(['stage', 'stage_changed_at']));
  });

  it('still audits ordinary business edits and deal inserts/deletes', async () => {
    await db.exec(`DELETE FROM public.audit_logs;
      UPDATE public.deals SET name='Edited' WHERE id=2;
      INSERT INTO public.deals(id,name) VALUES (651,'New'); DELETE FROM public.deals WHERE id=651;`);
    const { rows } = await db.query<{ action: string; changed_fields: string[] | null }>(`
      SELECT action,changed_fields FROM public.audit_logs ORDER BY record_id,action`);
    expect(rows.map(r => r.action)).toEqual(['UPDATE', 'DELETE', 'INSERT']);
    expect(rows[0]?.changed_fields).toContain('name');
  });

  it('retains the timestamp and audit behavior of other tables', async () => {
    await db.exec(`INSERT INTO public.accounts VALUES (1,'Customer','2026-10-15 00:00:00+00');
      DELETE FROM public.audit_logs; UPDATE public.accounts SET name=name WHERE id=1;`);
    const { rows } = await db.query<{ changed_fields: string[] }>(`
      SELECT changed_fields FROM public.audit_logs WHERE table_name='accounts'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.changed_fields).toEqual(['updated_at']);
  });
});