import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingStaffOps } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { billingStaffAreaApi } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { BillingActionsProvider } from './billing-actions';
import {
  DocumentFileActions,
  ExceptionQueuePanel,
  FamiliesPanel,
  OverviewPanel,
  PaymentsReceivedPanel,
  PayoutsPanel,
  ReportsPanel,
} from './staff-area-panels';

function fakeOps(overrides: Record<string, unknown> = {}) {
  // ADR-035: only the academy currency unless a test says otherwise.
  const defaults = {
    familyCurrency: vi
      .fn()
      .mockResolvedValue({ currency: 'USD', options: ['USD'], blockedBy: [] }),
  };
  return new Proxy({ ...defaults, ...overrides } as Record<string, unknown>, {
    get: (target, key: string) => {
      if (!(key in target)) target[key] = vi.fn();
      return target[key];
    },
  }) as unknown as BillingStaffOps & Record<string, ReturnType<typeof vi.fn>>;
}

beforeEach(() => vi.clearAllMocks());

it('calls the staff-area API routes', async () => {
  const api = {
    get: vi.fn(),
    getText: vi.fn(),
    getBlob: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  };
  const area = billingStaffAreaApi(api, 'org-1');
  await area.searchFamilies({ q: 'Rivera', filter: 'past_due' });
  await area.reportCsv('unpaid_by_age', { from: '2026-12-01' });
  await area.documentPdf('doc/1');
  await area.resendDocument('doc-1', 'resend:key');
  expect(api.get).toHaveBeenCalledWith(
    '/billing/org-1/staff-families',
    { q: 'Rivera', filter: 'past_due' },
    { cache: 'no-store' },
  );
  expect(api.getText).toHaveBeenCalledWith(
    '/billing/org-1/reports/unpaid_by_age/csv',
    { from: '2026-12-01' },
    { cache: 'no-store' },
  );
  expect(api.getBlob).toHaveBeenCalledWith(
    '/billing/org-1/documents/doc%2F1/pdf',
    {},
    {
      cache: 'no-store',
    },
  );
  expect(api.post).toHaveBeenCalledWith('/billing/org-1/documents/doc-1/resend', {
    operationKey: 'resend:key',
  });
});

it('shows this month’s figures on the overview', async () => {
  const ops = fakeOps({
    overview: vi.fn().mockResolvedValue({
      month: '2026-12',
      billingTimezone: 'UTC',
      totals: [
        {
          currency: 'USD',
          collectedMinor: 12_000,
          dueMinor: 3_000,
          pastDueMinor: 6_000,
          unusedCreditMinor: 500,
          refundsPendingMinor: 0,
        },
      ],
      refundsPendingCount: 0,
      openExceptionCount: 2,
      nextStatementDate: '2027-01-04',
      nextTopUpDate: '2026-12-27',
    }),
  });
  render(<OverviewPanel ops={ops} />);
  expect(await screen.findByText('$120.00')).toBeInTheDocument();
  expect(screen.getByText('$60.00')).toBeInTheDocument();
  expect(screen.getByText('2027-01-04')).toBeInTheDocument();
  expect(screen.getByText('2')).toBeInTheDocument();
});

it('shows the month’s lessons in the academy currency when some are in a family currency (ADR-035)', async () => {
  const overview = {
    month: '2038-01',
    billingTimezone: 'UTC',
    totals: [],
    refundsPendingCount: 0,
    openExceptionCount: 0,
    nextStatementDate: null,
    nextTopUpDate: null,
    lessonsInAcademy: {
      currency: 'USD',
      familyPriceMinor: 9018,
      marginMinor: 1017,
      exchangeMinor: -69,
      unconvertedCount: 1,
    },
  };
  const ops = fakeOps({ overview: vi.fn().mockResolvedValue(overview) });
  render(<OverviewPanel ops={ops} />);
  expect(await screen.findByText('Lessons this month in USD')).toBeInTheDocument();
  expect(screen.getByText(/1 lesson waits for its month’s rate/)).toBeInTheDocument();
  expect(screen.getByText('Exchange gain or loss')).toBeInTheDocument();
});

