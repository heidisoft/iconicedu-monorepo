import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TutorEarningLessonVM, TutorEarningsVM } from '@iconicedu/shared-types';

import { TutorEarningsScreen } from '@iconicedu/web/app/(app)/[orgSlug]/earnings/tutor-earnings-screen';
import type { TutorEarningsApi } from '@iconicedu/web/lib/billing/tutor-earnings.api';

const { searchParams } = vi.hoisted(() => ({
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParams.value,
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function lesson(overrides: Partial<TutorEarningLessonVM> = {}): TutorEarningLessonVM {
  return {
    key: 'l1',
    kind: 'lesson',
    startAt: '2026-12-02T17:00:00.000Z',
    date: '2026-12-02',
    learnerName: 'Maya',
    subjectName: 'Algebra',
    classroomTitle: 'Maya · Algebra',
    minutes: 60,
    status: 'earned',
    statusReason: null,
    payMinor: 4000,
    payTiming: 'on_delivery',
    familyPayment: null,
    payable: true,
    familyPriceMinor: null,
    locked: false,
    ...overrides,
  };
}

function earnings(overrides: Partial<TutorEarningsVM> = {}): TutorEarningsVM {
  return {
    tutorProfileId: 'tutor-1',
    periods: [
      {
        month: '2026-12',
        currency: 'USD',
        totals: {
          earnedMinor: 8000,
          pendingMinor: 1000,
          scheduledMinor: 4000,
          payableMinor: 4000,
          waitingMinor: 4000,
          adjustmentsMinor: 0,
          notPaidCount: 0,
        },
        payable: [lesson()],
        waitingForFamilyPayment: [
          lesson({
            key: 'l2',
            learnerName: 'Theo',
            payTiming: 'on_collection',
            familyPayment: 'pending',
            payable: false,
          }),
        ],
        other: [
          lesson({
            key: 'l3',
            kind: 'cover_up_owed',
            status: 'pending',
            minutes: 15,
            payMinor: 1000,
            statusReason: 'Cover-up owed by 2027-01-01',
          }),
        ],
        adjustments: [],
      },
    ],
    coverUpsOwed: [
      {
        id: 'c1',
        startAt: '2026-12-02T17:00:00.000Z',
        learnerName: 'Maya',
        missingMinutes: 15,
        deadline: '2027-01-01',
        status: 'owed',
        scheduledFor: null,
        overdue: false,
      },
    ],
    payouts: [],
    ...overrides,
  };
}

describe('TutorEarningsScreen', () => {
  beforeEach(() => {
    searchParams.value = new URLSearchParams();
  });

  it('shows totals, payable and waiting groups, and cover-ups owed without the family price', async () => {
    const mine = vi.fn().mockResolvedValue(earnings());
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);

    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeTruthy();
    expect(mine).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole('group', { name: 'Payable' })).toBeTruthy();
    const waiting = screen.getByRole('group', { name: 'Waiting for family payment' });
    expect(within(waiting).getByText('Theo')).toBeTruthy();
    expect(within(waiting).getByText(/family payment pending/)).toBeTruthy();
    expect(screen.getByText(/15 minutes for Maya/)).toBeTruthy();
    expect(screen.getByText(/Due by .*2027/)).toBeTruthy();
    expect(screen.queryByText('Family price')).toBeNull();
  });

  it('opens the month a notice links to, and never shows the tutor the family price (ADR-026)', async () => {
    searchParams.value = new URLSearchParams('month=2026-11');
    const mine = vi.fn().mockResolvedValue(
      earnings({
        periods: [
          {
            ...earnings().periods[0]!,
            month: '2026-11',
            payable: [lesson({ familyPriceMinor: 4500 })],
            waitingForFamilyPayment: [],
            other: [],
          },
        ],
      }),
    );
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    expect(await screen.findAllByText('Maya')).not.toHaveLength(0);
    expect(mine).toHaveBeenCalledWith('2026-11');
    expect(screen.queryByText('Family price')).toBeNull();
    expect(screen.queryByText('$45.00')).toBeNull();
  });

  it('shows an LKR-paid tutor their pay in LKR (ADR-026)', async () => {
    searchParams.value = new URLSearchParams();
    const mine = vi.fn().mockResolvedValue(
      earnings({
        periods: [
          {
            ...earnings().periods[0]!,
            currency: 'LKR',
            payable: [
              lesson({
                payMinor: 200_000,
                familyPriceMinor: 1500,
                familyPriceCurrency: 'USD',
              }),
            ],
            waitingForFamilyPayment: [],
            other: [],
          },
        ],
      }),
    );
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    expect((await screen.findAllByText(/LKR\s?2,000\.00/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('$15.00')).toBeNull();
  });

  it('says how each unpaid lesson stands, and folds a long list', async () => {
    const other = Array.from({ length: 7 }, (_, index) =>
      lesson({ key: `o${index}`, learnerName: `Learner ${index}`, status: 'scheduled' }),
    );
    other[0] = {
      ...other[0]!,
      kind: 'late_cancel',
      status: 'not_paid',
      statusReason: 'Learner absent',
    };
    const mine = vi.fn().mockResolvedValue(
      earnings({
        coverUpsOwed: [],
        periods: [
          {
            ...earnings().periods[0]!,
            payable: [],
            waitingForFamilyPayment: [],
            other,
            adjustments: [
              {
                key: 'a1',
                startAt: '2026-11-03T17:00:00.000Z',
                learnerName: 'Ana',
                forMonth: '2026-11',
                deltaMinor: -1500,
                reason: 'Lesson was shorter',
              },
            ],
          },
        ],
      }),
    );
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    expect(await screen.findByText('Not paid')).toBeTruthy();
    expect(screen.getByText('Late cancellation')).toBeTruthy();
    expect(screen.getByText('Learner absent')).toBeTruthy();
    expect(screen.getByText('For November 2026 · Lesson was shorter')).toBeTruthy();
    expect(screen.getByText('-$15.00')).toBeTruthy();
    expect(screen.queryByText('Learner 6')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getByText('Learner 6')).toBeTruthy();
  });

  it('marks a payout staff cancelled, so it doesn’t read as paid', async () => {
    const payout = {
      id: 'p1',
      tutorProfileId: 'tutor-1',
      tutorName: null,
      currency: 'USD',
      amountMinor: 5000,
      paidOn: '2026-12-01',
      method: 'bank_transfer' as const,
      reference: null,
      periodMonth: '2026-11',
      note: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      voided: null,
      replacesPayoutId: null,
      replacedByPayoutId: null,
    };
    const mine = vi.fn().mockResolvedValue(
      earnings({
        periods: [],
        coverUpsOwed: [],
        payouts: [
          payout,
          {
            ...payout,
            id: 'p2',
            amountMinor: 7000,
            voided: { at: '2026-12-02T00:00:00.000Z', reason: 'Wrong tutor' },
          },
        ],
      }),
    );
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    const [paid, cancelled] = await screen.findAllByRole('listitem');
    expect(within(paid!).queryByText('Cancelled')).toBeNull();
    expect(within(cancelled!).getByText(/\$70\.00/)).toBeTruthy();
    expect(within(cancelled!).getByText('Cancelled')).toBeTruthy();
    // Why is between staff.
    expect(screen.queryByText(/Wrong tutor/)).toBeNull();
  });

  it('reports a load failure', async () => {
    const mine = vi.fn().mockRejectedValue(new Error('nope'));
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load/);
  });
});
