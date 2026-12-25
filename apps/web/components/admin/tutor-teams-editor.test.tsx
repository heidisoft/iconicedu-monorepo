import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TutorTeamsResponse } from '@iconicedu/shared-types';
import { TutorTeamsEditor } from './tutor-teams-editor';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

const maths = { id: 't1', name: 'Maths support', memberCount: 3 };
const weekend = { id: 't2', name: 'Weekend desk', memberCount: 1 };
let current: TutorTeamsResponse;

beforeEach(() => {
  vi.resetAllMocks();
  current = { teams: [maths], teamOptions: [maths, weekend], canAssign: true };
  get.mockImplementation(async () => current);
});

const show = (onSaved?: () => void) =>
  render(
    <TutorTeamsEditor
      orgId="org"
      tutorProfileId="tara"
      teamsHref="/i/admin/users/teams"
      onSaved={onSaved}
    />,
  );

it('chooses a tutor’s teams, bringing the classrooms they are in now', async () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  put.mockResolvedValue([maths, weekend]);
  show(onSaved);
  expect(await screen.findByLabelText('Maths support · 3 people')).toBeChecked();
  expect(get).toHaveBeenCalledWith(expect.stringContaining('/staff-teams/tutors/tara'));
  expect(screen.getByRole('button', { name: 'Save teams' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Manage teams' })).toHaveAttribute(
    'href',
    '/i/admin/users/teams',
  );
  await user.click(screen.getByLabelText('Weekend desk · 1 person'));
  expect(
    screen.getByLabelText('Also look after the classrooms they’re in now'),
  ).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Save teams' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(put).toHaveBeenCalledWith('/staff-teams/tutors/tara', {
    orgId: 'org',
    teamIds: ['t1', 't2'],
    expectedTeamIds: ['t1'],
    withClassrooms: true,
  });
  expect(screen.getByRole('button', { name: 'Save teams' })).toBeDisabled();
});

it('takes a tutor off a team without asking about classrooms', async () => {
  const user = userEvent.setup();
  put.mockResolvedValue([]);
  show();
  await user.click(await screen.findByLabelText('Maths support · 3 people'));
  expect(
    screen.queryByLabelText('Also look after the classrooms they’re in now'),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Save teams' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/staff-teams/tutors/tara',
      expect.objectContaining({ teamIds: [], expectedTeamIds: ['t1'] }),
    ),
  );
});

it('says when someone else changed the teams first', async () => {
  const user = userEvent.setup();
  put.mockRejectedValue(
    Object.assign(new Error('Someone else changed this tutor’s teams.'), { status: 409 }),
  );
  show();
  await user.click(await screen.findByLabelText('Weekend desk · 1 person'));
  await user.click(screen.getByRole('button', { name: 'Save teams' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Someone else changed this tutor’s teams.',
  );
});

it('shows a tutor’s teams to someone who can’t change them', async () => {
  current = { teams: [maths], teamOptions: null, canAssign: false };
  show();
  expect(await screen.findByText('Maths support · 3 people')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save teams' })).toBeNull();
});

it('offers to try again when the teams can’t be loaded', async () => {
  const user = userEvent.setup();
  get.mockRejectedValueOnce(new Error('Network down'));
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByLabelText('Maths support · 3 people')).toBeChecked();
});
