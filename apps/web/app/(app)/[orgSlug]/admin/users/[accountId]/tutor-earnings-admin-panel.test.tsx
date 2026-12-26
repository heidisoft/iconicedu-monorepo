import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StaffTutorEarningsVM, TutorEarningLessonVM } from '@iconicedu/shared-types';

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { TutorEarningsAdminPanel } from './tutor-earnings-admin-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const lesson: TutorEarningLessonVM = {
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
  familyPriceMinor: 6000,
  locked: false,
};

function earnings(showsFamilyPrice: boolean): StaffTutorEarningsVM {
  return {
    tutorProfileId: 'tutor-1',
    showsFamilyPrice,
    periods: [
      {
        month: '2026-12',
        currency: 'USD',
        totals: {
          earnedMinor: 4000,
          pendingMinor: 0,
          scheduledMinor: 0,
          payableMinor: 4000,
          waitingMinor: 0,
          adjustmentsMinor: 0,
          notPaidCount: 0,
        },
        payable: [showsFamilyPrice ? lesson : { ...lesson, familyPriceMinor: null }],
        waitingForFamilyPayment: [],
        other: [],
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
  };
}

describe('TutorEarningsAdminPanel', () => {
  it('shows the tutor’s pay and the family price to someone with the role', async () => {
    const tutor = vi.fn().mockResolvedValue(earnings(true));
    render(
      <TutorEarningsAdminPanel orgId="org-1" tutorProfileId="tutor-1" api={{ tutor }} />,
    );
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeTruthy();
    expect(tutor).toHaveBeenCalledWith('tutor-1');
    expect(screen.getByRole('heading', { name: 'Cover-ups they owe' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Family price' })).toBeTruthy();
  });

  it('leaves the family price out for a team member', async () => {
    const tutor = vi.fn().mockResolvedValue(earnings(false));
    render(
      <TutorEarningsAdminPanel orgId="org-1" tutorProfileId="tutor-1" api={{ tutor }} />,
    );
    expect(await screen.findByRole('heading', { name: 'December 2026' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Family price' })).toBeNull();
  });

  it('says why when the tutor isn’t one the reader’s team looks after', async () => {
    const tutor = vi.fn().mockRejectedValue(new ApiHttpError(403, 'Forbidden'));
    render(
      <TutorEarningsAdminPanel orgId="org-1" tutorProfileId="tutor-1" api={{ tutor }} />,
    );
    expect(await screen.findByText(/tutors your team looks after/)).toBeTruthy();
  });
});
