import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { FamilyCurrenciesSection } from './family-currencies-section';

const data = {
  academyCurrency: 'USD',
  tutorCounts: { USD: 4, GBP: 2 },
  currencies: [
    {
      currency: 'USD',
      academy: true,
      enabled: true,
      roundingStepMinor: 100,
      roundingStepIsDefault: true,
      familyCount: 12,
      regional: false,
    },
    {
      currency: 'LKR',
      academy: false,
      enabled: true,
      roundingStepMinor: 5000,
      roundingStepIsDefault: true,
      familyCount: 3,
      regional: true,
    },
  ],
  review: [
    {
      familyId: 'family-1',
      familyName: 'Perera family',
      currency: 'LKR',
      regional: true,
      profileCountry: 'US',
      cardCountries: ['US'],
    },
  ],
};

it('lists the currencies families pay in, with their rounding steps (ADR-035 phase 3)', () => {
  render(<FamilyCurrenciesSection data={data} publish={vi.fn()} />);
  const table = screen.getByRole('table', { name: 'Family currencies' });
  expect(within(table).getByText('Academy currency')).toBeTruthy();
  expect(within(table).getAllByText(/\(default\)/)).toHaveLength(2);
});

it('shows how many tutors are paid in each currency, beside families (ADR-040 §9)', () => {
  render(<FamilyCurrenciesSection data={data} publish={vi.fn()} />);
  const table = screen.getByRole('table', { name: 'Family currencies' });
  expect(within(table).getByRole('columnheader', { name: 'Tutors paid' })).toBeTruthy();
  const usd = within(table).getByText('USD').closest('tr')!;
  const lkr = within(table).getByText('LKR').closest('tr')!;
  expect(within(usd).getByText('4')).toBeTruthy();
  expect(within(lkr).getByText('0')).toBeTruthy();
  // A currency only tutors are paid in is named under the table.
  expect(screen.getByText(/Tutors are also paid in GBP \(2\)/)).toBeTruthy();
});

it('changes only the rounding step of the academy currency, which stays enabled', async () => {
  const publish = vi.fn().mockResolvedValue(undefined);
  render(<FamilyCurrenciesSection data={data} publish={publish} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit the USD currency' }));
  const dialog = await screen.findByRole('form', { name: 'Change USD' });
  expect(within(dialog).queryByLabelText(/Families can choose/)).toBeNull();
  fireEvent.change(within(dialog).getByLabelText(/^Round prices up to/), {
    target: { value: '5' },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
    target: { value: 'Prices in fives' },
  });
  fireEvent.submit(dialog);
  await waitFor(() =>
    expect(publish).toHaveBeenCalledWith('/pricing/family-currencies', {
      currency: 'USD',
      enabled: true,
      roundingStepMinor: 500,
      reason: 'Prices in fives',
    }),
  );
});

it('publishes a new currency with a reason', async () => {
  const publish = vi.fn().mockResolvedValue(undefined);
  render(<FamilyCurrenciesSection data={data} publish={publish} />);
  fireEvent.click(screen.getByRole('button', { name: /Add currency/ }));
  const dialog = await screen.findByRole('form', { name: 'Add currency' });
  fireEvent.change(within(dialog).getByLabelText(/^Currency/), {
    target: { value: 'AUD' },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
    target: { value: 'Australian families' },
  });
  fireEvent.submit(dialog);
  await waitFor(() =>
    expect(publish).toHaveBeenCalledWith('/pricing/family-currencies', {
      currency: 'AUD',
      enabled: true,
      roundingStepMinor: null,
      regional: false,
      reason: 'Australian families',
    }),
  );
});

it('marks regional currencies and lists families to review (ADR-035)', async () => {
  const publish = vi.fn().mockResolvedValue(undefined);
  render(<FamilyCurrenciesSection data={data} publish={publish} />);
  expect(screen.getByText('Regional prices')).toBeTruthy();
  const review = screen.getByRole('table', { name: 'Families to review' });
  expect(within(review).getByText('Perera family')).toBeTruthy();
  expect(within(review).getAllByText('US')).toHaveLength(2);

  fireEvent.click(screen.getByRole('button', { name: 'Edit the LKR currency' }));
  const dialog = await screen.findByRole('form', { name: 'Change LKR' });
  const regional = within(dialog).getByLabelText(/^Regional prices/) as HTMLInputElement;
  expect(regional.checked).toBe(true);
  fireEvent.click(regional);
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
    target: { value: 'Same prices everywhere now' },
  });
  fireEvent.submit(dialog);
  await waitFor(() =>
    expect(publish).toHaveBeenCalledWith('/pricing/family-currencies', {
      currency: 'LKR',
      enabled: true,
      roundingStepMinor: null,
      regional: false,
      reason: 'Same prices everywhere now',
    }),
  );
});
