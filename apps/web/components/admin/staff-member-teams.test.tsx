import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { StaffTeamVM } from '@iconicedu/shared-types';

import { StaffMemberTeams } from './staff-member-teams';

// The profile page draws this on the server, which can't call into a 'use client' file.
vi.mock('@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-shared', () => {
  throw new Error('StaffMemberTeams must not import the client-only team-shared file');
});

const team: StaffTeamVM = {
  id: 't1',
  name: 'North pod',
  description: 'Families in the north',
  members: [
    { profileId: 'p1', accountId: 'a1', displayName: 'Sam', active: true },
    { profileId: 'p2', accountId: 'a2', displayName: 'Rae', active: true },
  ],
  classrooms: [],
  families: [{ familyId: 'f1', name: 'Rivera family' }],
  tutors: [],
  kind: 'home',
  permissions: [],
  version: 'v1',
} as unknown as StaffTeamVM;

it('lists their teams with what each looks after, linking to each team', () => {
  render(<StaffMemberTeams teams={[team]} orgSlug="i" canOpen />);
  const table = within(screen.getByRole('table', { name: 'Their teams' }));
  expect(table.getByRole('link', { name: 'North pod' })).toHaveAttribute(
    'href',
    '/i/admin/users/teams/t1',
  );
  expect(table.getByText('Home pod')).toBeInTheDocument();
  expect(table.getByText('0 classrooms · 1 family')).toBeInTheDocument();
  expect(table.getByText('2')).toBeInTheDocument();
});

it('shows team names without links for a reader who may not open teams', () => {
  render(<StaffMemberTeams teams={[team]} orgSlug="i" canOpen={false} />);
  expect(screen.queryByRole('link', { name: 'North pod' })).toBeNull();
  expect(screen.getByText('North pod')).toBeInTheDocument();
});

it('says when they are on no team', () => {
  render(<StaffMemberTeams teams={[]} orgSlug="i" canOpen />);
  expect(screen.getByText(/Not on any team/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'See all teams' })).toHaveAttribute(
    'href',
    '/i/admin/users/teams',
  );
});
