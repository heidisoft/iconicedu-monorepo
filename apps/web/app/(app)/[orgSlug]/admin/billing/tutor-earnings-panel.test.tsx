import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  TutorCoverUpsPanel,
  TutorEarningsPanel,
  TutorMarginPanel,
  TutorPayoutsPanel,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/tutor-earnings-panel';
import type { StaffTutorEarningsApi } from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { BillingActionsProvider } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/billing-actions';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ orgSlug: 'academy' }) }));

const totals = {
  earnedMinor: 8000,
  pendingMinor: 0,
  scheduledMinor: 0,
  payableMinor: 4000,
  waitingMinor: 4000,
  adjustmentsMinor: 0,
  notPaidCount: 0,
};

function api(): StaffTutorEarningsApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    report: vi.fn().mockResolvedValue({
      month: '2026-12',
      rows: [
        {
          tutorProfileId: 'tutor-1',
          tutorName: 'Sam',
          currency: 'USD',
          totals,
          paidOutMinor: 0,
          lessonCount: 2,
        },
      ],
    }),
    margins: vi.fn().mockResolvedValue({
      month: '2026-12',
      groupBy: 'tutor',
      rows: [
        {
          groupId: 'tutor-1',
          groupName: 'Sam',
          currency: 'USD',
          lessonCount: 2,
          familyPriceMinor: 8000,
          tutorPayMinor: 8000,
          marginMinor: 1000,
          discountMinor: 2000,
          netMarginMinor: -1000,
          lossLessonCount: 1,
        },
      ],
      lossLessons: [],
    }),
    payouts: vi.fn().mockResolvedValue({ payouts: [] }),
    coverUps: vi.fn().mockResolvedValue({
      coverUps: [
        {
          id: 'cover-1',
          enrollmentId: 'e',
          startAt: '2026-12-02T17:00:00.000Z',
          learnerName: 'Maya',
          originalTutorProfileId: 'tutor-1',
          originalTutorName: 'Sam',
          coveringTutorProfileId: 'tutor-1',
          coveringTutorName: 'Sam',
          currency: 'USD',
          missingMinutes: 15,
          owedPayMinor: 1000,
          familyShareMinor: 1125,
          coveringPayMinor: null,
          deadline: '2027-01-01',
          status: 'owed',
          scheduledFor: null,
          overdue: false,
        },
      ],
    }),
    exportPayroll: vi.fn().mockResolvedValue({ filename: 'p.csv', csv: 'a\n' }),
    recordPayout: vi.fn().mockResolvedValue({ id: 'p1' }),
    voidPayout: vi
      .fn()
      .mockResolvedValue({ id: 'p1', voided: true, replacementId: 'p2' }),
    resolveCoverUp: vi.fn().mockResolvedValue({ id: 'cover-1' }),
    payTiming: vi.fn(),
    publishPayTiming: vi.fn(),
  } as never;
}

