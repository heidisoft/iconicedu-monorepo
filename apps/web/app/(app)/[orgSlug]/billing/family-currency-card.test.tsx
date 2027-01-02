import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { FamilyBillingCurrencyVM } from '@iconicedu/shared-types';

import { blockedSentence, FamilyCurrencyCard } from './family-currency-card';

const vm = (
  overrides: Partial<FamilyBillingCurrencyVM> = {},
): FamilyBillingCurrencyVM => ({
  familyId: 'family-1',
  currency: 'USD',
  academyCurrency: 'USD',
  options: ['USD', 'AUD'],
  blockedBy: [],
  cardRequired: [],
  ...overrides,
});

it('lets a guardian switch to another enabled currency (ADR-035 phase 3)', async () => {
  const api = {
    billingCurrency: vi.fn().mockResolvedValue(vm()),
    setBillingCurrency: vi.fn().mockResolvedValue(vm({ currency: 'AUD' })),
  };
  const onChanged = vi.fn();
  render(<FamilyCurrencyCard api={api} familyId="family-1" onChanged={onChanged} />);
  fireEvent.change(await screen.findByLabelText('Currency'), {
    target: { value: 'AUD' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Use AUD' }));
  await waitFor(() =>
    expect(api.setBillingCurrency).toHaveBeenCalledWith('family-1', { currency: 'AUD' }),
  );
  expect(onChanged).toHaveBeenCalled();
});

it('asks for a card from that country before a regional currency (ADR-035)', async () => {
  const api = {
    billingCurrency: vi
      .fn()
      .mockResolvedValue(vm({ options: ['USD', 'AUD', 'LKR'], cardRequired: ['LKR'] })),
    setBillingCurrency: vi.fn(),
  };
  render(<FamilyCurrencyCard api={api} familyId="family-1" onChanged={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText('Currency'), {
    target: { value: 'LKR' },
  });
  expect(screen.getByRole('button', { name: 'Use LKR' })).toHaveProperty(
    'disabled',
    true,
  );
  expect(
    screen.getByText(
      'To pay in LKR, save a card issued in a country that uses LKR, or ask the academy.',
    ),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'AUD' } });
  expect(screen.getByRole('button', { name: 'Use AUD' })).toHaveProperty(
    'disabled',
    false,
  );
});

it('says why the family must ask the academy while something is in flight', async () => {
  const api = {
    billingCurrency: vi
      .fn()
      .mockResolvedValue(vm({ blockedBy: ['active_class', 'unpaid_bill'] })),
    setBillingCurrency: vi.fn(),
  };
  render(<FamilyCurrencyCard api={api} familyId="family-1" onChanged={vi.fn()} />);
  expect(
    await screen.findByText(/Right now a class is active and a bill is unpaid/),
  ).toBeTruthy();
  expect(screen.queryByLabelText('Currency')).toBeNull();
});

it('shows nothing when the academy currency is the only one', async () => {
  const api = {
    billingCurrency: vi.fn().mockResolvedValue(vm({ options: ['USD'] })),
    setBillingCurrency: vi.fn(),
  };
  const { container } = render(
    <FamilyCurrencyCard api={api} familyId="family-1" onChanged={vi.fn()} />,
  );
  await waitFor(() => expect(api.billingCurrency).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

it('joins the reasons into one sentence', () => {
  expect(blockedSentence(['active_class', 'booking_hold', 'unpaid_bill'])).toBe(
    'a class is active, a booking is waiting for payment and a bill is unpaid',
  );
});

it('lets a waiting family settle for the academy currency (ADR-043 §3)', async () => {
  const api = {
    billingCurrency: vi.fn().mockResolvedValue(
      vm({
        options: ['USD'],
        waitingFor: { currency: 'NZD', regional: false },
      }),
    ),
    setBillingCurrency: vi.fn().mockResolvedValue(vm({ options: ['USD'] })),
  };
  render(<FamilyCurrencyCard api={api} familyId="family-1" onChanged={vi.fn()} />);
  expect(await screen.findByText(/You asked to pay in NZD/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Use USD' }));
  await waitFor(() =>
    expect(api.setBillingCurrency).toHaveBeenCalledWith('family-1', { currency: 'USD' }),
  );
});
