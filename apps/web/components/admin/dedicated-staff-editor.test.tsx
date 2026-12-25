import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  StaffAssignmentVM,
  StaffAssignmentsResponse,
  StaffCandidateVM,
} from '@iconicedu/shared-types';
import { DedicatedStaffEditor } from './dedicated-staff-editor';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const candidate = (
  profileId: string,
  displayName: string,
  permissions: StaffCandidateVM['permissions'] = ['support.answer'],
  familiesLed = 0,
): StaffCandidateVM => ({
  accountId: `${profileId}-account`,
  profileId,
  displayName,
  avatarUrl: null,
  permissions,
  familiesLed,
  awayUntil: null,
});
const assigned = (
  person: StaffCandidateVM,
  role: StaffAssignmentVM['role'],
  active = true,
  awayUntil: string | null = null,
): StaffAssignmentVM => ({ ...person, role, active, awayUntil });

const sam = candidate('sam', 'Sam', ['support.answer'], 4);
const ada = candidate('ada', 'Ada', []);
const olive = candidate('olive', 'Olive', ['support.answer'], 1);
let current: StaffAssignmentsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  current = {
    staff: [assigned(sam, 'lead')],
    version: 'v1',
    canAssign: true,
    contactRule: null,
    organizationContactRule: 'support',
    teams: [],
    teamOptions: null,
  };
  get.mockImplementation(async (path: string) =>
    path === '/staff-assignments' ? current : [ada, olive, sam],
  );
});

const show = (onSaved?: () => void) =>
  render(
    <DedicatedStaffEditor orgId="org" target={{ familyId: 'fam' }} onSaved={onSaved} />,
  );

it('saves a new lead, with the version it was loaded with', async () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  put.mockResolvedValue({ ...current, staff: [assigned(olive, 'lead')] });
  show(onSaved);

  const lead = await screen.findByLabelText('Lead');
  expect(lead).toHaveValue('sam');
  expect(screen.getByRole('button', { name: 'Save staff' })).toBeDisabled();
  await user.selectOptions(lead, 'olive');
  await user.click(screen.getByRole('button', { name: 'Save staff' }));

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(put).toHaveBeenCalledWith('/staff-assignments', {
    orgId: 'org',
    familyId: 'fam',
    leadProfileId: 'olive',
    teamProfileIds: [],
    version: 'v1',
  });
});

it('has no picker for a family’s people, and takes a new lead off those added directly', async () => {
  const user = userEvent.setup();
  current.staff.push(assigned(olive, 'team'));
  current.teamOptions = [];
  show();
  expect(await screen.findByText('Added directly')).toBeInTheDocument();
  expect(screen.queryByLabelText('Team')).toBeNull();
  await user.selectOptions(screen.getByLabelText('Lead'), 'olive');
  expect(screen.queryByRole('button', { name: 'Remove Olive from the team' })).toBeNull();
});

