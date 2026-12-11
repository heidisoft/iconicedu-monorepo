import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OrgManualFxRatesResponse } from '@iconicedu/shared-types';
import { ManualFxRatesCard } from './manual-fx-rates-card';

const { get, put, del } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put, delete: del }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const offline: OrgManualFxRatesResponse = {
  base: 'USD',
  feedAvailable: false,
  feedRatesAsOf: null,
  rates: [{ quote: 'LKR', rate: 300, updatedAt: '2026-12-05T10:00:00Z', feedRate: null }],
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(offline);
});

it('shows the service is down and lists the manual rates', async () => {
  render(<ManualFxRatesCard orgId="org-1" />);

  expect(await screen.findByText('Rates service unavailable')).toBeInTheDocument();
  const table = screen.getByRole('table', { name: 'Manual exchange rates' });
  expect(within(table).getByText('1 USD = 300 LKR')).toBeInTheDocument();
  expect(within(table).getByText('Not listed')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/fx/orgs/org-1/manual-rates', undefined, {
    cache: 'no-store',
  });
});

it('saves a rate for a chosen currency', async () => {
  put.mockResolvedValue({
    ...offline,
    rates: [
      ...offline.rates,
      { quote: 'AUD', rate: 1.52, updatedAt: '2026-12-10T10:00:00Z', feedRate: null },
    ],
  });
  render(<ManualFxRatesCard orgId="org-1" />);
  await screen.findByText('1 USD = 300 LKR');

  await userEvent.click(screen.getByRole('button', { name: 'Add rate' }));
  const form = within(await screen.findByRole('form', { name: 'Add rate' }));
  await userEvent.selectOptions(form.getByLabelText(/Currency/), 'AUD');
  // The billing currency is not offered against itself.
  expect(form.queryByRole('option', { name: /^USD ·/ })).toBeNull();
  await userEvent.type(form.getByLabelText(/Units per 1 USD/), '1.52');
  await userEvent.click(form.getByRole('button', { name: 'Save rate' }));

  expect(put).toHaveBeenCalledWith('/fx/orgs/org-1/manual-rates/AUD', { rate: 1.52 });
  expect(await screen.findByText('1 USD = 1.52 AUD')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('changes a rate from a form filled with it', async () => {
  put.mockResolvedValue({
    ...offline,
    rates: [{ ...offline.rates[0]!, rate: 310 }],
  });
  render(<ManualFxRatesCard orgId="org-1" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit the LKR rate' }));
  const form = within(await screen.findByRole('form', { name: 'Change the LKR rate' }));
  const rate = form.getByLabelText(/Units per 1 USD/);
  expect(rate).toHaveValue(300);
  await userEvent.clear(rate);
  await userEvent.type(rate, '310');
  await userEvent.click(form.getByRole('button', { name: 'Save rate' }));
  expect(put).toHaveBeenCalledWith('/fx/orgs/org-1/manual-rates/LKR', { rate: 310 });
});

it('removes a rate', async () => {
  del.mockResolvedValue({ ...offline, rates: [] });
  render(<ManualFxRatesCard orgId="org-1" />);

  await userEvent.click(
    await screen.findByRole('button', { name: 'More actions for the LKR rate' }),
  );
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));

  expect(del).toHaveBeenCalledWith('/fx/orgs/org-1/manual-rates/LKR');
  expect(await screen.findByText('No manual rates yet.')).toBeInTheDocument();
});

it('asks for billing settings first', async () => {
  get.mockResolvedValue({ ...offline, base: null, rates: [] });
  render(<ManualFxRatesCard orgId="org-1" />);

  expect(
    await screen.findByText('Publish billing settings with a currency first.'),
  ).toBeInTheDocument();
});
