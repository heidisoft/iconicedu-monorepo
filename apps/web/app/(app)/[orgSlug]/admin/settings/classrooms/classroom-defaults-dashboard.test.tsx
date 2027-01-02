import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ClassroomDefaultsVM } from '@iconicedu/shared-types';
import { ClassroomDefaultsDashboard } from './classroom-defaults-dashboard';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const saved: ClassroomDefaultsVM = {
  orgId: 'org-1',
  liveSessionsEnabled: true,
  liveSessionProviders: ['daily', 'zoom'],
  meetingProvider: 'zoom',
  meetingMode: 'video',
  themeKey: 'teal',
  iconKey: 'sparkles',
  updatedAt: '2026-12-14T10:00:00.000Z',
  canEdit: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(saved);
});

const renderDashboard = () =>
  render(<ClassroomDefaultsDashboard orgId="org-1" orgSlug="i" />);

it('shows the saved defaults with the providers admins may pick', async () => {
  renderDashboard();
  expect(await screen.findByLabelText('Default provider')).toHaveValue('zoom');
  expect(get).toHaveBeenCalledWith('/classroom-defaults/org-1', undefined, {
    cache: 'no-store',
  });
  const providers = within(screen.getByRole('group', { name: 'Providers' }));
  expect(providers.getByRole('checkbox', { name: 'Daily Meetings' })).toBeChecked();
  expect(providers.getByRole('checkbox', { name: 'Zoom (Video SDK)' })).toBeChecked();
  expect(providers.getByRole('checkbox', { name: 'External' })).not.toBeChecked();
  expect(screen.getByRole('radio', { name: 'Teal' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});

it('saves a new provider, colour and icon', async () => {
  put.mockImplementation((_path, body) => Promise.resolve({ ...saved, ...body }));
  const user = userEvent.setup();
  renderDashboard();

  await user.selectOptions(await screen.findByLabelText('Default provider'), 'daily');
  await user.click(screen.getByRole('radio', { name: 'Violet' }));
  await user.click(screen.getByRole('radio', { name: 'Math Calculator' }));
  expect(screen.getByText('You have unsaved changes.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));

  expect(put).toHaveBeenCalledWith('/classroom-defaults/org-1', {
    liveSessionsEnabled: true,
    liveSessionProviders: ['daily', 'zoom'],
    meetingProvider: 'daily',
    meetingMode: 'video',
    themeKey: 'violet',
    iconKey: 'calculator',
  });
  expect(await screen.findByText('Classroom defaults saved.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});

it('clears the default when its provider is no longer allowed, and warns that booking stops', async () => {
  const user = userEvent.setup();
  renderDashboard();
  await user.click(await screen.findByRole('checkbox', { name: 'Zoom (Video SDK)' }));
  expect(screen.getByLabelText('Default provider')).toHaveValue('');
  expect(
    screen.getByText(/Families can’t book lessons until you choose one/),
  ).toBeInTheDocument();
  expect(
    within(screen.getByLabelText('Default provider')).queryByRole('option', {
      name: 'Zoom (Video SDK)',
    }),
  ).not.toBeInTheDocument();
});

it('discards unsaved edits', async () => {
  const user = userEvent.setup();
  renderDashboard();
  await user.click(await screen.findByRole('radio', { name: 'Rose' }));
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  expect(screen.getByRole('radio', { name: 'Teal' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(put).not.toHaveBeenCalled();
});

it('is read-only for people who may only view classrooms', async () => {
  get.mockResolvedValue({ ...saved, canEdit: false });
  renderDashboard();
  expect(await screen.findByLabelText('Default provider')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(screen.getByText(/You can view these defaults/)).toBeInTheDocument();
});

it('reports a refused save', async () => {
  put.mockRejectedValue(new Error('The default provider must be one admins may pick.'));
  const user = userEvent.setup();
  renderDashboard();
  await user.selectOptions(await screen.findByLabelText('Mode'), 'audio');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The default provider must be one admins may pick.',
  );
});
