import { describe, expect, it } from 'vitest';
import {
  areaPermissions,
  BILLING_PERMISSION_KEYS,
  BUILTIN_ROLE_PERMISSIONS,
  isBillingPermissionKey,
  CUSTOM_ROLE_PERMISSION_KEYS,
  ORG_PERMISSION_AREAS,
  ORG_PERMISSION_KEYS,
  ORG_PERMISSION_SECTIONS,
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

  it('never lets roles be switched on a role, but lets billing be', () => {
    expect(CUSTOM_ROLE_PERMISSION_KEYS).not.toContain('roles.manage');
    expect(CUSTOM_ROLE_PERMISSION_KEYS).toEqual(
      expect.arrayContaining([...BILLING_PERMISSION_KEYS]),
    );
    expect(isBillingPermissionKey('billing.refund')).toBe(true);
    expect(isBillingPermissionKey('users.view')).toBe(false);
  });

  it('makes each billing action need billing view', () => {
    expect(requiredViewPermission('billing.refund')).toBe('billing.view');
    expect(requiredViewPermission('billing.settings')).toBe('billing.view');
  });

  it('makes each classroom action need classroom view', () => {
    expect(requiredViewPermission('classrooms.schedule')).toBe('classrooms.view');
    expect(requiredViewPermission('classrooms.view')).toBeNull();
    expect(requiredViewPermission('users.remove')).toBe('users.view');
    expect(requiredViewPermission('assessments.grade')).toBe('assessments.view');
    // Settings pages stand alone.
    expect(requiredViewPermission('settings.tools')).toBeNull();
  });
});

describe('normalizeCustomRolePermissions', () => {
  it('expands the legacy classrooms permission to every classroom action', () => {
    expect(normalizeCustomRolePermissions(['classrooms.manage'])).toEqual(CLASSROOMS);
  });

  it('expands every legacy area permission to its actions', () => {
    expect(
      normalizeCustomRolePermissions([
        'users.manage',
        'channels.manage',
        'assessments.manage',
        'settings.manage',
      ]),
    ).toEqual([
      ...areaPermissions('users'),
      ...areaPermissions('channels'),
      ...areaPermissions('assessments'),
      ...areaPermissions('settings'),
    ]);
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
      'users.view',
      'users.invite',
      'users.update',
      'users.remove',
      ...CLASSROOMS,
      'channels.view',
      'channels.create',
      'channels.update',
      'channels.archive',
      'messages.view',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'support.answer',
      'sessions.host',
    ]);
  });

  it('keeps reading every conversation off the default Admin set', () => {
    const admin = resolveOrgPermissions({ roles: ['admin'] });
    expect(admin).not.toContain('messages.view');
    expect(admin).toEqual(expect.arrayContaining(['messages.post', 'messages.moderate']));
    expect(resolveOrgPermissions({ roles: ['owner'] })).toContain('messages.view');
  });

  it('keeps who reviews, answers support and hosts as it was before these were permissions', () => {
    const admin = resolveOrgPermissions({ roles: ['admin'] });
    expect(admin).toEqual(expect.arrayContaining(['messages.review', 'sessions.host']));
    // Only Staff answered support questions.
    expect(admin).not.toContain('support.answer');
    expect(resolveOrgPermissions({ roles: ['staff'] })).toEqual(
      expect.arrayContaining(['messages.review', 'support.answer', 'sessions.host']),
    );
    for (const role of ['educator', 'guardian', 'child'] as const) {
      expect(resolveOrgPermissions({ roles: [role] })).toEqual([]);
    }
  });

  it('uses a custom role instead of the organization’s Staff set', () => {
    expect(
      resolveOrgPermissions({
        roles: ['staff'],
        builtinOverrides: { staff: ['users.view'] },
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
    // A billing grant is full billing access.
    expect(
      resolveOrgPermissions({ roles: ['staff'], billingGranted: true }).filter(
        isBillingPermissionKey,
      ),
    ).toEqual(BILLING_PERMISSION_KEYS);
  });

  it('lets a role carry part of billing', () => {
    expect(
      resolveOrgPermissions({
        roles: ['staff'],
        customRolePermissions: ['billing.refund'],
      }),
    ).toEqual(['billing.view', 'billing.refund']);
    expect(
      resolveOrgPermissions({ roles: ['admin'] }).filter(isBillingPermissionKey),
    ).toEqual([]);
  });
});

describe('canOpenPermissionArea', () => {
  it('opens classrooms with view and single-key areas with their key', () => {
    expect(canOpenPermissionArea(['classrooms.view'], 'classrooms')).toBe(true);
    expect(canOpenPermissionArea(['classrooms.schedule'], 'classrooms')).toBe(false);
    expect(canOpenPermissionArea(['users.invite'], 'users')).toBe(false);
    expect(canOpenPermissionArea(['activity.view'], 'activity')).toBe(true);
    expect(canOpenPermissionArea(['settings.subjects'], 'settings')).toBe(true);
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

describe('ORG_PERMISSION_SECTIONS', () => {
  it('shows every permission once', () => {
    const shown = ORG_PERMISSION_SECTIONS.flatMap(({ permissions }) => permissions);
    expect([...shown].sort()).toEqual([...ORG_PERMISSION_KEYS].sort());
  });

  it('only changes where a permission is shown, not what it needs or who holds it', () => {
    expect(requiredViewPermission('roles.manage')).toBeNull();
    expect(requiredViewPermission('sessions.host')).toBeNull();
    expect(BUILTIN_ROLE_PERMISSIONS.staff).not.toContain('roles.manage');
  });
});
