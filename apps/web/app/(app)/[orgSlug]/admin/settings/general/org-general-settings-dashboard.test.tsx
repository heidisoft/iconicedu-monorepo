import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OrgProfileVM } from '@iconicedu/shared-types';
import { OrgGeneralSettingsDashboard } from './org-general-settings-dashboard';

const { get, put, refresh } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const profile: OrgProfileVM = {
  id: 'org-1',
  name: 'Iconic Academy',
  slug: 'i',
  contactEmail: 'hello@example.test',
  contactPhone: null,
  websiteUrl: null,
  address: null,
  timezone: 'Australia/Sydney',
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(profile);
});

it('shows the organization details, with the web address as a fixed chip', async () => {
  render(<OrgGeneralSettingsDashboard orgId="org-1" />);
  expect(await screen.findByLabelText(/^Name/)).toHaveValue('Iconic Academy');
  expect(screen.getByText('Web address: /i')).toBeInTheDocument();
  expect(screen.getByText('IA')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  expect(screen.getByLabelText('Timezone')).toHaveValue('Australia/Sydney');
  expect(screen.getByLabelText('Contact email')).toHaveValue('hello@example.test');
  expect(get).toHaveBeenCalledWith('/orgs/org-1/profile', undefined, {
    cache: 'no-store',
  });
  expect(screen.queryByText(/AI/)).not.toBeInTheDocument();
});

it('saves the details, sends empty fields as null and refreshes a new name', async () => {
  put.mockResolvedValue({ ...profile, name: 'Iconic Tutors', contactEmail: null });
  const user = userEvent.setup();
  render(<OrgGeneralSettingsDashboard orgId="org-1" />);

  const name = await screen.findByLabelText(/^Name/);
  await user.clear(name);
  await user.type(name, 'Iconic Tutors');
  await user.clear(screen.getByLabelText('Contact email'));
  await user.type(screen.getByLabelText('Phone'), '+61 2 5550 0000');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));

  expect(put).toHaveBeenCalledWith('/orgs/org-1/profile', {
    name: 'Iconic Tutors',
    contactEmail: null,
    contactPhone: '+61 2 5550 0000',
    websiteUrl: null,
    address: null,
    timezone: 'Australia/Sydney',
  });
  expect(await screen.findByText('Organization details saved.')).toBeInTheDocument();
  expect(refresh).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});

it('discards unsaved edits', async () => {
  const user = userEvent.setup();
  render(<OrgGeneralSettingsDashboard orgId="org-1" />);
  await user.type(await screen.findByLabelText('Phone'), '123');
  expect(screen.getByText('You have unsaved changes.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  expect(screen.getByLabelText('Phone')).toHaveValue('');
  expect(put).not.toHaveBeenCalled();
});

it('reports a refused save', async () => {
  put.mockRejectedValue(new Error('Enter a valid contact email'));
  const user = userEvent.setup();
  render(<OrgGeneralSettingsDashboard orgId="org-1" />);
  await user.clear(await screen.findByLabelText('Contact email'));
  await user.type(screen.getByLabelText('Contact email'), 'bad@example');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Enter a valid contact email',
  );
});
