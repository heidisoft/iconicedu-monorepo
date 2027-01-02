import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffTeamsResponse } from '@iconicedu/shared-types';

import {
  NewcomerTeamsManager,
  StaffTeamsManager,
  SupportRoutingManager,
} from './staff-teams-manager';
import { teamsData } from './staff-teams.test-data';

const { get, put, del, push } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put, delete: del }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@iconicedu/web/components/admin/default-family-lead-setting', () => ({
  DefaultFamilyLeadSetting: () => <p>Lead for new families</p>,
}));

let data: StaffTeamsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  data = teamsData();
  get.mockImplementation(async () => data);
});

const renderList = () => render(<StaffTeamsManager orgId="org" orgSlug="acme" />);
const renderRouting = () => render(<SupportRoutingManager orgId="org" />);
const renderNewcomers = () => render(<NewcomerTeamsManager orgId="org" />);
const teamsTable = async () =>
  within(await screen.findByRole('table', { name: 'Staff teams' }));

it('lists teams in a table with their members and what they look after', async () => {
  renderList();
  const table = await teamsTable();
  expect(table.getByRole('link', { name: 'Maths support' })).toHaveAttribute(
    'href',
    '/acme/admin/users/teams/t1',
  );
  expect(table.getByText('Covers maths classes')).toBeInTheDocument();
  expect(table.getByText('Sam')).toBeInTheDocument();
  expect(table.getByText('1 classroom')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Teams (1)' })).toBeInTheDocument();
  // Candidates are only needed on a team's own page.
  expect(get).toHaveBeenCalledTimes(1);
});

it('links New team to its own page', async () => {
  renderList();
  expect(await screen.findByRole('link', { name: 'New team' })).toHaveAttribute(
    'href',
    '/acme/admin/users/teams/new',
  );
});

it('opens a team’s page from its Edit button', async () => {
  const user = userEvent.setup();
  renderList();
  await user.click(await screen.findByRole('button', { name: 'Edit Maths support' }));
  expect(push).toHaveBeenCalledWith('/acme/admin/users/teams/t1');
});

it('lists the families and tutors a team looks after, and counts extra members', async () => {
  data.teams[0]!.families = [{ familyId: 'okafor', name: 'Okafor family' }];
  data.teams[0]!.tutors = [{ profileId: 'tia', displayName: 'Tia', avatarUrl: null }];
  data.teams[0]!.members = ['Sam', 'Ada', 'Bo', 'Cy'].map((name) => ({
    profileId: name.toLowerCase(),
    displayName: name,
    avatarUrl: null,
    active: true,
  }));
  renderList();
  const table = await teamsTable();
  expect(table.getByText('1 classroom · 1 family · 1 tutor')).toBeInTheDocument();
  expect(table.getByText('Okafor family, Tia')).toBeInTheDocument();
  expect(table.getByText('+1')).toBeInTheDocument();
  expect(table.queryByText('Cy')).toBeNull();
});

it('finds teams by name', async () => {
  const user = userEvent.setup();
  renderList();
  await teamsTable();
  await user.type(screen.getByPlaceholderText('Search teams…'), 'billing');
  expect(screen.getByText('No teams match.')).toBeInTheDocument();
});

it('archives a team only after confirming', async () => {
  const user = userEvent.setup();
  del.mockResolvedValue({ archived: true });
  renderList();
  await user.click(
    await screen.findByRole('button', { name: 'More actions for Maths support' }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
  expect(del).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Archive team' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/staff-teams/t1?orgId=org'));
});

it('shows teams read-only without teams.manage or staff.assign', async () => {
  data.canManage = false;
  data.canAssign = false;
  data.classroomOptions = null;
  data.familyOptions = null;
  data.tutorOptions = null;
  data.routing = [{ category: 'billing', teamId: 't1', keptToTeam: true }];
  renderList();
  const table = await teamsTable();
  expect(table.getByText('Maths support')).toBeInTheDocument();
  expect(table.queryByRole('link', { name: 'Maths support' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'New team' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit Maths support' })).toBeNull();
});

it('shows routing read-only without staff.assign', async () => {
  data.canAssign = false;
  data.routing = [{ category: 'billing', teamId: 't1', keptToTeam: true }];
  renderRouting();
  // Routing is shown, not offered to change.
  expect(await screen.findByText('Payments and invoices')).toBeInTheDocument();
  expect(screen.getByText('Maths support · kept to the team')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save routing' })).toBeNull();
});

it('says when the teams can’t be loaded', async () => {
  get.mockRejectedValue(new Error('The API is down.'));
  renderList();
  expect(await screen.findByRole('alert')).toHaveTextContent('The API is down.');
});

it('sends a support category to a team', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue([]);
  renderRouting();
  const save = await screen.findByRole('button', { name: 'Save routing' });
  expect(save).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Tutor pay'), 't1');
  // Tutor pay starts kept to its team (ADR-037 §6); General doesn't.
  expect(screen.getByRole('checkbox', { name: 'Keep to this team' })).toBeChecked();
  await user.selectOptions(screen.getByLabelText('General'), 't1');
  const [general] = screen.getAllByRole('checkbox', { name: 'Keep to this team' });
  expect(general).not.toBeChecked();
  await user.click(general!);
  await user.click(save);
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/routing', {
      orgId: 'org',
      routes: [
        { category: 'general', teamId: 't1', keptToTeam: true },
        { category: 'billing', teamId: null, keptToTeam: false },
        { category: 'tutor_pay', teamId: 't1', keptToTeam: true },
      ],
    }),
  );
});

it('chooses the team new families join', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({ teamId: 't1' });
  renderNewcomers();
  const select = await screen.findByLabelText('Team for new families');
  expect(select).toHaveValue('');
  const card = within(screen.getByRole('region', { name: 'New families' }));
  expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
  await user.selectOptions(select, 't1');
  await user.click(card.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/new-families', {
      orgId: 'org',
      teamId: 't1',
    }),
  );
});

