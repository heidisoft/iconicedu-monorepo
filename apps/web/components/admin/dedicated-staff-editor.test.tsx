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
): StaffCandidateVM => ({
  accountId: `${profileId}-account`,
  profileId,
  displayName,
  avatarUrl: null,
  permissions,
});
const assigned = (
  person: StaffCandidateVM,
  role: StaffAssignmentVM['role'],
  active = true,
  awayUntil: string | null = null,
): StaffAssignmentVM => ({ ...person, role, active, awayUntil });

const sam = candidate('sam', 'Sam');
const ada = candidate('ada', 'Ada', []);
const olive = candidate('olive', 'Olive');
let current: StaffAssignmentsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  current = {
    staff: [assigned(sam, 'lead')],
    version: 'v1',
    canAssign: true,
    contactRule: null,
    organizationContactRule: 'support',
  };
  get.mockImplementation(async (path: string) =>
    path === '/staff-assignments' ? current : [ada, olive, sam],
  );
});

const show = (onSaved?: () => void) =>
  render(
    <DedicatedStaffEditor orgId="org" target={{ familyId: 'fam' }} onSaved={onSaved} />,
  );

it('saves a lead and a team, with the version it was loaded with', async () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  put.mockResolvedValue({
    ...current,
    staff: [assigned(olive, 'lead'), assigned(sam, 'team')],
  });
  show(onSaved);

  const lead = await screen.findByLabelText('Lead');
  expect(lead).toHaveValue('sam');
  expect(screen.getByRole('button', { name: 'Save staff' })).toBeDisabled();
  await user.selectOptions(lead, 'olive');
  await user.selectOptions(screen.getByLabelText('Team'), 'sam');
  await user.click(screen.getByRole('button', { name: 'Save staff' }));

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(put).toHaveBeenCalledWith('/staff-assignments', {
    orgId: 'org',
    familyId: 'fam',
    leadProfileId: 'olive',
    teamProfileIds: ['sam'],
    version: 'v1',
  });
});

it('takes a new lead off the team, and offers nobody twice', async () => {
  const user = userEvent.setup();
  current.staff.push(assigned(olive, 'team'));
  show();
  const team = await screen.findByLabelText('Team');
  expect(team).not.toHaveTextContent('Olive');
  expect(team).not.toHaveTextContent('Sam');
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
