import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffTeamsResponse } from '@iconicedu/shared-types';

import { StaffTeamForm } from './staff-team-form';
import { candidate, teamsData } from './staff-teams.test-data';

const { get, post, put, del, push } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post, put, delete: del }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

let data: StaffTeamsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  data = teamsData();
  get.mockImplementation(async (path: string) =>
    path === '/staff-teams' ? data : [candidate('sam', 'Sam'), candidate('ada', 'Ada')],
  );
});

const openTeam = async (teamId?: string) => {
  render(<StaffTeamForm orgId="org" orgSlug="acme" teamId={teamId} />);
  return within(
    await screen.findByRole('form', { name: teamId ? 'Edit Maths support' : 'New team' }),
  );
};

it('creates a team, then goes back to Teams', async () => {
  const user = userEvent.setup();
  post.mockResolvedValue({});
  const form = await openTeam();
  expect(screen.getByRole('heading', { name: 'New team' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Teams/ })).toHaveAttribute(
    'href',
    '/acme/admin/users/teams',
  );

  // A name is required, and the form says so instead of sending.
  await user.click(form.getByRole('button', { name: 'Create team' }));
  expect(form.getByRole('alert')).toHaveTextContent('Give the team a name.');
  expect(post).not.toHaveBeenCalled();

  await user.type(form.getByLabelText('Name'), 'Weekend desk');
  await user.click(form.getByRole('tab', { name: /Members/ }));
  await user.click(form.getByLabelText('Ada'));
  await user.click(form.getByRole('tab', { name: 'Looks after' }));
  await user.type(form.getByLabelText('Find a classroom'), 'phys');
  expect(form.queryByLabelText('Algebra · Math')).toBeNull();
  await user.click(form.getByLabelText('Physics'));
  await user.click(form.getByRole('button', { name: 'Create team' }));

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/staff-teams', {
      orgId: 'org',
      name: 'Weekend desk',
      description: null,
      memberProfileIds: ['ada'],
      learningSpaceIds: ['physics'],
      familyIds: [],
      tutorProfileIds: [],
    }),
  );
  expect(push).toHaveBeenCalledWith('/acme/admin/users/teams');
});

it('edits a team, sending the version it was opened at', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  const form = await openTeam('t1');
  expect(screen.getByRole('heading', { name: 'Maths support' })).toBeInTheDocument();
  expect(form.getByLabelText('Name')).toHaveValue('Maths support');
  await user.click(form.getByLabelText('Sam'));
  await user.click(form.getByLabelText('Ada'));
  await user.click(form.getByRole('button', { name: 'Save team' }));

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/t1', {
      orgId: 'org',
      name: 'Maths support',
      description: 'Covers maths classes',
      memberProfileIds: ['ada'],
      learningSpaceIds: ['algebra'],
      familyIds: [],
      tutorProfileIds: [],
      version: 'v1',
    }),
  );
  expect(push).toHaveBeenCalledWith('/acme/admin/users/teams');
});

it('stays on the page with the reason when a save is refused', async () => {
  const user = userEvent.setup();
  put.mockRejectedValue(
    new Error('Someone else changed this team. Reload it and try again.'),
  );
  const form = await openTeam('t1');
  await user.click(form.getByRole('button', { name: 'Save team' }));
  expect(await form.findByRole('alert')).toHaveTextContent(
    'Someone else changed this team',
  );
  expect(push).not.toHaveBeenCalled();
  expect(form.getByRole('button', { name: 'Save team' })).toBeEnabled();
});

it('gives a team the families and tutors it looks after', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  const form = await openTeam('t1');
  await user.type(form.getByLabelText('Find a family'), 'oka');
  expect(form.queryByLabelText('Lee family')).toBeNull();
  await user.click(form.getByLabelText('Okafor family'));
  await user.click(form.getByLabelText('Tia'));
  await user.click(form.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ familyIds: ['okafor'], tutorProfileIds: ['tia'] }),
    ),
  );
});

it('brings the classrooms of a family it is given', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  const form = await openTeam('t1');
  // Tia's only classroom is already the team's, so nothing is offered for her.
  await user.click(form.getByLabelText('Tia'));
  expect(form.queryByLabelText(/Also look after their/)).toBeNull();
  await user.click(form.getByLabelText('Okafor family'));
  expect(form.getByLabelText('Also look after their 1 classroom')).toBeChecked();
  await user.click(form.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ learningSpaceIds: ['algebra', 'physics'] }),
    ),
  );
});

it('leaves their classrooms out when told not to bring them', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  const form = await openTeam('t1');
  await user.click(form.getByLabelText('Okafor family'));
  await user.click(form.getByLabelText('Also look after their 1 classroom'));
  await user.click(form.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ familyIds: ['okafor'], learningSpaceIds: ['algebra'] }),
    ),
  );
});

