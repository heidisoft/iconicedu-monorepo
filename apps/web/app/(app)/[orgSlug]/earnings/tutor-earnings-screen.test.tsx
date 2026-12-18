import React from 'react';
import { render, screen, within } from '@testing-library/react';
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
    showsFamilyPrice: false,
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
    expect(screen.getByText('Payable', { selector: 'h3' })).toBeTruthy();
    const waiting = screen.getByText('Waiting for family payment', {
      selector: 'h3',
    }).parentElement!;
    expect(within(waiting).getByText('Theo')).toBeTruthy();
    expect(within(waiting).getByText(/family payment pending/)).toBeTruthy();
    expect(screen.getByText(/15 minutes for Maya/)).toBeTruthy();
    expect(screen.getByText(/due by 2027-01-01/)).toBeTruthy();
    expect(screen.queryByText('Family price')).toBeNull();
  });

  it('shows the family price only when the organization allows it, for the month a notice links to', async () => {
    searchParams.value = new URLSearchParams('month=2026-11');
    const mine = vi.fn().mockResolvedValue(
      earnings({
        showsFamilyPrice: true,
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
    expect(await screen.findByText('Family price')).toBeTruthy();
    expect(mine).toHaveBeenCalledWith('2026-11');
    expect(screen.getByText('$45.00')).toBeTruthy();
  });

  it('shows an LKR-paid tutor their pay in LKR and the family price in USD (ADR-026)', async () => {
    searchParams.value = new URLSearchParams();
    const mine = vi.fn().mockResolvedValue(
      earnings({
        showsFamilyPrice: true,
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
    expect(await screen.findByText('Family price')).toBeTruthy();
    expect(screen.getByText('$15.00')).toBeTruthy();
    expect(screen.getAllByText(/LKR\s?2,000\.00/).length).toBeGreaterThan(0);
  });

  it('reports a load failure', async () => {
    const mine = vi.fn().mockRejectedValue(new Error('nope'));
    render(<TutorEarningsScreen orgId="org-1" api={{ mine }} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load/);
  });
});