it('warns when someone’s role can’t do the work, or they can’t act at all', async () => {
  const user = userEvent.setup();
  current.staff = [assigned(candidate('gone', 'Gail'), 'lead', false)];
  show();
  expect(await screen.findByText(/Gail can’t act now/)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Lead'), 'ada');
  expect(
    screen.getByText('Ada’s role is missing: Answer support questions.'),
  ).toBeInTheDocument();
});

it('asks for a reload when someone else changed it first', async () => {
  const user = userEvent.setup();
  put.mockRejectedValue(
    Object.assign(new Error('Someone else changed these staff.'), { status: 409 }),
  );
  show();
  await user.selectOptions(await screen.findByLabelText('Lead'), 'olive');
  await user.click(screen.getByRole('button', { name: 'Save staff' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed');

  current = { ...current, staff: [assigned(ada, 'lead')], version: 'v2' };
  await user.click(screen.getByRole('button', { name: 'Reload' }));
  await waitFor(() => expect(screen.getByLabelText('Lead')).toHaveValue('ada'));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('lets someone without the permission look but not change', async () => {
  current.canAssign = false;
  show();
  expect(await screen.findByText('Sam')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save staff' })).toBeNull();
  expect(get).toHaveBeenCalledTimes(1);
});

it('says when the lead is away, without calling them unable to act', async () => {
  current.staff = [assigned(sam, 'lead', true, '2027-01-02')];
  show();
  expect(await screen.findByText(/Sam is away until Jan 2, 2027/)).toBeInTheDocument();
  expect(screen.queryByText(/can’t act now/)).toBeNull();
});

it('gives one family its own choice of what it sees, and takes it back', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({});
  show();
  const sees = await screen.findByLabelText('What this family sees');
  expect(sees).toHaveValue('');
  expect(sees).toHaveTextContent(
    'Same as the organization: Their contact, with messages through support',
  );
  await user.selectOptions(sees, 'direct');
  expect(put).toHaveBeenLastCalledWith('/staff-assignments/contact-rule', {
    orgId: 'org',
    familyId: 'fam',
    rule: 'direct',
  });
  expect(screen.getByText(/Direct messages have no status/)).toBeInTheDocument();
  await waitFor(() => expect(sees).toBeEnabled());
  await user.selectOptions(sees, '');
  expect(put).toHaveBeenLastCalledWith(
    '/staff-assignments/contact-rule',
    expect.objectContaining({ rule: null }),
  );
});

it('puts the choice back when it can’t be saved', async () => {
  const user = userEvent.setup();
  put.mockRejectedValue(new Error('Not now'));
  show();
  const sees = await screen.findByLabelText('What this family sees');
  await user.selectOptions(sees, 'hidden');
  expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
  expect(sees).toHaveValue('');
});

it('suggests a lead for a family without one, and leaves the choice to the admin', async () => {
  const user = userEvent.setup();
  current.staff = [assigned(olive, 'team')];
  show();
  // Ada leads nobody but can't answer support; Olive leads fewer families than Sam.
  expect(
    await screen.findByText(/Suggested: Olive, who leads 1 family/),
  ).toBeInTheDocument();
  expect(put).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Make Olive the lead' }));
  expect(screen.getByLabelText('Lead')).toHaveValue('olive');
  // Off the team, and no suggestion once there is a lead.
  expect(screen.queryByRole('button', { name: 'Remove Olive from the team' })).toBeNull();
  expect(screen.queryByText(/Suggested:/)).toBeNull();
  expect(put).not.toHaveBeenCalled();
});

it('says when someone chosen is away, before they are saved', async () => {
  const user = userEvent.setup();
  get.mockImplementation(async (path: string) =>
    path === '/staff-assignments'
      ? current
      : [ada, { ...olive, awayUntil: '2027-01-02' }, sam],
  );
  show();
  await user.selectOptions(await screen.findByLabelText('Lead'), 'olive');
  expect(screen.getByText(/Olive is away until Jan 2, 2027/)).toBeInTheDocument();
});

it('suggests nobody for a classroom', async () => {
  current.staff = [];
  render(<DedicatedStaffEditor orgId="org" target={{ learningSpaceId: 'room' }} />);
  await screen.findByLabelText('Lead');
  expect(screen.queryByText(/Suggested:/)).toBeNull();
  expect(screen.getByText('No team looks after this classroom.')).toBeInTheDocument();
});

it('lists the staff teams that look after a classroom, with where to manage them', async () => {
  current.teams = [
    { id: 't1', name: 'Maths support', memberCount: 3 },
    { id: 't2', name: 'Weekend desk', memberCount: 1 },
  ];
  render(
    <DedicatedStaffEditor
      orgId="org"
      target={{ learningSpaceId: 'room' }}
      teamsHref="/i/admin/users/teams"
    />,
  );
  expect(await screen.findByText('Maths support · 3 people')).toBeInTheDocument();
  expect(screen.getByText('Weekend desk · 1 person')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Manage teams' })).toHaveAttribute(
    'href',
    '/i/admin/users/teams',
  );
});

const familyTeams = () => {
  current.teams = [{ id: 't1', name: 'Maths support', memberCount: 3 }];
  current.teamOptions = [
    { id: 't1', name: 'Maths support', memberCount: 3 },
    { id: 't2', name: 'Weekend desk', memberCount: 1 },
  ];
  put.mockResolvedValue([
    { id: 't1', name: 'Maths support', memberCount: 3 },
    { id: 't2', name: 'Weekend desk', memberCount: 1 },
  ]);
};

it('chooses a family’s teams, bringing the classrooms it is in now', async () => {
  const user = userEvent.setup();
  familyTeams();
  show();
  expect(await screen.findByLabelText('Maths support · 3 people')).toBeChecked();
  // Only once a team is added is there anything to bring.
  expect(
    screen.queryByLabelText('Also look after the classrooms they’re in now'),
  ).toBeNull();
  await user.click(screen.getByLabelText('Weekend desk · 1 person'));
  expect(
    screen.getByLabelText('Also look after the classrooms they’re in now'),
  ).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Save staff' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/families/fam', {
      orgId: 'org',
      teamIds: ['t1', 't2'],
      expectedTeamIds: ['t1'],
      withClassrooms: true,
    }),
  );
  expect(put).toHaveBeenCalledTimes(1);
});

it('can give a family a team without its classrooms', async () => {
  const user = userEvent.setup();
  familyTeams();
  show();
  await user.click(await screen.findByLabelText('Weekend desk · 1 person'));
  await user.click(
    screen.getByLabelText('Also look after the classrooms they’re in now'),
  );
  await user.click(screen.getByRole('button', { name: 'Save staff' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/families/fam',
      expect.objectContaining({ withClassrooms: false }),
    ),
  );
});

const classroom = () =>
  render(
    <DedicatedStaffEditor
      orgId="org"
      target={{ learningSpaceId: 'room' }}
      teamsHref="/i/admin/users/teams"
    />,
  );

it('chooses a classroom’s teams here, with no picker for people', async () => {
  const user = userEvent.setup();
  current.teams = [{ id: 't1', name: 'Maths support', memberCount: 3 }];
  current.teamOptions = [
    { id: 't1', name: 'Maths support', memberCount: 3 },
    { id: 't2', name: 'Weekend desk', memberCount: 1 },
  ];
  put.mockResolvedValue([
    { id: 't1', name: 'Maths support', memberCount: 3 },
    { id: 't2', name: 'Weekend desk', memberCount: 1 },
  ]);
  classroom();
  const maths = await screen.findByLabelText('Maths support · 3 people');
  expect(maths).toBeChecked();
  expect(screen.queryByLabelText('Team')).toBeNull();
  expect(screen.queryByText('Added directly')).toBeNull();
  await user.click(screen.getByLabelText('Weekend desk · 1 person'));
  await user.click(screen.getByRole('button', { name: 'Save staff' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/classrooms/room', {
      orgId: 'org',
      teamIds: ['t1', 't2'],
      expectedTeamIds: ['t1'],
    }),
  );
  // The lead didn't change, so the people aren't saved again.
  expect(put).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save staff' })).toBeDisabled(),
  );
});

it('lists people added to a classroom directly before, so they can be removed', async () => {
  const user = userEvent.setup();
  current.staff.push(assigned(olive, 'team'));
  current.teamOptions = [];
  put.mockResolvedValue({ ...current, staff: [assigned(sam, 'lead')] });
  classroom();
  expect(await screen.findByText('Added directly')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Remove Olive from the team' }));
  expect(screen.queryByText('Added directly')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Save staff' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-assignments', {
      orgId: 'org',
      learningSpaceId: 'room',
      leadProfileId: 'sam',
      teamProfileIds: [],
      version: 'v1',
    }),
  );
});

it('shows a classroom’s teams to someone who can’t change them', async () => {
  current.canAssign = false;
  current.teams = [{ id: 't1', name: 'Maths support', memberCount: 3 }];
  classroom();
  expect(await screen.findByText('Maths support · 3 people')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).toBeNull();
});
