import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLessonTallyCounts, type TutorCalendarVM } from '@iconicedu/shared-types';

import {
  AvailabilityPanel,
  AwayTimesPanel,
  RatesPanel,
  TeachingScreen,
} from '@iconicedu/web/app/(app)/[orgSlug]/teaching/teaching-screen';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { TutorBookingApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeApi(overrides: Partial<Record<keyof TutorBookingApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof TutorBookingApi] = vi.fn();
      return target[key as keyof TutorBookingApi];
    },
  }) as unknown as TutorBookingApi & Record<string, ReturnType<typeof vi.fn>>;
}

const EMPTY = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };

const calendar: TutorCalendarVM = {
  timezone: 'UTC',
  weekStart: '2026-12-07',
  availability: { ...EMPTY, Mon: [9, 10] },
  busy: [
    {
      kind: 'lesson',
      startAt: '2026-12-07T10:00:00.000Z',
      endAt: '2026-12-07T11:00:00.000Z',
      title: 'Algebra with Maya',
      awayPeriodId: null,
    },
  ],
  busyHours: [{ date: '2026-12-07', day: 'Mon', hour: 10, kinds: ['lesson'] }],
};

beforeEach(() => vi.clearAllMocks());

describe('AvailabilityPanel', () => {
  it('shows existing classes as busy over the editable availability and saves through the API', async () => {
    const api = fakeApi({
      calendar: vi.fn().mockResolvedValue(calendar),
      saveAvailability: vi.fn().mockResolvedValue({
        availability: { ...EMPTY, Mon: [9, 10, 11] },
      }),
    });
    render(<AvailabilityPanel api={api} />);

    const busyHour = await screen.findByRole('button', { name: '10:00 (busy: Class)' });
    expect(busyHour).toHaveAttribute('data-busy', 'lesson');
    expect(screen.getByText('Algebra with Maya')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '11:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save availability' }));
    await waitFor(() =>
      expect(api.saveAvailability).toHaveBeenCalledWith(
        expect.objectContaining({ Mon: [9, 10, 11] }),
      ),
    );
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(api.calendar).toHaveBeenLastCalledWith('2026-12-14');
  });
});

