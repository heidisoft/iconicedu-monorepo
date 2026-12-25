import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffCandidateVM, StaffTeamsResponse } from '@iconicedu/shared-types';

import { StaffTeamsManager } from './staff-teams-manager';

const { get, post, put, del } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post, put, delete: del }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const candidate = (profileId: string, displayName: string): StaffCandidateVM => ({
  accountId: `a-${profileId}`,
  profileId,
  displayName,
  avatarUrl: null,
  permissions: [],
  familiesLed: 0,
  awayUntil: null,
});

let data: StaffTeamsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  data = {
    canManage: true,
    teams: [
      {
        id: 't1',
        name: 'Maths support',
        description: 'Covers maths classes',
        members: [
          { profileId: 'sam', displayName: 'Sam', avatarUrl: null, active: true },
        ],
        classrooms: [{ learningSpaceId: 'algebra', title: 'Algebra', subject: 'Math' }],
        families: [],
        tutors: [],
        version: 'v1',
      },
    ],
    classroomOptions: [
      { learningSpaceId: 'algebra', title: 'Algebra', subject: 'Math' },
      { learningSpaceId: 'physics', title: 'Physics', subject: null },
    ],
    familyOptions: [
      { familyId: 'okafor', name: 'Okafor family', classroomIds: ['physics'] },
      { familyId: 'lee', name: 'Lee family', classroomIds: [] },
    ],
    tutorOptions: [
      {
        profileId: 'tia',
        displayName: 'Tia',
        avatarUrl: null,
        classroomIds: ['algebra'],
      },
    ],
    routing: [
      { category: 'general', teamId: null },
      { category: 'billing', teamId: null },
      { category: 'tutor_pay', teamId: null },
    ],
  };
  get.mockImplementation(async (path: string) =>
    path === '/staff-teams' ? data : [candidate('sam', 'Sam'), candidate('ada', 'Ada')],
  );
});

it('lists teams with their members and classrooms', async () => {
  render(<StaffTeamsManager orgId="org" />);
  const list = within(await screen.findByRole('list', { name: 'Staff teams' }));
  expect(list.getByText('Maths support')).toBeInTheDocument();
  expect(list.getByText('1 person · 1 classroom')).toBeInTheDocument();
  expect(list.getByText('Sam')).toBeInTheDocument();
  expect(list.getByText('Algebra')).toBeInTheDocument();
});

it('creates a team with members and classrooms', async () => {
  const user = userEvent.setup();
  post.mockResolvedValue({});
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'New team' }));
  const form = within(screen.getByRole('form', { name: 'New team' }));

  // A name is required, and the form says so instead of sending.
  await user.click(form.getByRole('button', { name: 'Create team' }));
  expect(form.getByRole('alert')).toHaveTextContent('Give the team a name.');
  expect(post).not.toHaveBeenCalled();

  await user.type(form.getByLabelText('Name'), 'Weekend desk');
  await user.click(form.getByLabelText('Ada'));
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
});

it('edits a team, sending the version it was opened at', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('form', { name: 'Edit Maths support' }));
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
});

it('keeps the form open with the reason when a save is refused', async () => {
  const user = userEvent.setup();
  put.mockRejectedValue(
    new Error('Someone else changed this team. Reload it and try again.'),
  );
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('form', { name: 'Edit Maths support' }));
  await user.click(form.getByRole('button', { name: 'Save team' }));
  expect(await form.findByRole('alert')).toHaveTextContent(
    'Someone else changed this team',
  );
});

it('archives a team only after confirming', async () => {
  const user = userEvent.setup();
  del.mockResolvedValue({ archived: true });
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Archive' }));
  expect(del).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Archive team' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/staff-teams/t1?orgId=org'));
});

it('shows teams read-only without staff.assign', async () => {
  data.canManage = false;
  data.classroomOptions = null;
  data.familyOptions = null;
  data.tutorOptions = null;
  data.routing = [{ category: 'billing', teamId: 't1' }];
  render(<StaffTeamsManager orgId="org" />);
  const list = within(await screen.findByRole('list', { name: 'Staff teams' }));
  expect(list.getByText('Maths support')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New team' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  // Candidates are only loaded for people who can change teams.
  expect(get).toHaveBeenCalledTimes(1);
  // Routing is shown, not offered to change.
  expect(screen.getByText('Payments and invoices')).toBeInTheDocument();
  expect(screen.getAllByText('Maths support')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Save routing' })).toBeNull();
});

it('gives a team the families and tutors it looks after', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('form', { name: 'Edit Maths support' }));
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

it('lists the families and tutors a team looks after', async () => {
  data.teams[0]!.families = [{ familyId: 'okafor', name: 'Okafor family' }];
  data.teams[0]!.tutors = [{ profileId: 'tia', displayName: 'Tia', avatarUrl: null }];
  render(<StaffTeamsManager orgId="org" />);
  const list = within(await screen.findByRole('list', { name: 'Staff teams' }));
  expect(
    list.getByText('1 person · 1 classroom · 1 family · 1 tutor'),
  ).toBeInTheDocument();
  expect(list.getByText('Looks after Okafor family, Tia')).toBeInTheDocument();
});

it('sends a support category to a team', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue([]);
  render(<StaffTeamsManager orgId="org" />);
  const save = await screen.findByRole('button', { name: 'Save routing' });
  expect(save).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Tutor pay'), 't1');
  await user.click(save);
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/routing', {
      orgId: 'org',
      routes: [
        { category: 'general', teamId: null },
        { category: 'billing', teamId: null },
        { category: 'tutor_pay', teamId: 't1' },
      ],
    }),
  );
});

it('brings the classrooms of a family it is given, unless told not to', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('form', { name: 'Edit Maths support' }));
  // Tia's only classroom is already the team's, so nothing is offered for her.
  await user.click(form.getByLabelText('Tia'));
  expect(form.queryByLabelText(/Also look after their/)).toBeNull();
  await user.click(form.getByLabelText('Okafor family'));
  const bring = form.getByLabelText('Also look after their 1 classroom');
  expect(bring).toBeChecked();
  await user.click(form.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ learningSpaceIds: ['algebra', 'physics'] }),
    ),
  );

  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const again = within(screen.getByRole('form', { name: 'Edit Maths support' }));
  await user.click(again.getByLabelText('Okafor family'));
  await user.click(again.getByLabelText('Also look after their 1 classroom'));
  await user.click(again.getByRole('button', { name: 'Save team' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith(
      '/staff-teams/t1',
      expect.objectContaining({ familyIds: ['okafor'], learningSpaceIds: ['algebra'] }),
    ),
  );
});

it('says a removed family keeps its classrooms on the team', async () => {
  const user = userEvent.setup();
  data.teams[0]!.families = [{ familyId: 'okafor', name: 'Okafor family' }];
  render(<StaffTeamsManager orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('form', { name: 'Edit Maths support' }));
  await user.click(form.getByLabelText('Okafor family'));
  expect(form.getByText(/keeps their classrooms on the team/)).toBeInTheDocument();
});
