import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { PayFxRateVM } from '@iconicedu/shared-types';
import { PayFxRatesCard, type PayFxRatesApi } from './pay-fx-rates-card';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const lkr: PayFxRateVM = {
  payCurrency: 'LKR',
  billingCurrency: 'USD',
  month: '2026-12',
  rate: null,
  source: null,
  locked: false,
  todayRate: '320.4',
  tutorCount: 2,
};

function fakeApi(rows: PayFxRateVM[]) {
  return {
    list: vi.fn().mockResolvedValue(rows),
    publish: vi.fn().mockResolvedValue({ id: 'rate' }),
  } satisfies PayFxRatesApi;
}

it('sets a month’s rate for a pay currency before any lesson is charged', async () => {
  const user = userEvent.setup();
  const api = fakeApi([lkr]);
  render(<PayFxRatesCard orgId="org-a" api={api} />);
  const table = within(
    await screen.findByRole('table', { name: 'Tutor pay exchange rates' }),
  );
  expect(table.getByText('2 tutors')).toBeVisible();
  expect(
    table.getByText('Not set: today’s rate locks when the first lesson is charged.'),
  ).toBeVisible();
  await user.click(table.getByRole('button', { name: 'Set rate' }));
  const form = within(screen.getByRole('form', { name: 'Set the LKR rate' }));
  expect(form.getByLabelText(/LKR per 1 USD/)).toHaveValue('320.4');
  await user.clear(form.getByLabelText(/LKR per 1 USD/));
  await user.type(form.getByLabelText(/LKR per 1 USD/), '318.75');
  await user.type(form.getByLabelText(/Reason/), 'Bank rate on the 1st');
  await user.click(form.getByRole('button', { name: 'Save rate' }));
  await waitFor(() =>
    expect(api.publish).toHaveBeenCalledWith({
      payCurrency: 'LKR',
      month: expect.stringMatching(/^\d{4}-\d{2}$/),
      rate: '318.75',
      reason: 'Bank rate on the 1st',
    }),
  );
  expect(await screen.findByText(/Saved: 1 USD = 318.75 LKR/)).toBeVisible();
});

it('shows a locked rate without a way to change it', async () => {
  render(
    <PayFxRatesCard
      orgId="org-a"
      api={fakeApi([{ ...lkr, rate: '321', source: 'feed', locked: true }])}
    />,
  );
  expect(await screen.findByText('1 USD = 321 LKR')).toBeVisible();
  expect(screen.getByText('Locked')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Set rate' })).not.toBeInTheDocument();
});

it('says where to start when no tutor is paid in another currency', async () => {
  render(<PayFxRatesCard orgId="org-a" api={fakeApi([])} />);
  expect(await screen.findByText(/No tutor is paid in another currency/)).toBeVisible();
});
