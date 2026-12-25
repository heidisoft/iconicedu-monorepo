import { describe, expect, it } from 'vitest';

import { openingPermissions } from './staff-teams';

describe('openingPermissions', () => {
  it('adds the team permissions in use, after the role’s, once', () => {
    expect(
      openingPermissions({
        permissions: ['users.view', 'classrooms.view'],
        teamPermissions: ['classrooms.view', 'classrooms.attendance'],
      }),
    ).toEqual(['users.view', 'classrooms.view', 'classrooms.attendance']);
  });

  it('leaves out team permissions whose step is not built', () => {
    expect(
      openingPermissions({
        permissions: [],
        teamPermissions: ['billing.view', 'messages.view', 'classrooms.schedule'],
      }),
    ).toEqual(['classrooms.schedule']);
  });

  it('is the role’s permissions when there are no teams', () => {
    expect(openingPermissions({ permissions: ['users.view'] })).toEqual(['users.view']);
  });
});
