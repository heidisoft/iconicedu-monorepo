import { describe, expect, it } from 'vitest';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  ORG_PERMISSION_AREAS,
  ORG_PERMISSION_KEYS,
  builtinRolePermissions,
  canOpenPermissionArea,
  normalizeCustomRolePermissions,
  requiredViewPermission,
  resolveOrgPermissions,
  setPermission,
} from './org-access';

const CLASSROOMS = ORG_PERMISSION_AREAS.find(
  ({ id }) => id === 'classrooms',
)!.permissions;

describe('permission catalogue', () => {
  it('lists every permission in exactly one area', () => {
    const inAreas = ORG_PERMISSION_AREAS.flatMap(({ permissions }) => permissions);
    expect([...inAreas].sort()).toEqual([...ORG_PERMISSION_KEYS].sort());
  });

  it('never lets roles or billing be switched on a role', () => {
    expect(CUSTOM_ROLE_PERMISSION_KEYS).not.toContain('roles.manage');
    expect(CUSTOM_ROLE_PERMISSION_KEYS).not.toContain('billing.manage');
  });

  it('makes each classroom action need classroom view', () => {
    expect(requiredViewPermission('classrooms.schedule')).toBe('classrooms.view');
    expect(requiredViewPermission('classrooms.view')).toBeNull();
    expect(requiredViewPermission('users.manage')).toBeNull();
  });
});

describe('normalizeCustomRolePermissions', () => {
  it('expands the legacy classrooms permission to every classroom action', () => {
    expect(normalizeCustomRolePermissions(['classrooms.manage'])).toEqual(CLASSROOMS);
  });

  it('adds view to an action and drops unknown or fixed keys', () => {
    expect(
      normalizeCustomRolePermissions([
        'classrooms.schedule',
        'billing.manage',
        'roles.manage',
        'nope',
        42,
        'classrooms.schedule',
      ]),
    ).toEqual(['classrooms.view', 'classrooms.schedule']);
  });
});

describe('builtinRolePermissions', () => {
  it('keeps the defaults without an override', () => {
    expect(builtinRolePermissions('staff')).toBe(BUILTIN_ROLE_PERMISSIONS.staff);
  });

  it('lets an organization narrow Staff to scheduling only', () => {
    expect(builtinRolePermissions('staff', { staff: ['classrooms.schedule'] })).toEqual([
      'classrooms.view',
      'classrooms.schedule',
    ]);
  });

  it('keeps roles & permissions on Admin whatever the override says', () => {
    const admin = builtinRolePermissions('admin', { admin: [] });
    expect(admin).toEqual(['roles.manage']);
  });

  it('never changes Owner', () => {
    expect(builtinRolePermissions('owner', { staff: [], admin: [] } as never)).toEqual(
      ORG_PERMISSION_KEYS,
    );
  });
});

describe('resolveOrgPermissions', () => {
  it('gives built-in staff every classroom action, as the old single key did', () => {
    expect(resolveOrgPermissions({ roles: ['staff'] })).toEqual([
      'users.manage',
      ...CLASSROOMS,
      'channels.manage',
    ]);
  });

  it('uses a custom role instead of the organization’s Staff set', () => {
    expect(
      resolveOrgPermissions({
        roles: ['staff'],
        builtinOverrides: { staff: ['users.manage'] },
        customRolePermissions: ['classrooms.attendance'],
      }),
    ).toEqual(['classrooms.view', 'classrooms.attendance']);
  });

  it('applies the organization’s Staff set when there is no custom role', () => {
    expect(
      resolveOrgPermissions({
        roles: ['staff'],
        builtinOverrides: { staff: ['classrooms.view'] },
      }),
    ).toEqual(['classrooms.view']);
  });

  it('adds billing only for a granted admin role', () => {
    expect(resolveOrgPermissions({ roles: ['educator'], billingGranted: true })).toEqual(
      [],
    );
    expect(resolveOrgPermissions({ roles: ['staff'], billingGranted: true })).toContain(
      'billing.manage',
    );
  });
});

describe('canOpenPermissionArea', () => {
  it('opens classrooms with view and single-key areas with their key', () => {
    expect(canOpenPermissionArea(['classrooms.view'], 'classrooms')).toBe(true);
    expect(canOpenPermissionArea(['classrooms.schedule'], 'classrooms')).toBe(false);
    expect(canOpenPermissionArea(['users.manage'], 'users')).toBe(true);
  });
});

describe('setPermission', () => {
  it('ticks view with an action, and clears the area when view goes', () => {
    const scheduling = setPermission([], 'classrooms.schedule', true);
    expect(scheduling).toEqual(['classrooms.view', 'classrooms.schedule']);
    expect(setPermission(scheduling, 'classrooms.view', false)).toEqual([]);
    expect(setPermission(scheduling, 'classrooms.schedule', false)).toEqual([
      'classrooms.view',
    ]);
  });
});