it('applies the date filter to the payments table', async () => {
  const paymentsReceived = vi.fn().mockResolvedValue({
    from: '2026-12-01',
    to: '2027-01-01',
    payments: [],
  });
  const user = userEvent.setup();
  render(<PaymentsReceivedPanel ops={fakeOps({ paymentsReceived })} />);
  const table = screen.getByRole('table', { name: 'Payments received' });
  expect(
    await within(table).findByText('No payments in this period.'),
  ).toBeInTheDocument();
  await user.clear(screen.getByLabelText('From'));
  await user.type(screen.getByLabelText('From'), '2026-12-05');
  await user.click(screen.getByRole('button', { name: 'Show' }));
  await waitFor(() =>
    expect(paymentsReceived).toHaveBeenLastCalledWith({
      from: '2026-12-05',
      to: '2027-01-01',
    }),
  );
});

it('lists payments with their split and refunds unused credit from one', async () => {
  const ops = fakeOps({
    paymentsReceived: vi.fn().mockResolvedValue({
      from: '2026-12-01',
      to: '2027-01-01',
      payments: [
        {
          id: 'pay-1',
          source: 'family_payment',
          paidAt: '2026-12-03T10:00:00Z',
          familyId: 'family-1',
          familyName: 'Rivera family',
          method: 'online_checkout',
          currency: 'USD',
          amountMinor: 9_000,
          unappliedMinor: 0,
          externalReference: null,
          stripePaymentIntentId: 'pi_1',
          stripeUrl: 'https://dashboard.stripe.com/acct_1/payments/pi_1',
          splits: [
            {
              kind: 'document',
              description: 'lessons bill #4',
              quotedMinor: 9_000,
              appliedMinor: 9_000,
            },
          ],
        },
      ],
    }),
    refundCredit: vi.fn().mockResolvedValue({ id: 'refund-1' }),
  });
  const user = userEvent.setup();
  render(<PaymentsReceivedPanel ops={ops} />);
  expect(await screen.findByText('lessons bill #4: $90.00')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open in Stripe' })).toHaveAttribute(
    'href',
    'https://dashboard.stripe.com/acct_1/payments/pi_1',
  );
  await user.click(screen.getByRole('button', { name: 'Refund…' }));
  await user.type(screen.getByLabelText('Refund amount (USD)'), '20');
  await user.type(screen.getByLabelText('Reason'), 'Lesson cancelled');
  await user.click(screen.getByRole('button', { name: 'Refund' }));
  expect(ops.refundCredit).toHaveBeenCalledWith({
    familyId: 'family-1',
    currency: 'USD',
    amountMinor: 2_000,
    reason: 'Lesson cancelled',
  });
});

