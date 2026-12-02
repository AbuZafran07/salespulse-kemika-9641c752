// Fixture PGlite untuk test modul insentif: menjalankan SQL migrasi asli di database terisolasi.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const auditSql = readFileSync('drizzle/migrations/0002_keep_deal_housekeeping_out_of_audit.sql', 'utf8');
export const INCENTIVE_MIGRATIONS = [
  'drizzle/migrations/0003_incentive_module_ledger.sql',
  'drizzle/migrations/0004_incentive_calc_and_workflow.sql',
  'drizzle/migrations/0005_run_pending_0003_0004_marker.sql',
  'drizzle/migrations/0006_incentive_export.sql',
  'drizzle/migrations/0007_run_pending_0006_marker.sql',
  'drizzle/migrations/0008_incentive_total_based_rules.sql',
  'drizzle/migrations/0009_run_pending_0008_marker.sql',
  'drizzle/migrations/0010_incentive_actual_ppn.sql',
].map((p) => readFileSync(p, 'utf8'));

const functionSql = (source: string, name: string) => {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}()`);
  const end = source.indexOf('$function$;', start);
  if (start < 0 || end < 0) throw new Error(`Missing function ${name}`);
  return source.slice(start, end + '$function$;'.length);
};

export async function createIncentiveDb(seed = ''): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    CREATE TYPE public.system_role AS ENUM ('super_admin','admin','staff','viewer');
    CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid UNIQUE, system_role public.system_role);
    CREATE FUNCTION public.has_system_role(_user_id uuid, _role public.system_role) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
      $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND system_role = _role) $$;
    CREATE TABLE public.audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_name text, record_id text, action text,
      old_data jsonb, new_data jsonb, changed_fields text[], changed_by uuid, changed_at timestamptz);
    CREATE TABLE public.profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid UNIQUE, full_name text);
    CREATE TABLE public.accounts (id uuid PRIMARY KEY, name text, segment text);
    CREATE TABLE public.deals (id uuid PRIMARY KEY, account_id uuid, sales_id uuid, segment text,
      reference_number text, updated_at timestamptz, days_in_stage int);
    CREATE TABLE public.download_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
      report_type text NOT NULL, report_name text NOT NULL, file_format text NOT NULL, file_name text NOT NULL,
      filters jsonb NOT NULL DEFAULT '{}'::jsonb, record_count integer NOT NULL DEFAULT 0, file_url text,
      created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.wms_sync_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_type text,
      reference_number text, wms_so_number text, payload jsonb, status text, created_at timestamptz DEFAULT now());
    ${functionSql(auditSql, 'update_updated_at_column')}
    ${functionSql(auditSql, 'audit_log_trigger')}
    ${seed}
  `);
  for (const sql of INCENTIVE_MIGRATIONS) await db.exec(sql);
  return db;
}

/** Jalankan query sebagai role tertentu dengan auth.uid() = uid. */
export async function queryAs<T>(
  db: PGlite, uid: string | null, role: 'authenticated' | 'service_role', sql: string,
) {
  await db.exec(`SET ROLE ${role}; SELECT set_config('test.uid', '${uid ?? ''}', false);`);
  try {
    return await db.query<T>(sql);
  } finally {
    await db.exec(`RESET ROLE; SELECT set_config('test.uid', '', false);`);
  }
}

/** Palsukan jam alur persetujuan. */
export async function setIncentiveNow(db: PGlite, isoTimestamp: string | null) {
  await db.exec(`CREATE OR REPLACE FUNCTION public.incentive_now() RETURNS timestamptz LANGUAGE sql STABLE AS
    $$ SELECT ${isoTimestamp ? `'${isoTimestamp}'::timestamptz` : 'now()'} $$`);
}