describe('Tutor earnings sections (ADR-040 §7)', () => {
  it('lists this month’s tutor totals, and loads only what the section shows', async () => {
    const earningsApi = api();
    render(<TutorEarningsPanel earningsApi={earningsApi} />);
    expect(await screen.findByRole('heading', { name: 'Tutor earnings' })).toBeTruthy();
    expect(await screen.findByText('Sam', { selector: 'td' })).toBeTruthy();
    expect(earningsApi.margins).not.toHaveBeenCalled();
    expect(earningsApi.payouts).not.toHaveBeenCalled();
    expect(earningsApi.coverUps).not.toHaveBeenCalled();
  });

  it('shows the margin by tutor, flags losses, regroups, and points to Stripe’s fees', async () => {
    const earningsApi = api();
    render(<TutorMarginPanel earningsApi={earningsApi} />);
    expect(await screen.findByText('1 at a loss')).toBeTruthy();
    expect(screen.getByText(/before Stripe's fees/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Payouts to bank' })).toHaveAttribute(
      'href',
      '/academy/admin/billing/payouts',
    );
    await userEvent.click(screen.getByRole('button', { name: 'By subject' }));
    await waitFor(() =>
      expect(earningsApi.margins).toHaveBeenLastCalledWith(expect.any(String), 'subject'),
    );
    expect(earningsApi.report).not.toHaveBeenCalled();
  });

  it('confirms a cover-up', async () => {
    const earningsApi = api();
    render(<TutorCoverUpsPanel earningsApi={earningsApi} />);
    expect(await screen.findByText(/Sam owes 15 minutes to Maya/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delivered' }));
    await waitFor(() =>
      expect(earningsApi.resolveCoverUp).toHaveBeenCalledWith('cover-1', {
        action: 'confirm',
        reason: 'Cover-up delivered',
      }),
    );
    expect(await screen.findByText('Cover-up confirmed.')).toBeTruthy();
  });

  it('shows a tutor paid in LKR with the USD equivalent under each total (ADR-026)', async () => {
    const earningsApi = api();
    earningsApi.report!.mockResolvedValue({
      month: '2026-12',
      rows: [
        {
          tutorProfileId: 'tutor-2',
          tutorName: 'Nimal',
          currency: 'LKR',
          totals: {
            ...totals,
            earnedMinor: 200_000,
            payableMinor: 200_000,
            waitingMinor: 0,
          },
          billingCurrency: 'USD',
          billingTotals: {
            ...totals,
            earnedMinor: 625,
            payableMinor: 625,
            waitingMinor: 0,
          },
          paidOutMinor: 0,
          lessonCount: 1,
        },
      ],
    });
    render(<TutorEarningsPanel earningsApi={earningsApi} />);
    expect(await screen.findByText('Paid in LKR')).toBeTruthy();
    expect(screen.getAllByText(/LKR\s?2,000\.00/)).toHaveLength(2);
    expect(screen.getAllByText('$6.25')).toHaveLength(2);
  });

  it('records a payout for the chosen tutor in minor units', async () => {
    const earningsApi = api();
    render(<TutorPayoutsPanel earningsApi={earningsApi} />);
    expect(await screen.findByRole('option', { name: 'Sam (USD)' })).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Amount'), '40.50');
    await userEvent.type(screen.getByLabelText('Reference'), 'TRX-9');
    await userEvent.click(screen.getByRole('button', { name: 'Record payout' }));
    await waitFor(() =>
      expect(earningsApi.recordPayout).toHaveBeenCalledWith(
        expect.objectContaining({
          tutorProfileId: 'tutor-1',
          currency: 'USD',
          amountMinor: 4050,
          method: 'bank_transfer',
          reference: 'TRX-9',
        }),
      ),
    );
  });

  it('voids a wrong payout and records the corrected amount (TASK-031)', async () => {
    const earningsApi = api();
    const payout = {
      id: 'p1',
      tutorProfileId: 'tutor-1',
      tutorName: 'Sam',
      currency: 'USD',
      amountMinor: 400000,
      paidOn: '2026-12-31',
      method: 'bank_transfer' as const,
      reference: 'TRX-9',
      periodMonth: '2026-12',
      note: null,
      createdAt: '2026-12-31T10:00:00.000Z',
      voided: null,
      replacesPayoutId: null,
      replacedByPayoutId: null,
    };
    vi.mocked(earningsApi.payouts)
      .mockResolvedValueOnce({ payouts: [payout] })
      .mockResolvedValue({
        payouts: [
          {
            ...payout,
            voided: { at: '2027-01-02T00:00:00.000Z', reason: 'Extra zeros' },
          },
          { ...payout, id: 'p2', amountMinor: 4000, replacesPayoutId: 'p1' },
        ],
      });
    render(<TutorPayoutsPanel earningsApi={earningsApi} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Void or correct' }));
    await userEvent.type(screen.getByLabelText('Reason'), 'Extra zeros');
    await userEvent.type(screen.getByLabelText('Corrected amount'), '40');
    await userEvent.click(screen.getByRole('button', { name: 'Void payout' }));
    await waitFor(() =>
      expect(earningsApi.voidPayout).toHaveBeenCalledWith('p1', {
        reason: 'Extra zeros',
        replacement: {
          currency: 'USD',
          amountMinor: 4000,
          paidOn: '2026-12-31',
          method: 'bank_transfer',
          reference: 'TRX-9',
          periodMonth: '2026-12',
        },
      }),
    );
    expect(await screen.findByText('Payout corrected.')).toBeTruthy();
    expect(screen.getByText('Voided: Extra zeros')).toBeTruthy();
    expect(screen.getByText('Correction')).toBeTruthy();
  });
});

it('shows cover-ups and payouts read-only to someone without month-end billing', async () => {
  const VIEW_ONLY = {
    view: true,
    operate: false,
    refund: false,
    close: false,
    settings: false,
  };
  render(
    <BillingActionsProvider value={VIEW_ONLY}>
      <TutorCoverUpsPanel earningsApi={api()} />
      <TutorPayoutsPanel earningsApi={api()} />
    </BillingActionsProvider>,
  );
  expect(await screen.findByText(/Sam owes 15 minutes/)).toBeTruthy();
  expect(await screen.findByText('No payouts this month.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirm delivered' })).toBeNull();
  expect(screen.queryByRole('form', { name: 'Record a payout' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Void or correct' })).toBeNull();
});
