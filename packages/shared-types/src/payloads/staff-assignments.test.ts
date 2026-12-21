import { expect, it } from 'vitest';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  LEGACY_PERMISSION_ALIASES,
  normalizeCustomRolePermissions,
} from './org-access';
import { inStaffListView, missingStaffPermissions } from './staff-assignments';

it('says which permissions someone lacks for a family or a classroom', () => {
  expect(missingStaffPermissions('family', [])).toEqual(['support.answer']);
  expect(missingStaffPermissions('family', BUILTIN_ROLE_PERMISSIONS.staff)).toEqual([]);
  expect(missingStaffPermissions('classroom', ['messages.view'])).toEqual([
    'classrooms.attendance',
  ]);
});

it('lets Owner and Admin assign by default, and any role an organization chooses', () => {
  expect(BUILTIN_ROLE_PERMISSIONS.owner).toContain('staff.assign');
  expect(BUILTIN_ROLE_PERMISSIONS.admin).toContain('staff.assign');
  expect(BUILTIN_ROLE_PERMISSIONS.staff).not.toContain('staff.assign');
  expect(CUSTOM_ROLE_PERMISSION_KEYS).toContain('staff.assign');
  expect(normalizeCustomRolePermissions(['staff.assign'])).toEqual(['staff.assign']);
  // A role stored before people were split into actions never meant this.
  expect(LEGACY_PERMISSION_ALIASES['users.manage']).not.toContain('staff.assign');
});

it('puts a family in the views that fit who looks after it', () => {
  const lead = {
    profileId: 'p',
    displayName: 'Sam',
    avatarUrl: null,
    active: true,
    awayUntil: null,
  };
  expect(inStaffListView({ lead, mine: 'team' }, 'mine')).toBe(true);
  expect(inStaffListView({ lead, mine: null }, 'mine')).toBe(false);
  expect(inStaffListView({ lead, mine: null }, 'needs-lead')).toBe(false);
  expect(
    inStaffListView({ lead: { ...lead, active: false }, mine: null }, 'needs-lead'),
  ).toBe(true);
  // Someone away comes back.
  expect(
    inStaffListView(
      { lead: { ...lead, awayUntil: '2026-01-31' }, mine: null },
      'needs-lead',
    ),
  ).toBe(false);
  // Nobody assigned: it isn't in the summary at all.
  expect(inStaffListView(undefined, 'needs-lead')).toBe(true);
  expect(inStaffListView(undefined, 'mine')).toBe(false);
});
