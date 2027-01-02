import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FamilyBillingAccountVM } from '@iconicedu/shared-types';
import { fetchFamilyCreditHistory } from '@/lib/api/billing';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import type { AppColors } from '@/lib/theme';
import { BillingHistoryCard } from './billing-history-card';

jest.mock('@/lib/api/billing', () => ({ fetchFamilyCreditHistory: jest.fn() }));
const mockHistory = jest.mocked(fetchFamilyCreditHistory);

const s = makeBillingStyles(new Proxy({}, { get: () => '#000000' }) as AppColors);
const account = {
  currency: 'USD',
  documents: [
    {
      id: 'bill',
      kind: 'lessons_bill',
      status: 'issued',
      number: 12,
      currency: 'USD',
      dueDate: '2026-12-10',
      subtotalMinor: 9000,
      totalDueMinor: 9000,
    },
    {
      id: 'note',
      kind: 'credit_note',
      status: 'issued',
      number: 13,
      currency: 'USD',
      dueDate: null,
      subtotalMinor: 2000,
      totalDueMinor: 0,
    },
    {
      id: 'draft',
      kind: 'credit_top_up',
      status: 'draft',
      number: null,
      currency: 'USD',
      dueDate: null,
      subtotalMinor: 100,
      totalDueMinor: 100,
    },
  ],
  payments: [
    {
      id: 'payment',
      origin: 'autopay',
      status: 'paid',
      currency: 'USD',
      amountMinor: 4500,
      createdAt: '2026-12-01T10:00:00.000Z',
      paidAt: '2026-12-01T10:00:00.000Z',
    },
  ],
} as unknown as FamilyBillingAccountVM;

let client: QueryClient;
const show = (accounts: FamilyBillingAccountVM[], canManage = true) =>
  render(
    <QueryClientProvider client={client}>
      <BillingHistoryCard
        orgId="org-1"
        familyId="family-1"
        accounts={accounts}
        canManage={canManage}
        s={s}
      />
    </QueryClientProvider>,
  );

beforeEach(() => {
  mockHistory.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
});
afterEach(() => client.clear());

it('shows one tab at a time, without drafts', () => {
  show([account]);
  expect(screen.getByRole('tab', { name: 'Bills', selected: true })).toBeTruthy();
  expect(screen.getByText('Lessons bill #12')).toBeTruthy();
  expect(screen.getByText('$90.00')).toBeTruthy();
  expect(screen.getByText('To pay')).toBeTruthy();
  expect(screen.getByText('-$20.00')).toBeTruthy();
  expect(screen.getByText('Credited')).toBeTruthy();
  expect(screen.queryByText('Top-up')).toBeNull();
  expect(screen.queryByText('Autopay')).toBeNull();

  fireEvent.press(screen.getByRole('tab', { name: 'Payments' }));
  expect(screen.getByText('Autopay')).toBeTruthy();
  expect(screen.getByText('$45.00')).toBeTruthy();
  expect(screen.getByText('Paid')).toBeTruthy();
  expect(screen.queryByText('Lessons bill #12')).toBeNull();
});

it('reads what paid each lesson only when asked, and says when it cannot', async () => {
  mockHistory.mockRejectedValue(new Error('offline'));
  show([]);
  expect(screen.getByText('No bills yet.')).toBeTruthy();
  expect(mockHistory).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('tab', { name: 'Lessons paid' }));
  expect(
    await screen.findByText(/Could not load which payment paid each lesson/),
  ).toBeTruthy();
});

it('keeps lesson payments to guardians who manage billing', () => {
  show([account], false);
  expect(screen.queryByRole('tab', { name: 'Lessons paid' })).toBeNull();
});
