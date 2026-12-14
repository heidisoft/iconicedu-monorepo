import { describe, expect, it } from 'vitest';
import type { OrgPermissionKey } from '@iconicedu/shared-types';

import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { attentionRows, setupSteps, staffShortcuts } from './staff-home-model';

describe('attentionRows', () => {
  it('keeps the order, matches the count and opens the page to act on', () => {
    expect(
      attentionRows(
        [
          { kind: 'disputed_sessions', count: 1 },
          { kind: 'tutor_rates', count: 2 },
        ],
        'i',
      ).map(({ title, href }) => [title, href]),
    ).toEqual([
      ['session reported as a problem', '/i/admin/attendance/sessions'],
      ['tutor rates to approve', '/i/admin/billing/tutor-rates'],
    ]);
  });
});

describe('setupSteps', () => {
  const all = adminPermissionCheck(null);
  const home = (tutors: number, students: number, activeClassrooms: number) => ({
    people: { tutors, students },
    activeClassrooms,
  });

  it('marks what is done and disappears once everything is', () => {
    expect(setupSteps(home(1, 0, 0), all, 'i').map(({ id, done }) => [id, done])).toEqual(
      [
        ['tutor', true],
        ['student', false],
        ['classroom', false],
      ],
    );
    expect(setupSteps(home(1, 1, 1), all, 'i')).toEqual([]);
  });

  it('leaves out steps the person cannot do, and everything when counts are missing', () => {
    const can = adminPermissionCheck(['classrooms.create']);
    expect(setupSteps(home(0, 0, 0), can, 'i').map(({ id }) => id)).toEqual([
      'classroom',
    ]);
    expect(setupSteps(null, all, 'i')).toEqual([]);
    expect(setupSteps({ people: null, activeClassrooms: null }, all, 'i')).toEqual([]);
  });
});

describe('staffShortcuts', () => {
  const ids = (permissions: OrgPermissionKey[]) =>
    staffShortcuts(adminPermissionCheck(permissions), 'i').map(({ id }) => id);

  it('follows the person’s permissions', () => {
    expect(ids([])).toEqual([]);
    expect(ids(['users.view', 'classrooms.view'])).toEqual(['users', 'classrooms']);
    expect(ids(['billing.view', 'billing.operate'])).toEqual(['book', 'billing']);
  });
});
