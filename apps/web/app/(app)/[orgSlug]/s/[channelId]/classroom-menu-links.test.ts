import { describe, expect, it } from 'vitest';

import { classroomMenuLinks } from './classroom-menu-links';

describe('classroomMenuLinks', () => {
  it('offers nothing to people who cannot edit the classroom', () => {
    expect(classroomMenuLinks('acme', 'room-a', ['classrooms.view'])).toEqual([]);
    expect(classroomMenuLinks('acme', 'room-a', ['billing.view'])).toEqual([]);
  });

  it('links to the classroom editor with classrooms.update', () => {
    expect(classroomMenuLinks('acme', 'room-a', ['classrooms.update'])).toEqual([
      {
        key: 'edit-classroom',
        label: 'Edit classroom',
        href: '/acme/admin/classrooms/room-a',
        icon: 'edit',
      },
    ]);
  });

  it('adds the Billing tab for billing staff', () => {
    expect(
      classroomMenuLinks('acme', 'room-a', ['classrooms.update', 'billing.view']).map(
        (link) => link.href,
      ),
    ).toEqual([
      '/acme/admin/classrooms/room-a',
      '/acme/admin/classrooms/room-a?tab=billing',
    ]);
  });
});
