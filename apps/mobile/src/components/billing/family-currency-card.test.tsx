import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  FAMILY_CURRENCY_COPY,
  type FamilyBillingCurrencyVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import { fetchFamilyBillingCurrency, setFamilyBillingCurrency } from '@/lib/api/billing';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { FamilyCurrencyCard } from './family-currency-card';

jest.mock('@/lib/api/billing', () => ({
  fetchFamilyBillingCurrency: jest.fn(),
  setFamilyBillingCurrency: jest.fn(),
}));

const s = makeBillingStyles(lightColors);
const read = fetchFamilyBillingCurrency as jest.Mock;
const set = setFamilyBillingCurrency as jest.Mock;

const state = (over: Partial<FamilyBillingCurrencyVM> = {}): FamilyBillingCurrencyVM => ({
  familyId: 'f-1',
  currency: 'USD',
  academyCurrency: 'USD',
  options: ['USD', 'AUD', 'LKR'],
  blockedBy: [],
  cardRequired: [],
  ...over,
});

function renderCard(onChanged = jest.fn()) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  render(
    <QueryClientProvider client={client}>
      <FamilyCurrencyCard orgId="org-1" familyId="f-1" onChanged={onChanged} s={s} />
    </QueryClientProvider>,
  );
  return onChanged;
}

beforeEach(() => jest.clearAllMocks());

it('stays hidden while the academy offers only one currency', async () => {
  read.mockResolvedValue(state({ options: ['USD'] }));
  renderCard();
  await waitFor(() => expect(read).toHaveBeenCalledWith('org-1', 'f-1'));
  expect(screen.queryByText(FAMILY_CURRENCY_COPY.title)).toBeNull();
});

it('switches the family to another enabled currency and reloads Billing', async () => {
  read.mockResolvedValue(state());
  set.mockResolvedValue(state({ currency: 'AUD' }));
  const onChanged = renderCard();
  expect(await screen.findByText(FAMILY_CURRENCY_COPY.explainer('USD'))).toBeTruthy();
  const use = screen.getByRole('button', { name: 'Use USD' });
  expect(use.props.accessibilityState.disabled).toBe(true);

  fireEvent.press(screen.getByRole('radio', { name: 'AUD' }));
  fireEvent.press(screen.getByRole('button', { name: 'Use AUD' }));
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith('org-1', 'f-1', { currency: 'AUD' }),
  );
  expect(onChanged).toHaveBeenCalled();
  expect(await screen.findByText(FAMILY_CURRENCY_COPY.explainer('AUD'))).toBeTruthy();
});

it('asks for a card from that country before a regional currency (ADR-035)', async () => {
  read.mockResolvedValue(state({ cardRequired: ['LKR'] }));
  renderCard();
  fireEvent.press(await screen.findByRole('radio', { name: 'LKR' }));
  expect(screen.getByText(FAMILY_CURRENCY_COPY.cardRequired('LKR'))).toBeTruthy();
  const use = screen.getByRole('button', { name: 'Use LKR' });
  expect(use.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(use);
  expect(set).not.toHaveBeenCalled();
});

it('says why the family must ask the academy, and offers no choice', async () => {
  read.mockResolvedValue(state({ blockedBy: ['active_class', 'unpaid_bill'] }));
  renderCard();
  expect(
    await screen.findByText(
      FAMILY_CURRENCY_COPY.blocked(['active_class', 'unpaid_bill']),
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('shows the reason a change was refused', async () => {
  read.mockResolvedValue(state());
  set.mockRejectedValue(new ApiError('A bill is unpaid in USD.', 409));
  renderCard();
  fireEvent.press(await screen.findByRole('radio', { name: 'LKR' }));
  fireEvent.press(screen.getByRole('button', { name: 'Use LKR' }));
  expect(await screen.findByText('A bill is unpaid in USD.')).toBeTruthy();
});

it('lets a waiting family settle for the academy currency (ADR-043 §3)', async () => {
  read.mockResolvedValue(
    state({ options: ['USD'], waitingFor: { currency: 'NZD', regional: false } }),
  );
  set.mockResolvedValue(state({ options: ['USD'] }));
  renderCard();
  expect(await screen.findByText(FAMILY_CURRENCY_COPY.waiting('NZD'))).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Use USD' }));
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith('org-1', 'f-1', { currency: 'USD' }),
  );
});
