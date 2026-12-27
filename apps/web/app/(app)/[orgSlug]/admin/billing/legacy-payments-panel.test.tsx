import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { CreditHistory } from '../../billing/credit-history-card';
import { LegacyPaymentsPanel } from './legacy-payments-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeOps(overrides: Partial<Record<keyof BillingOperationsApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof BillingOperationsApi] = vi.fn();
      return target[key as keyof BillingOperationsApi];
    },
  }) as unknown as BillingOperationsApi & Record<string, ReturnType<typeof vi.fn>>;
}

const payment = {
  id: 'legacy-1',
  familyId: 'family-1',
  classroomId: null,
  classroomTitle: 'Algebra with Sam',
  currency: 'USD',
  sourceAccountId: 'acct_org',
  transactionId: 'pi_1',
  paymentLinkReference: null,
  amountMinor: 18000,
  refundedMinor: 0,
  paidOn: '2026-12-01',
  billDocumentId: null,
  billAppliedMinor: 0,
  creditMinor: 9000,
  historicalMinor: 9000,
  coveredUntil: null,
  verification: 'stripe_verified' as const,
  importSource: 'manual' as const,
  createdAt: '2026-12-07T00:00:00Z',
};

beforeEach(() => vi.clearAllMocks());

it('prefills from Stripe and records a legacy payment with its unused part as credit', async () => {
  const ops = fakeOps({
    lookupLegacyPayment: vi.fn().mockResolvedValue({
      sourceAccountId: 'acct_org',
      transactionId: 'pi_1',
      verifiable: true,
      found: true,
      amountMinor: 18000,
      refundedMinor: 0,
      currency: 'USD',
      paidOn: '2026-12-01',
      paymentLinkId: 'plink_1',
    }),
    recordLegacyPayment: vi.fn().mockResolvedValue({ duplicate: false, payment }),
  });
  ops.legacyPayments.mockResolvedValueOnce({ payments: [] }).mockResolvedValue({
    payments: [payment],
  });
  const user = userEvent.setup();
  render(<LegacyPaymentsPanel ops={ops} />);
  expect(await screen.findByText('No legacy payments recorded yet')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Record payment' }));
  const form = within(await screen.findByRole('form', { name: 'Record payment' }));
  await user.type(form.getByLabelText('Billing family'), 'family-1');
  await user.type(form.getByLabelText('Transaction id'), 'pi_1');
  await user.click(form.getByRole('button', { name: 'Look up in Stripe' }));
  expect(await form.findByText(/Found in Stripe/)).toBeTruthy();
  expect(ops.lookupLegacyPayment).toHaveBeenCalledWith({
    transactionId: 'pi_1',
    sourceAccountId: undefined,
  });
  await user.type(form.getByLabelText('Unused part (blank for all of it)'), '90.00');
  await user.type(form.getByLabelText('Reason'), 'December link');
  await user.click(form.getByRole('button', { name: 'Record payment' }));
  await waitFor(() =>
    expect(ops.recordLegacyPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        familyId: 'family-1',
        transactionId: 'pi_1',
        allocation: 'credit',
        creditMinor: 9000,
        currency: 'USD',
        reason: 'December link',
      }),
    ),
  );
  expect(await screen.findByText(/Recorded: \$90\.00 credit/)).toBeTruthy();
  // The dialog closes and the new payment shows in the table.
  expect(screen.queryByRole('dialog')).toBeNull();
  const table = await screen.findByRole('table', { name: 'Recorded legacy payments' });
  expect(within(table).getByText('pi_1')).toBeTruthy();
  expect(within(table).getByText('$90.00 credit · $90.00 history')).toBeTruthy();
  expect(within(table).getByText('Verified with Stripe')).toBeTruthy();
});

it('runs a CSV dry run before importing, and imports only what can be recorded', async () => {
  const summary = {
    ready: 1,
    partial: 0,
    refunded: 0,
    duplicate: 1,
    currency_mismatch: 0,
    unresolved: 0,
    invalid: 0,
  };
  const rows = [
    { line: 2, transactionId: 'pi_1', status: 'ready', message: null },
    {
      line: 3,
      transactionId: 'pi_1',
      status: 'duplicate',
      message: 'The same payment appears earlier in this file.',
    },
  ];
  const ops = fakeOps({
    importLegacyPayments: vi
      .fn()
      .mockResolvedValueOnce({ applied: false, summary, rows })
      .mockResolvedValueOnce({ applied: true, summary, rows }),
  });
  const user = userEvent.setup();
  render(<LegacyPaymentsPanel ops={ops} />);
  await user.click(screen.getByRole('button', { name: 'Import CSV' }));
  await screen.findByRole('dialog');
  const file = new File(
    ['transaction_id,allocation\npi_1,credit\npi_1,credit\n'],
    'links.csv',
    {
      type: 'text/csv',
    },
  );
  await user.upload(screen.getByLabelText('CSV file'), file);
  await user.click(screen.getByRole('button', { name: 'Dry run' }));
  expect(await screen.findByText('Already recorded')).toBeTruthy();
  expect(ops.importLegacyPayments).toHaveBeenLastCalledWith(
    expect.objectContaining({ apply: false, fileName: 'links.csv' }),
  );
  await user.click(screen.getByRole('button', { name: 'Import 1 payments' }));
  await waitFor(() =>
    expect(ops.importLegacyPayments).toHaveBeenLastCalledWith(
      expect.objectContaining({ apply: true }),
    ),
  );
});

it('shows which payment paid each lesson and earlier payment link payments', async () => {
  const load = vi.fn().mockResolvedValue({
    familyId: 'family-1',
    currency: 'USD',
    legacyPayments: [payment],
    lessons: [
      {
        enrollmentId: 'enrollment-1',
        occurrenceKey: '2027-01-05T17:00:00.000Z',
        lessonDate: '2027-01-05',
        classroomTitle: 'Algebra with Sam',
        learnerName: 'Ari',
        paymentOption: 'lesson_credit',
        amountMinor: 4500,
        status: 'paid',
        sources: [
          {
            kind: 'legacy_payment',
            label: 'Earlier payment link',
            reference: 'pi_1',
            paidAt: '2026-12-01T00:00:00.000Z',
            amountMinor: 4500,
          },
        ],
      },
    ],
  });
  render(<CreditHistory load={load} familyId="family-1" currency="USD" />);
  expect(
    await screen.findByText('Each lesson, and the payment that covered it.'),
  ).toBeTruthy();
  expect(load).toHaveBeenCalledWith('family-1', 'USD');
  expect(screen.getByText(/Earlier payment link of .*\(pi_1\): \$45\.00/)).toBeTruthy();
  expect(screen.getByText('Verified with Stripe')).toBeTruthy();
  expect(
    screen.getByText(/\$90\.00 kept as credit · \$90\.00 paid earlier lessons/),
  ).toBeTruthy();
});
