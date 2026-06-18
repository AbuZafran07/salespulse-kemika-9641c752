import { describe, it, expect } from 'vitest';
import { canManageAccounts } from './accountPermissions';

describe('canManageAccounts (UI gate mirroring RLS)', () => {
  describe('always allowed', () => {
    it('super_admin can manage even without accounts_editor flag', () => {
      expect(canManageAccounts({ system_role: 'super_admin' }, { accounts_editor: false })).toBe(true);
      expect(canManageAccounts({ system_role: 'super_admin' }, null)).toBe(true);
    });

    it('admin can manage even without accounts_editor flag', () => {
      expect(canManageAccounts({ system_role: 'admin' }, { accounts_editor: false })).toBe(true);
      expect(canManageAccounts({ system_role: 'admin' }, null)).toBe(true);
    });
  });

  describe('flag-based access (selective grant)', () => {
    it.each(['staff', 'user', 'operator', 'viewer', 'supervisor', 'manager'] as const)(
      'role=%s WITH accounts_editor=true → allowed',
      (role) => {
        expect(canManageAccounts({ system_role: role }, { accounts_editor: true })).toBe(true);
      },
    );

    it.each(['staff', 'user', 'operator', 'viewer', 'supervisor', 'manager'] as const)(
      'role=%s WITHOUT accounts_editor → blocked',
      (role) => {
        expect(canManageAccounts({ system_role: role }, { accounts_editor: false })).toBe(false);
        expect(canManageAccounts({ system_role: role }, { accounts_editor: null })).toBe(false);
        expect(canManageAccounts({ system_role: role }, {})).toBe(false);
        expect(canManageAccounts({ system_role: role }, null)).toBe(false);
      },
    );
  });

  describe('edge cases', () => {
    it('blocks when userRole is null and no flag', () => {
      expect(canManageAccounts(null, null)).toBe(false);
      expect(canManageAccounts(undefined, undefined)).toBe(false);
    });

    it('allows when userRole is null but profile.accounts_editor=true', () => {
      // RLS still re-checks server-side; UI just mirrors the OR-condition.
      expect(canManageAccounts(null, { accounts_editor: true })).toBe(true);
    });

    it('treats unknown roles as non-privileged (flag required)', () => {
      expect(canManageAccounts({ system_role: 'something_new' }, { accounts_editor: false })).toBe(false);
      expect(canManageAccounts({ system_role: 'something_new' }, { accounts_editor: true })).toBe(true);
    });
  });
});