it('turns the team for new families off', async () => {
  const user = userEvent.setup();
  data.newFamilyTeamId = 't1';
  put.mockResolvedValue({ teamId: null });
  renderNewcomers();
  const select = await screen.findByLabelText('Team for new families');
  expect(select).toHaveValue('t1');
  await user.selectOptions(select, '');
  await user.click(
    within(screen.getByRole('region', { name: 'New families' })).getByRole('button', {
      name: 'Save',
    }),
  );
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/new-families', {
      orgId: 'org',
      teamId: null,
    }),
  );
});

it('chooses the team new tutors join when they sign up', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue({ teamId: 't1' });
  renderNewcomers();
  const select = await screen.findByLabelText('Team for new tutors');
  expect(select).toHaveValue('');
  const card = within(screen.getByRole('region', { name: 'New tutors' }));
  await user.selectOptions(select, 't1');
  await user.click(card.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/staff-teams/new-tutors', {
      orgId: 'org',
      teamId: 't1',
    }),
  );
  // The family choice is its own.
  expect(put).not.toHaveBeenCalledWith('/staff-teams/new-families', expect.anything());
});

it('shows the team for new tutors read-only without staff.assign', async () => {
  data.canAssign = false;
  data.newTutorTeamId = 't1';
  renderNewcomers();
  expect(await screen.findByText('New tutors join Maths support.')).toBeInTheDocument();
  expect(screen.getByText('New families join no team.')).toBeInTheDocument();
});

it('shows the team for new families read-only without staff.assign', async () => {
  data.canAssign = false;
  data.newFamilyTeamId = 't1';
  renderNewcomers();
  expect(await screen.findByText('New families join Maths support.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Team for new families')).toBeNull();
});

it('lets someone who only assigns staff open a team, but not make or archive one', async () => {
  const user = userEvent.setup();
  data.canManage = false;
  renderList();
  const table = await teamsTable();
  expect(table.getByRole('link', { name: 'Maths support' })).toHaveAttribute(
    'href',
    '/acme/admin/users/teams/t1',
  );
  expect(screen.queryByRole('link', { name: 'New team' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'More actions for Maths support' }),
  ).toBeNull();
  await user.click(table.getByRole('button', { name: 'Edit Maths support' }));
  expect(push).toHaveBeenCalledWith('/acme/admin/users/teams/t1');
});

it('lets someone who only assigns staff change support routing', async () => {
  data.canManage = false;
  renderRouting();
  expect(await screen.findByRole('button', { name: 'Save routing' })).toBeInTheDocument();
});

it('keeps routing and newcomers off the Teams list (ADR-040 §2)', async () => {
  renderList();
  await teamsTable();
  expect(screen.queryByRole('button', { name: 'Save routing' })).toBeNull();
  expect(screen.queryByLabelText('Team for new families')).toBeNull();
});

it('puts the lead for new families beside the newcomer teams', async () => {
  renderNewcomers();
  expect(await screen.findByLabelText('Team for new tutors')).toBeInTheDocument();
  expect(screen.getByText('Lead for new families')).toBeInTheDocument();
  expect(
    screen.getByRole('heading', { level: 1, name: 'Newcomers' }),
  ).toBeInTheDocument();
});

it('says when the routing can’t be loaded', async () => {
  get.mockRejectedValue(new Error('The API is down.'));
  renderRouting();
  expect(await screen.findByRole('alert')).toHaveTextContent('The API is down.');
});

it('shows a team’s kind beside its name, but not Custom', async () => {
  data.teams[0]!.kind = 'scheduling';
  renderList();
  expect((await teamsTable()).getByText('Scheduling')).toBeInTheDocument();
});

it('shows no kind for a custom team', async () => {
  renderList();
  expect((await teamsTable()).queryByText('Custom')).toBeNull();
});