it('says a removed family keeps its classrooms on the team', async () => {
  const user = userEvent.setup();
  data.teams[0]!.families = [{ familyId: 'okafor', name: 'Okafor family' }];
  const form = await openTeam('t1');
  await user.click(form.getByLabelText('Okafor family'));
  expect(form.getByText(/keeps their classrooms on the team/)).toBeInTheDocument();
});

it('archives the team from its page only after confirming', async () => {
  const user = userEvent.setup();
  del.mockResolvedValue({ archived: true });
  await openTeam('t1');
  await user.click(screen.getByRole('button', { name: 'Archive' }));
  expect(del).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Archive team' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/staff-teams/t1?orgId=org'));
  expect(push).toHaveBeenCalledWith('/acme/admin/users/teams');
});

it('says when the team isn’t there', async () => {
  render(<StaffTeamForm orgId="org" orgSlug="acme" teamId="gone" />);
  expect(await screen.findByText('This team isn’t here')).toBeInTheDocument();
  expect(screen.queryByRole('form')).toBeNull();
});

it('offers no form to someone who can’t change teams', async () => {
  data.canManage = false;
  data.canAssign = false;
  render(<StaffTeamForm orgId="org" orgSlug="acme" teamId="t1" />);
  expect(await screen.findByText('You can’t change teams')).toBeInTheDocument();
  expect(screen.queryByRole('form')).toBeNull();
  expect(get).toHaveBeenCalledTimes(1);
});

const openWithPermissions = async (teamId?: string) => {
  render(<StaffTeamForm orgId="org" orgSlug="acme" teamId={teamId} teamPermissions />);
  return within(
    await screen.findByRole('form', { name: teamId ? 'Edit Maths support' : 'New team' }),
  );
};

it('hides what a team may do while team permissions are off', async () => {
  const form = await openTeam('t1');
  expect(form.queryByRole('tab', { name: 'What it may do' })).toBeNull();
});

it('fills a team’s permissions from its kind, and sends them', async () => {
  const user = userEvent.setup();
  post.mockResolvedValue({});
  const form = await openWithPermissions();
  await user.type(form.getByLabelText('Name'), 'Timetable');
  await user.click(form.getByRole('tab', { name: 'What it may do' }));
  await user.selectOptions(form.getByLabelText('Kind'), 'scheduling');
  expect(form.getByText('Moves, cancels and sets up lessons.')).toBeInTheDocument();
  expect(form.getByLabelText('View classrooms')).toBeChecked();
  expect(form.getByLabelText('Change schedules')).toBeChecked();
  expect(form.getByLabelText('Attendance')).not.toBeChecked();
  await user.click(form.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/staff-teams',
      expect.objectContaining({
        kind: 'scheduling',
        permissions: ['classrooms.view', 'classrooms.schedule'],
      }),
    ),
  );
});

it('leaves out what the reader can’t give, and says why', async () => {
  const user = userEvent.setup();
  const form = await openWithPermissions();
  await user.click(form.getByRole('tab', { name: 'What it may do' }));
  await user.selectOptions(form.getByLabelText('Kind'), 'billing');
  expect(form.getByLabelText('View users & families')).toBeChecked();
  expect(form.getByLabelText('View billing')).not.toBeChecked();
  expect(form.getByLabelText('View billing')).toBeDisabled();
  expect(form.getAllByText('Only owners can give this.').length).toBeGreaterThan(0);
  expect(
    form.getByText(/Left out, as you don’t hold them: View billing/),
  ).toBeInTheDocument();
  // Not held, so not theirs to give either.
  expect(form.getByLabelText('Attendance')).toBeDisabled();
});

it('ticks the view with an action, and takes the action away with the view', async () => {
  const user = userEvent.setup();
  const form = await openWithPermissions();
  await user.click(form.getByRole('tab', { name: 'What it may do' }));
  await user.click(form.getByLabelText('Change schedules'));
  expect(form.getByLabelText('View classrooms')).toBeChecked();
  await user.click(form.getByLabelText('View classrooms'));
  expect(form.getByLabelText('Change schedules')).not.toBeChecked();
});

it('lets someone who only assigns staff change what a team looks after, and nothing else', async () => {
  const user = userEvent.setup();
  data.canManage = false;
  data.grantablePermissions = [];
  put.mockResolvedValue({});
  const form = await openWithPermissions('t1');
  expect(form.getByLabelText('Name')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
  await user.click(form.getByRole('tab', { name: 'What it may do' }));
  expect(form.getByLabelText('Kind')).toBeDisabled();
  await user.click(form.getByRole('tab', { name: 'Looks after' }));
  await user.click(form.getByLabelText('Physics'));
  await user.click(form.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ learningSpaceIds: ['algebra', 'physics'] }),
    ),
  );
});

it('lets nobody without teams.manage make a team', async () => {
  data.canManage = false;
  render(<StaffTeamForm orgId="org" orgSlug="acme" />);
  expect(await screen.findByText('You can’t make teams')).toBeInTheDocument();
});