describe('AwayTimesPanel', () => {
  it('previews an away time and refuses to save while a family holds the time', async () => {
    const api = fakeApi({
      listAway: vi.fn().mockResolvedValue({ timezone: 'UTC', periods: [] }),
      previewAway: vi.fn().mockResolvedValue({
        startAt: '2027-01-04T00:00:00.000Z',
        endAt: '2027-01-05T00:00:00.000Z',
        timezone: 'UTC',
        affectedLessons: [],
        activeHolds: [
          { startAt: '2027-01-04T10:00:00.000Z', endAt: '2027-01-04T11:00:00.000Z' },
        ],
        canSave: false,
      }),
    });
    render(<AwayTimesPanel api={api} />);
    await screen.findByText('No upcoming away times.');

    await userEvent.type(screen.getByLabelText('First day'), '2027-01-04');
    await userEvent.type(screen.getByLabelText('Reason (optional, private)'), 'Trip');
    await userEvent.click(screen.getByRole('button', { name: 'Check this time' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('holding a time');
    expect(api.previewAway).toHaveBeenCalledWith({
      allDay: true,
      startDate: '2027-01-04',
      endDate: '2027-01-04',
      reason: 'Trip',
    });
    expect(screen.getByRole('button', { name: 'Add away time' })).toBeDisabled();
    expect(api.createAway).not.toHaveBeenCalled();
  });

  it('keeps booked classes, saves after the preview and lists the new period', async () => {
    const period = {
      id: 'away-1',
      allDay: false,
      timezone: 'UTC',
      startAt: '2027-01-04T09:00:00.000Z',
      endAt: '2027-01-04T12:00:00.000Z',
      startDate: '2027-01-04',
      endDate: '2027-01-04',
      startTime: '09:00',
      endTime: '12:00',
      reason: null,
    };
    const api = fakeApi({
      listAway: vi
        .fn()
        .mockResolvedValueOnce({ timezone: 'UTC', periods: [] })
        .mockResolvedValueOnce({ timezone: 'UTC', periods: [period] }),
      previewAway: vi.fn().mockResolvedValue({
        startAt: period.startAt,
        endAt: period.endAt,
        timezone: 'UTC',
        affectedLessons: [
          {
            title: 'Algebra with Maya',
            startAt: '2027-01-04T10:00:00.000Z',
            endAt: '2027-01-04T11:00:00.000Z',
          },
        ],
        activeHolds: [],
        canSave: true,
      }),
      createAway: vi.fn().mockResolvedValue(period),
    });
    render(<AwayTimesPanel api={api} />);
    await screen.findByText('No upcoming away times.');

    await userEvent.click(screen.getByLabelText('All day'));
    await userEvent.type(screen.getByLabelText('Start date'), '2027-01-04');
    await userEvent.type(screen.getByLabelText('Start time'), '09:00');
    await userEvent.type(screen.getByLabelText('End time'), '12:00');
    await userEvent.click(screen.getByRole('button', { name: 'Check this time' }));

    expect(
      await screen.findByText(/These booked classes stay booked/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add away time' }));
    await waitFor(() =>
      expect(api.createAway).toHaveBeenCalledWith(
        expect.objectContaining({ allDay: false, startTime: '09:00', endTime: '12:00' }),
      ),
    );
    expect(
      await screen.findByText('2027-01-04 09:00 to 2027-01-04 12:00'),
    ).toBeInTheDocument();
  });
});

describe('RatesPanel', () => {
  const rateBounds = {
    effectiveFrom: '2026-01-01',
    minimumMinor: 3000,
    maximumMinor: 6000,
    allowTutorSubmission: true,
    requireStaffApproval: true,
  };
  const pricing = {
    currency: 'USD',
    asOf: '2026-12-07',
    bounds: null,
    subjects: [
      {
        subjectId: 'math',
        subject: 'Math',
        defaultRate: { amountMinor: 4000, effectiveFrom: '2026-01-01' },
        currentRate: null,
        upcomingRate: null,
        pendingRate: { amountMinor: 4500, effectiveFrom: '2027-01-01' },
        rateBounds,
      },
    ],
  };

  it('shows the pending rate and keeps a new rate within the academy bounds', async () => {
    const api = fakeApi({
      rates: vi.fn().mockResolvedValue(pricing),
      submitRate: vi.fn().mockResolvedValue({ id: 'rate-2' }),
    });
    render(<RatesPanel api={api} />);

    expect(await screen.findByText('Awaiting approval')).toBeInTheDocument();
    expect(screen.getByText(/waiting for staff approval/)).toBeInTheDocument();
    expect(screen.getByText(/\$30\.00 to \$60\.00/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Change rate' }));
    await userEvent.type(screen.getByLabelText('New rate (USD)'), '75');
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(
      await screen.findByText(/Choose a rate from \$30\.00 to \$60\.00/),
    ).toBeInTheDocument();
    expect(api.submitRate).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText('New rate (USD)'));
    await userEvent.type(screen.getByLabelText('New rate (USD)'), '50');
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() =>
      expect(api.submitRate).toHaveBeenCalledWith(
        expect.objectContaining({ subjectId: 'math', currency: 'USD', amount: 5000 }),
      ),
    );
    expect(await screen.findByText(/Sent for approval/)).toBeInTheDocument();
  });

  it('shows where the pay asked for at sign-up stands', async () => {
    const api = fakeApi({
      rates: vi.fn().mockResolvedValue({
        ...pricing,
        payRequest: {
          id: 'request-1',
          tutorProfileId: 'tutor-1',
          tutorDisplayName: 'Nimal',
          currency: 'USD',
          hourlyRateMinor: 4500,
          note: null,
          status: 'declined',
          createdAt: '2026-12-01T00:00:00.000Z',
          decidedAt: '2026-12-02T00:00:00.000Z',
          decisionReason: 'Above the range for Math',
          approvedCurrency: null,
          approvedHourlyRateMinor: null,
          approvedEffectiveMonth: null,
          billingCurrency: 'USD',
        },
      }),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByLabelText('Your pay request')).toHaveTextContent(
      'Your request to be paid $45.00 an hour was declined: Above the range for Math.',
    );
  });

  it('hides rate changes when the academy sets rates', async () => {
    const api = fakeApi({
      rates: vi.fn().mockResolvedValue({
        ...pricing,
        subjects: [
          {
            ...pricing.subjects[0],
            rateBounds: { ...rateBounds, allowTutorSubmission: false },
          },
        ],
      }),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByText(/Set by the academy/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change rate' })).not.toBeInTheDocument();
  });

  it('applies each subject’s own rules, and shows why a rate was declined', async () => {
    const api = fakeApi({
      rates: vi.fn().mockResolvedValue({
        ...pricing,
        subjects: [
          {
            ...pricing.subjects[0],
            pendingRate: null,
            rateBounds: { ...rateBounds, allowTutorSubmission: false },
          },
          {
            ...pricing.subjects[0],
            subjectId: 'art',
            subject: 'Art',
            pendingRate: null,
            declinedRate: {
              amountMinor: 8000,
              effectiveFrom: '2027-01-01',
              reason: 'Above our range',
            },
            rateBounds: {
              ...rateBounds,
              maximumMinor: 9000,
              requireStaffApproval: false,
            },
          },
        ],
      }),
      submitRate: vi.fn().mockResolvedValue({ id: 'rate-3' }),
    });
    render(<RatesPanel api={api} />);

    expect(await screen.findByText(/Set by the academy/)).toBeInTheDocument();
    expect(screen.getByText(/was declined: Above our range/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change rate' }));
    await userEvent.type(screen.getByLabelText('New rate (USD)'), '75');
    await userEvent.click(screen.getByRole('button', { name: 'Save rate' }));
    await waitFor(() =>
      expect(api.submitRate).toHaveBeenCalledWith(
        expect.objectContaining({ subjectId: 'art', amount: 7500 }),
      ),
    );
  });

  it('opens on Rates from a rate notice', async () => {
    const api = fakeApi({ rates: vi.fn().mockResolvedValue(pricing) });
    render(<TeachingScreen orgId="org-1" api={api} initialTab="rates" />);
    expect(await screen.findByText('Your rates')).toBeInTheDocument();
  });

  it('counts only the classrooms the tutor teaches under Lessons', async () => {
    const counts = emptyLessonTallyCounts();
    counts.planned.regular = 3;
    const row = {
      classroomId: 'c',
      familyId: 'f',
      subject: null,
      learnerName: null,
      tutorName: null,
      timezone: 'UTC',
      counts,
      lessons: [],
    };
    const loadTally = vi.fn(async ({ from, to }: { from: string; to: string }) => ({
      from,
      to,
      total: counts,
      classrooms: [
        { ...row, enrollmentId: 'e1', role: 'tutor' as const, title: 'Algebra with Sam' },
        { ...row, enrollmentId: 'e2', role: 'family' as const, title: 'My own child' },
      ],
    }));
    render(
      <TeachingScreen
        orgId="org-1"
        api={fakeApi()}
        loadTally={loadTally}
        initialTab="lessons"
      />,
    );
    expect(
      await screen.findByRole('region', { name: 'Algebra with Sam' }),
    ).toHaveTextContent('3Weekly lessons');
    expect(
      screen.queryByRole('region', { name: 'My own child' }),
    ).not.toBeInTheDocument();
  });

  it('reports an API refusal', async () => {
    const api = fakeApi({
      rates: vi
        .fn()
        .mockRejectedValue(new ApiHttpError(403, 'Active tutor account required')),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByText('Active tutor account required')).toBeInTheDocument();
  });

  describe('classroom rates', () => {
    const withClassrooms = {
      ...pricing,
      subjects: [
        {
          ...pricing.subjects[0],
          currentRate: { amountMinor: 4200, effectiveFrom: '2026-06-01' },
          pendingRate: null,
        },
      ],
      classrooms: [
        {
          classroomId: 'class-a',
          classroom: 'Maya — Algebra',
          learnerDisplayName: 'Maya',
          subjectId: 'math',
          subject: 'Math',
          inBilling: true,
          academyRate: null,
          currentRate: null,
          upcomingRate: null,
          pendingRate: null,
          rateBounds,
        },
      ],
    };

    it('shows each classroom with the subject rate it falls back to and submits an override', async () => {
      const api = fakeApi({
        rates: vi.fn().mockResolvedValue(withClassrooms),
        submitClassroomRate: vi.fn().mockResolvedValue({ id: 'c-1', approved: false }),
      });
      render(<RatesPanel api={api} />);

      const group = await screen.findByRole('group', { name: 'Classroom rates' });
      expect(within(group).getByText('Maya — Algebra')).toBeInTheDocument();
      expect(within(group).getByText('Maya · Math')).toBeInTheDocument();
      expect(within(group).getByText('$42.00')).toBeInTheDocument();
      expect(within(group).getByText('Your subject rate')).toBeInTheDocument();

      await userEvent.click(within(group).getByRole('button', { name: 'Change rate' }));
      await userEvent.type(within(group).getByLabelText('New rate (USD)'), '55');
      await userEvent.click(
        within(group).getByRole('button', { name: 'Send for approval' }),
      );
      await waitFor(() =>
        expect(api.submitClassroomRate).toHaveBeenCalledWith(
          'class-a',
          expect.objectContaining({ currency: 'USD', amount: 5500 }),
        ),
      );
      expect(api.submitRate).not.toHaveBeenCalled();
      expect(await screen.findByText(/Sent for approval/)).toBeInTheDocument();
    });

    const openWithPreview = async (preview: () => Promise<unknown>) => {
      const api = fakeApi({
        rates: vi.fn().mockResolvedValue(withClassrooms),
        previewClassroomRate: vi.fn().mockImplementation(preview),
      });
      render(<RatesPanel api={api} />);
      const group = await screen.findByRole('group', { name: 'Classroom rates' });
      await userEvent.click(within(group).getByRole('button', { name: 'Change rate' }));
      const date = within(group).getByLabelText('Takes effect on');
      fireEvent.change(date, { target: { value: '2099-01-01' } });
      await userEvent.type(within(group).getByLabelText('New rate (USD)'), '55');
      return { api, group };
    };
    const change = {
      effectiveFrom: '2099-01-31',
      noticeDays: 30,
      tutorPayBeforeMinor: 4200,
      tutorPayAfterMinor: 5500,
      firstLessonAt: '2099-02-03T17:00:00.000Z',
      billingTimezone: 'UTC',
      blockedBy: null,
    };
    const preview = {
      currency: 'USD',
      requestedFrom: '2099-01-01',
      requiresApproval: true,
      change,
    };

    it('previews the tutor’s pay and the real start date before they send it (#369)', async () => {
      const { api, group } = await openWithPreview(() => Promise.resolve(preview));
      expect(
        await within(group).findByText(
          /You earn \$42\.00 → \$55\.00 per lesson\..*30 days' notice\. If staff approve it today, it starts 2099-01-31.*First lesson at this rate: Feb 3, 2099/,
        ),
      ).toBeInTheDocument();
      expect(api.previewClassroomRate).toHaveBeenCalledWith('class-a', {
        currency: 'USD',
        amount: 5500,
        effectiveFrom: '2099-01-01',
      });
      // 5 alone is below the allowed range, so it is never asked about.
      expect(api.previewClassroomRate).not.toHaveBeenCalledWith(
        'class-a',
        expect.objectContaining({ amount: 500 }),
      );
    });

    it('says when another rate stands in the way, and when no family is affected', async () => {
      const first = await openWithPreview(() =>
        Promise.resolve({ ...preview, change: { ...change, blockedBy: '2099-01-20' } }),
      );
      expect(
        await within(first.group).findByText(/another rate for this classroom starts on/),
      ).toHaveTextContent('2099-01-20');
      cleanup();
      const second = await openWithPreview(() =>
        Promise.resolve({ ...preview, change: null }),
      );
      expect(
        await within(second.group).findByText(/doesn't change what a family pays now/),
      ).toBeInTheDocument();
    });

    it('keeps the form usable when the preview fails', async () => {
      const { group } = await openWithPreview(() => Promise.reject(new Error('offline')));
      expect(
        await within(group).findByText(
          'Could not preview this rate. You can still send it.',
        ),
      ).toBeInTheDocument();
      expect(
        within(group).getByRole('button', { name: 'Send for approval' }),
      ).toBeEnabled();
    });
  });
});