it('shows payouts not matched to billing', async () => {
  const ops = fakeOps({
    payouts: vi.fn().mockResolvedValue({
      month: '2026-12',
      connected: true,
      error: null,
      payouts: [
        {
          id: 'po_1',
          status: 'paid',
          arrivalDate: '2026-12-04',
          currency: 'USD',
          amountMinor: 9_000,
          paymentsMinor: 9_300,
          refundsMinor: 0,
          feesMinor: 300,
          otherMinor: 0,
          matchedCount: 1,
          unmatchedCount: 1,
          stripeUrl: 'https://dashboard.stripe.com/acct_1/payouts/po_1',
          transactions: [
            {
              id: 'txn_2',
              type: 'payment',
              grossMinor: 300,
              feeMinor: 0,
              netMinor: 300,
              sourceId: 'pi_x',
              match: 'not_in_billing',
              familyName: null,
            },
          ],
        },
      ],
    }),
  });
  render(<PayoutsPanel ops={ops} />);
  expect(await screen.findByText('1 not matched')).toBeInTheDocument();
  expect(screen.getByText(/pi_x/)).toHaveTextContent('not in billing');
  expect(screen.getByRole('table', { name: 'Payouts to bank' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-11' } });
  await waitFor(() => expect(ops.payouts).toHaveBeenLastCalledWith('2026-11'));
});

it('searches families by filter and opens one family’s billing', async () => {
  const ops = fakeOps({
    searchFamilies: vi.fn().mockResolvedValue({
      families: [
        {
          familyId: 'family-1',
          familyName: 'Rivera family',
          learnerNames: ['Ana'],
          flags: ['past_due'],
        },
      ],
    }),
    familyDetail: vi.fn().mockResolvedValue({
      familyId: 'family-1',
      familyName: 'Rivera family',
      learners: [],
      classrooms: [],
      optionHistory: [],
      ledger: [],
      documents: [],
      payments: [],
      refunds: [],
      summary: {
        familyId: 'family-1',
        classrooms: [],
        accounts: [],
        onlinePayments: false,
      },
    }),
  });
  const user = userEvent.setup();
  render(<FamiliesPanel ops={ops} />);
  expect(await screen.findByText('Past due')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Needs attention'), 'past_due');
  await user.click(screen.getByRole('button', { name: 'Search' }));
  expect(ops.searchFamilies).toHaveBeenLastCalledWith({
    q: undefined,
    filter: 'past_due',
  });
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(await screen.findByLabelText('Rivera family billing')).toBeInTheDocument();
  expect(ops.familyDetail).toHaveBeenCalledWith('family-1');
});

it('opens the family a family page linked to, first in the list (ADR-040 §1)', async () => {
  window.history.replaceState(null, '', '/i/admin/billing/families?family=family-2');
  const detail = (familyId: string, familyName: string) => ({
    familyId,
    familyName,
    learners: [],
    classrooms: [],
    optionHistory: [],
    ledger: [],
    documents: [],
    payments: [],
    refunds: [],
    summary: { familyId, classrooms: [], accounts: [], onlinePayments: false },
  });
  const ops = fakeOps({
    searchFamilies: vi.fn().mockResolvedValue({
      families: [
        { familyId: 'family-1', familyName: 'Adams family', learnerNames: [], flags: [] },
        {
          familyId: 'family-2',
          familyName: 'Rivera family',
          learnerNames: [],
          flags: [],
        },
      ],
    }),
    familyDetail: vi.fn((id: string) =>
      Promise.resolve(detail(id, id === 'family-2' ? 'Rivera family' : 'Adams family')),
    ),
  });
  try {
    render(<FamiliesPanel ops={ops} />);
    expect(await screen.findByLabelText('Rivera family billing')).toBeInTheDocument();
    expect(ops.familyDetail).toHaveBeenCalledWith('family-2');
    const rows = within(screen.getByRole('table', { name: 'Families' })).getAllByRole(
      'row',
    );
    expect(rows[1]).toHaveTextContent('Rivera family');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('moves a family and its booked classes to another currency, and says how many moved (ADR-035)', async () => {
  const currency = {
    familyId: 'family-1',
    currency: 'USD',
    academyCurrency: 'USD',
    options: ['USD', 'AUD'],
    blockedBy: ['active_class'],
  };
  const ops = fakeOps({
    searchFamilies: vi.fn().mockResolvedValue({
      families: [
        {
          familyId: 'family-1',
          familyName: 'Rivera family',
          learnerNames: [],
          flags: [],
        },
      ],
    }),
    familyDetail: vi.fn().mockResolvedValue({
      familyId: 'family-1',
      familyName: 'Rivera family',
      learners: [],
      classrooms: [],
      optionHistory: [],
      ledger: [],
      documents: [],
      payments: [],
      refunds: [],
      summary: {
        familyId: 'family-1',
        classrooms: [],
        accounts: [],
        onlinePayments: false,
      },
    }),
    familyCurrency: vi.fn().mockResolvedValue(currency),
    setFamilyCurrency: vi
      .fn()
      .mockResolvedValue({ ...currency, currency: 'AUD', movedClassCount: 2 }),
  });
  const user = userEvent.setup();
  render(<FamiliesPanel ops={ops} />);
  await user.click(await screen.findByRole('button', { name: 'Open' }));
  expect(
    await screen.findByText(/Changing it moves the family’s booked classes too/),
  ).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText(/^Currency/), 'AUD');
  await user.type(screen.getByLabelText(/^Reason/), 'Moved to Australia');
  await user.click(screen.getByRole('button', { name: 'Change currency' }));
  expect(ops.setFamilyCurrency).toHaveBeenCalledWith('family-1', {
    currency: 'AUD',
    reason: 'Moved to Australia',
  });
  expect(
    await screen.findByText(/2 booked classes bill in AUD from today, at AUD prices/),
  ).toBeInTheDocument();
});

it('shows staff the currency a family is waiting for (ADR-043 §3)', async () => {
  const currency = {
    familyId: 'family-1',
    currency: 'USD',
    academyCurrency: 'USD',
    options: ['USD'],
    blockedBy: [],
    waitingFor: { currency: 'NZD', regional: false },
  };
  const ops = fakeOps({
    searchFamilies: vi.fn().mockResolvedValue({
      families: [
        {
          familyId: 'family-1',
          familyName: 'Rivera family',
          learnerNames: [],
          flags: [],
        },
      ],
    }),
    familyDetail: vi.fn().mockResolvedValue({
      familyId: 'family-1',
      familyName: 'Rivera family',
      learners: [],
      classrooms: [],
      optionHistory: [],
      ledger: [],
      documents: [],
      payments: [],
      refunds: [],
      summary: {
        familyId: 'family-1',
        classrooms: [],
        accounts: [],
        onlinePayments: false,
      },
    }),
    familyCurrency: vi.fn().mockResolvedValue(currency),
  });
  const user = userEvent.setup();
  render(<FamiliesPanel ops={ops} />);
  await user.click(await screen.findByRole('button', { name: 'Open' }));
  expect(
    await screen.findByText(/Asked to pay in NZD, which can’t be used yet/),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Change currency' })).toBeEnabled();
});

it('shows one queue with the family status and the allowed next action', async () => {
  const ops = fakeOps({
    exceptionQueue: vi
      .fn()
      .mockResolvedValueOnce({
        counts: { refund_requested: 1, pending_switch: 1 },
        exceptions: [
          {
            id: 'refund_requested:r1',
            kind: 'refund_requested',
            category: 'refund',
            sourceId: 'r1',
            familyId: 'family-1',
            familyName: 'Rivera family',
            currency: 'USD',
            amountMinor: 500,
            occurredAt: '2026-12-01T00:00:00Z',
            dueDate: null,
            familyStatus: 'Refund requested, waiting for approval',
            affected: 'Credit refund',
            detail: null,
            nextActions: ['approve_refund', 'reject_refund'],
          },
          {
            id: 'pending_switch:s1',
            kind: 'pending_switch',
            category: 'switch',
            sourceId: 's1',
            familyId: 'family-1',
            familyName: 'Rivera family',
            currency: null,
            amountMinor: null,
            occurredAt: '2026-12-02T00:00:00Z',
            dueDate: '2027-01-01',
            familyStatus: 'Switching to pay after lessons on 2027-01-01',
            affected: 'Ana, Algebra',
            detail: null,
            nextActions: ['open_family'],
          },
        ],
      })
      .mockResolvedValue({ counts: {}, exceptions: [] }),
    approveRefund: vi.fn().mockResolvedValue({}),
  });
  const user = userEvent.setup();
  render(<ExceptionQueuePanel ops={ops} />);
  const refund = (await screen.findByText('Refund awaiting approval')).closest('tr')!;
  expect(within(refund).getByText(/waiting for approval/)).toBeInTheDocument();
  expect(screen.getByText('Pending payment option switch')).toBeInTheDocument();
  expect(screen.getByRole('table', { name: 'Exception queue' })).toContainElement(refund);
  await user.click(screen.getByRole('button', { name: 'All categories' }));
  await user.click(await screen.findByRole('option', { name: 'Refunds' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByText('Pending payment option switch')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Clear Category' }));
  expect(screen.getByText('Pending payment option switch')).toBeInTheDocument();
  await user.click(within(refund).getByRole('button', { name: 'Approve refund' }));
  expect(ops.approveRefund).toHaveBeenCalledWith('r1');
  expect(await screen.findByText('Nothing needs attention.')).toBeInTheDocument();
});

it('resolves a Stripe reconciliation difference with a note', async () => {
  const ops = fakeOps({
    exceptionQueue: vi
      .fn()
      .mockResolvedValueOnce({
        counts: { reconciliation_difference: 1 },
        exceptions: [
          {
            id: 'reconciliation_difference:diff-a',
            kind: 'reconciliation_difference',
            category: 'reconciliation',
            sourceId: 'diff-a',
            familyId: null,
            familyName: null,
            currency: 'USD',
            amountMinor: 7000,
            occurredAt: '2026-12-05T13:00:00Z',
            dueDate: null,
            familyStatus: 'Not shown to the family',
            affected: 'pi_unknown',
            detail: 'At Stripe, not in billing',
            nextActions: ['resolve_difference'],
          },
        ],
      })
      .mockResolvedValue({ counts: {}, exceptions: [] }),
    resolveDifference: vi.fn().mockResolvedValue({ runs: [], differences: [] }),
  });
  const user = userEvent.setup();
  render(<ExceptionQueuePanel ops={ops} />);
  await user.type(
    await screen.findByLabelText('How it was resolved'),
    'Recorded by hand',
  );
  await user.click(screen.getByRole('button', { name: 'Resolve' }));
  expect(ops.resolveDifference).toHaveBeenCalledWith('diff-a', 'Recorded by hand');
  expect(await screen.findByText('Nothing needs attention.')).toBeInTheDocument();
});

it('resends a notice with a fresh key and reports a repeat', async () => {
  const ops = fakeOps({
    resendDocument: vi
      .fn()
      .mockResolvedValueOnce({ documentId: 'doc-1', resent: true, reason: 'sent' }),
  });
  const user = userEvent.setup();
  render(
    <DocumentFileActions
      ops={ops}
      documentId="doc-1"
      status="issued"
      kind="lessons_bill"
      fileName="bill.pdf"
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Resend to family' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Notice sent to the family again.',
  );
  expect(ops.resendDocument).toHaveBeenCalledWith(
    'doc-1',
    expect.stringMatching(/^resend:/),
  );
});

it('exports a report as CSV', async () => {
  const createObjectURL = vi.fn().mockReturnValue('blob:report');
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  const ops = fakeOps({
    report: vi.fn().mockResolvedValue({
      report: 'collected',
      from: '2026-12-01',
      to: '2027-01-01',
      columns: ['Family', 'Amount'],
      rows: [['Rivera family', 90]],
    }),
    reportCsv: vi.fn().mockResolvedValue('Family,Amount\r\nRivera family,90\r\n'),
  });
  const user = userEvent.setup();
  render(<ReportsPanel ops={ops} />);
  expect(await screen.findByText('Rivera family')).toBeInTheDocument();
  expect(screen.getByRole('table', { name: 'Report results' })).toBeInTheDocument();
  expect(screen.getByRole('form', { name: 'Filter report' })).toContainElement(
    screen.getByLabelText('From'),
  );
  await user.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(ops.reportCsv).toHaveBeenCalledWith('collected', {});
  expect(createObjectURL).toHaveBeenCalled();
});

it('hides refunds and resends from someone who may only view billing', async () => {
  const VIEW_ONLY = {
    view: true,
    operate: false,
    refund: false,
    close: false,
    settings: false,
  };
  const payment = {
    id: 'pay-1',
    source: 'family_payment',
    paidAt: '2026-12-03T10:00:00Z',
    familyId: 'family-1',
    familyName: 'Rivera family',
    method: 'online_checkout',
    currency: 'USD',
    amountMinor: 9_000,
    unappliedMinor: 0,
    externalReference: null,
    stripePaymentIntentId: null,
    stripeUrl: null,
    splits: [],
  };
  const ops = fakeOps({
    paymentsReceived: vi
      .fn()
      .mockResolvedValue({ from: '2026-12-01', to: '2027-01-01', payments: [payment] }),
    exceptionQueue: vi.fn().mockResolvedValue({
      counts: {},
      exceptions: [
        {
          id: 'refund_requested:r1',
          kind: 'refund_requested',
          category: 'refund',
          sourceId: 'r1',
          familyId: 'family-1',
          familyName: 'Rivera family',
          currency: 'USD',
          amountMinor: 500,
          occurredAt: '2026-12-01T00:00:00Z',
          dueDate: null,
          familyStatus: 'Refund requested, waiting for approval',
          affected: 'Credit refund',
          detail: null,
          nextActions: ['approve_refund', 'reject_refund', 'resend_notice'],
        },
      ],
    }),
  });
  const { unmount } = render(
    <BillingActionsProvider value={VIEW_ONLY}>
      <PaymentsReceivedPanel ops={ops} />
    </BillingActionsProvider>,
  );
  expect(await screen.findByText(/Rivera family/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Refund…' })).toBeNull();
  unmount();

  // Day-to-day billing resends; only refunds approve or reject a refund.
  render(
    <BillingActionsProvider value={{ ...VIEW_ONLY, operate: true }}>
      <ExceptionQueuePanel ops={ops} />
    </BillingActionsProvider>,
  );
  expect(await screen.findByText('Refund awaiting approval')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve refund' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reject refund' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Resend to family' })).toBeInTheDocument();
});
