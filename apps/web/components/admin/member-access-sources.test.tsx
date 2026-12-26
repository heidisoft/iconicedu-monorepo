// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { OrgMemberAccessResponse } from '@iconicedu/shared-types';
import { MemberAccessSources, looksAfterSummary } from './member-access-sources';

const team = {
  teamId: 't1',
  name: 'Scheduling pod',
  classroomCount: 2,
  familyCount: 1,
  tutorCount: 0,
};
const access: OrgMemberAccessResponse = {
  accountId: 'a1',
  roles: ['staff'],
  customRole: { id: 'r1', name: 'Pod lead' },
  suspended: false,
  permissions: [
    { key: 'classrooms.view', fromRole: true, teams: [] },
    { key: 'classrooms.schedule', fromRole: false, teams: [team] },
  ],
};

it('splits what the role gives everywhere from what a team gives on its records', () => {
  render(<MemberAccessSources access={access} orgSlug="i" />);
  const role = screen.getByRole('region', { name: 'From their role: Pod lead' });
  expect(within(role).getByText('View classrooms')).toBeTruthy();
  const teams = screen.getByRole('region', { name: 'From their teams' });
  expect(within(teams).queryByText('View classrooms')).toBeNull();
  expect(
    within(teams).getByRole('link', { name: 'Scheduling pod' }).getAttribute('href'),
  ).toBe('/i/admin/users/teams/t1');
  expect(within(teams).getByText(/2 classrooms, 1 family/)).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('says when no team adds anything and when the account is suspended', () => {
  render(
    <MemberAccessSources
      access={{
        ...access,
        customRole: null,
        suspended: true,
        permissions: access.permissions.slice(0, 1),
      }}
      orgSlug="i"
    />,
  );
  expect(screen.getByRole('region', { name: 'From their role: Staff' })).toBeTruthy();
  expect(
    screen.getByText('No team gives them anything their role doesn’t.'),
  ).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/suspended/);
});

it('counts what a team looks after', () => {
  expect(looksAfterSummary({ ...team, classroomCount: 1, familyCount: 0 })).toBe(
    '1 classroom',
  );
  expect(
    looksAfterSummary({ ...team, classroomCount: 0, familyCount: 0, tutorCount: 3 }),
  ).toBe('3 tutors');
  expect(
    looksAfterSummary({ ...team, classroomCount: 0, familyCount: 0, tutorCount: 0 }),
  ).toBe('nothing yet');
});
