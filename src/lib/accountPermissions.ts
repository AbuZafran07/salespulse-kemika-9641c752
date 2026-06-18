/**
 * Client-side mirror of the DB function `public.can_manage_accounts(uuid)`.
 *
 * Source of truth: `accounts` RLS policies + `can_manage_accounts` SQL function.
 * A user may insert/update/delete accounts when:
 *   - their system_role is 'super_admin' or 'admin', OR
 *   - their profile has `accounts_editor = true` (set by a Super Admin).
 *
 * Keep this in sync with the SQL function — both gates are evaluated server-side
 * by RLS, so this helper only controls UI affordances.
 */
export type SystemRole =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'staff'
  | 'user'
  | 'operator'
  | 'viewer'
  | string;

export interface AccountPermUserRole {
  system_role: SystemRole;
}

export interface AccountPermProfile {
  accounts_editor?: boolean | null;
}

export function canManageAccounts(
  userRole: AccountPermUserRole | null | undefined,
  profile: AccountPermProfile | null | undefined,
): boolean {
  const role = userRole?.system_role;
  if (role === 'super_admin' || role === 'admin') return true;
  return !!profile?.accounts_editor;
}