import { describe, expect, it } from 'vitest';

import {
  adminActionPermissions,
  adminPermissionCheck,
  firstAdminHref,
  permissionForAdminPath,
} from '@iconicedu/web/lib/admin/admin-permissions';

describe('admin permissions', () => {
  it('maps admin pages to the permission they need', () => {
    expect(permissionForAdminPath('attendance')).toBe('classrooms.attendance');
    expect(permissionForAdminPath('tools')).toBe('settings.tools');
    expect(permissionForAdminPath('users')).toBe('users.view');
    expect(permissionForAdminPath('settings/roles')).toBe('roles.manage');
    expect(permissionForAdminPath('settings/payments')).toBe('billing.settings');
    expect(permissionForAdminPath('billing')).toBe('billing.view');
    expect(permissionForAdminPath('nowhere')).toBeNull();
  });

  it('allows everything when access is unknown, and nothing extra otherwise', () => {
    expect(adminPermissionCheck(null)('billing.refund')).toBe(true);
    const can = adminPermissionCheck(['channels.view']);
    expect(can('channels.view')).toBe(true);
    expect(can('users.view')).toBe(false);
  });

  it('sends people to the first admin page they may open', () => {
    expect(firstAdminHref('/i', adminPermissionCheck(['channels.view']))).toBe(
      '/i/admin/channels',
    );
    expect(firstAdminHref('/i', adminPermissionCheck(['roles.manage']))).toBe(
      '/i/admin/settings/roles',
    );
    expect(firstAdminHref('/i', adminPermissionCheck([]))).toBeNull();
  });

  it('reads each classroom action from its own permission', () => {
    expect(
      adminActionPermissions(
        adminPermissionCheck(['classrooms.view', 'classrooms.update']),
      ).classrooms,
    ).toEqual({ create: false, update: true, archive: false, schedule: false });
    expect(adminActionPermissions(adminPermissionCheck(null)).classrooms).toEqual({
      create: true,
      update: true,
      archive: true,
      schedule: true,
    });
  });
});
