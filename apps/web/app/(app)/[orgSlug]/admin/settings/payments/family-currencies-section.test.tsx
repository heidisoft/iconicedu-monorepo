import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { FamilyCurrenciesSection } from './family-currencies-section';

const data = {
  academyCurrency: 'USD',
  currencies: [
    {
      currency: 'USD',
      academy: true,
      enabled: true,
      roundingStepMinor: 50,
      roundingStepIsDefault: true,
      familyCount: 12,
    },
    {
      currency: 'LKR',
      academy: false,
      enabled: true,
      roundingStepMinor: 5000,
      roundingStepIsDefault: true,
      familyCount: 3,
    },
  ],
};

it('lists the currencies families pay in, with their rounding steps (ADR-035 phase 3)', () => {
  render(<FamilyCurrenciesSection data={data} publish={vi.fn()} />);
  const table = screen.getByRole('table', { name: 'Family currencies' });
  expect(within(table).getByText('Academy currency')).toBeTruthy();
  expect(within(table).getByText('Not rounded')).toBeTruthy();
  expect(within(table).getByText(/\(default\)/)).toBeTruthy();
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
      reason: 'Australian families',
    }),
  );
});
