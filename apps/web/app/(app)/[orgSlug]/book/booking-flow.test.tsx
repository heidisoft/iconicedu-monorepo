import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOPAY_CONSENT_TEXT } from '@iconicedu/shared-types';
import type { BookingHoldVM, WeeklySlotVM } from '@iconicedu/shared-types';

import { BookingFlow } from '@iconicedu/web/app/(app)/[orgSlug]/book/booking-flow';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { bookingApi } from '@iconicedu/web/lib/booking/booking.api';
import {
  addWeeks,
  searchStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';

const { replaceMock, pushMock, searchParams } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  pushMock: vi.fn(),
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: pushMock }),
  useSearchParams: () => searchParams.value,
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

type Api = ReturnType<typeof bookingApi>;

const slot: WeeklySlotVM = {
  tutor: { profileId: 'tutor-1', displayName: 'Sam' },
  weekday: 'TU',
  tutorLocalTime: '17:00',
  tutorTimezone: 'UTC',
  displayWeekday: 'TU',
  displayLocalTime: '17:00',
  recurrenceWeekday: 'TU',
  recurrenceLocalTime: '17:00',
  recurrenceTimezone: 'UTC',
  displayTimeVaries: false,
  durationMinutes: 60,
  currency: 'USD',
  paymentOption: 'lesson_credit',
  firstLessonPriceMinor: 4500,
  lessons: [
    {
      startAt: '2027-01-05T17:00:00.000Z',
      endAt: '2027-01-05T18:00:00.000Z',
      billingDate: '2027-01-05',
      priceMinor: 4500,
    },
    {
      startAt: '2027-01-12T17:00:00.000Z',
      endAt: '2027-01-12T18:00:00.000Z',
      billingDate: '2027-01-12',
      priceMinor: 4500,
    },
  ],
  skippedForClosure: [],
  quoteVersion: 'q'.repeat(64),
};

function creditHold(overrides: Partial<BookingHoldVM> = {}): BookingHoldVM {
  return {
    holdId: 'hold-1',
    status: 'held',
    expiresAt: '2027-01-01T10:20:00.000Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    quoteVersion: 'h'.repeat(64),
    lessons: slot.lessons,
    firstPurchaseOptions: [
      {
        option: 'first_lesson',
        lessonCount: 1,
        lessonsMinor: 4500,
        availableCreditAppliedMinor: 0,
        chargeTodayMinor: 4500,
        isDefault: true,
        nextLessonOutsidePurchase: slot.lessons[1],
      },
      {
        option: 'rest_of_month',
        lessonCount: 2,
        lessonsMinor: 9000,
        availableCreditAppliedMinor: 1000,
        chargeTodayMinor: 8000,
        isDefault: false,
        nextLessonOutsidePurchase: null,
      },
    ],
    selectedFirstPurchase: 'first_lesson',
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
    ...overrides,
  };
}

const payAfterHold = creditHold({
  paymentOption: 'pay_after',
  firstPurchaseOptions: [],
  selectedFirstPurchase: null,
  payAfterTerms: {
    version: 'terms-v1',
    documentVersion: 'doc-1',
    cancellationCutoffHours: 24,
    lateCancellationBillable: true,
    noShowBillable: true,
    completionCutoffDays: 3,
    dueWindowDays: 10,
    gracePeriodDays: 7,
    estimate: {
      firstBillEstimateMinor: 9000,
      firstBillMonth: 'January 2027',
      firstBillIssueDate: '2027-02-04',
      firstBillDueDate: '2027-02-14',
    },
  },
});

function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    options: vi.fn().mockResolvedValue({
      learners: [{ learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false }],
      currency: 'USD',
      subjects: [
        {
          subjectId: 'algebra',
          name: 'Algebra',
          paymentOption: 'lesson_credit',
        },
      ],
    }),
    searchSlots: vi.fn().mockResolvedValue({
      status: 'ready',
      weekStart: '2027-01-04',
      displayTimezone: 'UTC',
      slots: [slot],
      nextTutorCursor: null,
    }),
    setLearnerGrade: vi.fn(),
    listTutors: vi.fn().mockResolvedValue({
      status: 'ready',
      tutors: [{ tutorProfileId: 'tutor-1', displayName: 'Sam' }],
    }),
    lookupTutorCode: vi.fn(),
    createHold: vi.fn().mockResolvedValue(creditHold()),
    // A confirmed hold whose classroom is still being set up polls getHold; a
    // pending promise keeps that poll quiet after the test ends.
    getHold: vi.fn().mockReturnValue(new Promise(() => {})),
    releaseHold: vi.fn().mockResolvedValue({}),
    acceptPayAfter: vi.fn(),
    confirmWithCredit: vi.fn(),
    addCard: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/card' }),
    turnOnAutopay: vi.fn().mockResolvedValue({}),
    startCheckout: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/hold' }),
    ...overrides,
  } as Api;
}

async function selectSubject(name: string) {
  await userEvent.click(await screen.findByRole('button', { name }));
}

async function chooseTime(api: Api, navigate = vi.fn()) {
  render(
    <BookingFlow
      orgId="org-1"
      orgSlug="iconic"
      api={api}
      navigate={navigate}
      timezone="UTC"
      pollMs={5}
    />,
  );
  await selectSubject('Algebra');
  await userEvent.click(
    await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
  );
  return navigate;
}

describe('BookingFlow', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    searchParams.value = new URLSearchParams();
    window.history.replaceState(null, '', '/');
  });

  it('starts with the tutor from their link, and records it on the hold (ADR-032)', async () => {
    searchParams.value = new URLSearchParams({ tutor: 'abcdefghjkmn' });
    const api = fakeApi({
      lookupTutorCode: vi
        .fn()
        .mockResolvedValue({ tutorProfileId: 'tutor-1', displayName: 'Sam' }),
    });
    await chooseTime(api);
    expect(api.lookupTutorCode).toHaveBeenCalledWith({
      learnerProfileId: 'maya',
      code: 'ABCDEFGHJKMN',
    });
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ tutorCode: 'ABCDEFGHJKMN' }),
    );
    await waitFor(() =>
      expect(api.createHold).toHaveBeenCalledWith(
        expect.objectContaining({ tutorCode: 'ABCDEFGHJKMN' }),
      ),
    );
  });

  it('searches every tutor when the link no longer works', async () => {
    searchParams.value = new URLSearchParams({ tutor: 'ABCDEFGHJKMN' });
    const api = fakeApi({
      lookupTutorCode: vi
        .fn()
        .mockRejectedValue(new Error('That tutor code is not valid.')),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    await waitFor(() =>
      expect(api.searchSlots).toHaveBeenCalledWith(
        expect.objectContaining({ tutorCode: '' }),
      ),
    );
    expect(screen.getByLabelText('Tutor invitation code')).toHaveValue('ABCDEFGHJKMN');
  });

  it('explains a free first week on a pay-after booking', async () => {
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue({
        ...payAfterHold,
        introductoryOffer: {
          type: 'first_week_free',
          lessonStartAt: slot.lessons[0]!.startAt,
          discountMinor: 9000,
          freeLessonCount: 2,
        },
      }),
    });

    await chooseTime(api);

    expect(await screen.findByText('Your first week is free (2 lessons)')).toBeTruthy();
    expect(
      screen.getByText(/Free lessons never appear on your monthly bill\./),
    ).toBeTruthy();
  });

  it('shows automatic offers in the times and the review, and the next saving', async () => {
    const offers = [
      { offerType: 'family' as const, label: 'Family discount', basisPoints: 1000 },
    ];
    const api = fakeApi({
      searchSlots: vi.fn().mockResolvedValue({
        status: 'ready',
        weekStart: '2027-01-04',
        displayTimezone: 'UTC',
        slots: [{ ...slot, offers }],
        nextTutorCursor: null,
      }),
      createHold: vi.fn().mockResolvedValue(
        creditHold({
          offers,
          nextOffer: {
            offerType: 'weekly_plan',
            label: 'Weekly plan saving',
            basisPoints: 1500,
            classesNeeded: 1,
          },
        }),
      ),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    expect(
      await screen.findByText('Prices include Family discount (10% off).'),
    ).toBeTruthy();
    await userEvent.click(
      await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    );
    expect(await screen.findByText('Family discount: 10% off each lesson')).toBeTruthy();
    expect(screen.getByText('Add one more weekly class and save 15%')).toBeTruthy();
  });

  it('offers to book another class after a booking that is one short of a saving', async () => {
    const nextOffer = {
      offerType: 'weekly_plan' as const,
      label: 'Weekly plan saving',
      basisPoints: 1000,
      classesNeeded: 1,
    };
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue({ ...payAfterHold, nextOffer }),
      acceptPayAfter: vi.fn().mockResolvedValue({
        ...payAfterHold,
        nextOffer,
        status: 'confirmed',
        enrollmentId: 'e-1',
        classroom: { status: 'ready', classroomId: 'space-a', channelId: 'channel-a' },
      }),
    });
    await chooseTime(api);
    await userEvent.click(await screen.findByRole('checkbox'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm booking · nothing to pay today' }),
    );
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Book another class' }));
    expect(screen.queryByText('Booking confirmed')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Algebra' })).toBeTruthy();
    expect(replaceMock).toHaveBeenCalledWith('/iconic/book');
  });

  it('tells parents about the family offer where they add a student', async () => {
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        learners: [
          { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
          { learnerProfileId: 'leo', displayName: 'Leo', gradeRequired: false },
        ],
        currency: 'USD',
        subjects: [
          { subjectId: 'algebra', name: 'Algebra', paymentOption: 'lesson_credit' },
        ],
        requestableSubjects: [],
        familyOffer: { label: 'Family discount', basisPoints: 1000, minChildren: 2 },
      }),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    expect(
      await screen.findByText('Families with 2 or more children in classes save 10%'),
    ).toBeTruthy();
  });

  it('shows the versioned lesson-credit protections with the actual cutoff', async () => {
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue(
        creditHold({
          lessonCreditTerms: {
            version: 'credit-terms-v1',
            documentVersion: 'lesson-credit-terms-2026-12',
            cancellationCutoffHours: 12,
            paidCreditRefundableWhenUnused: true,
            promotionalCreditRefundable: false,
            creditExpires: false,
          },
        }),
      ),
    });

    await chooseTime(api);

    expect(await screen.findByText('Your lesson credit is protected')).toBeTruthy();
    expect(
      screen.getByText(
        'Cancel more than 12 hours before a lesson to return its reserved credit to your available balance.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Promotional credit is not refundable.')).toBeTruthy();
  });

  it('pools qualified tutors without listing or naming them', async () => {
    const api = fakeApi({
      listTutors: vi.fn().mockResolvedValue({
        status: 'ready',
        tutors: [
          { tutorProfileId: 'tutor-1', displayName: 'Sam' },
          { tutorProfileId: 'tutor-2', displayName: 'Ana' },
        ],
      }),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="UTC"
        pollMs={5}
      />,
    );
    await selectSubject('Algebra');
    expect(api.listTutors).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Teacher' })).toBeNull();
    expect(screen.queryByText('Sam')).toBeNull();
    expect(screen.queryByText('Ana')).toBeNull();
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: 'algebra', tutorProfileId: undefined }),
    );
    expect(
      await screen.findByRole('grid', { name: 'Available weekly times in UTC' }),
    ).toBeTruthy();
  });

  it('pools tutors into one dated weekly opening without exposing their names', async () => {
    const secondTutorSlot: WeeklySlotVM = {
      ...slot,
      tutor: { profileId: 'tutor-2', displayName: 'Ana' },
      quoteVersion: 'a'.repeat(64),
    };
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({
          searchSlots: vi.fn().mockResolvedValue({
            status: 'ready',
            weekStart: '2027-01-04',
            displayTimezone: 'UTC',
            slots: [slot, secondTutorSlot],
            nextTutorCursor: null,
          }),
        })}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');

    const grid = await screen.findByRole('grid', {
      name: 'Available weekly times in UTC',
    });
    expect(within(grid).getByRole('columnheader', { name: /Mon Jan 4/ })).toBeTruthy();
    expect(within(grid).getByRole('columnheader', { name: /Tue Jan 5/ })).toBeTruthy();
    expect(
      within(grid).getByRole('rowheader', {
        name: 'Evening (1 time)',
      }),
    ).toBeTruthy();
    expect(within(grid).queryByRole('rowheader', { name: /Morning/ })).toBeNull();
    expect(within(grid).queryByRole('rowheader', { name: /Afternoon/ })).toBeNull();
    expect(within(grid).queryByRole('rowheader', { name: /Other times/ })).toBeNull();
    expect(within(grid).queryByRole('columnheader', { name: 'Time' })).toBeNull();
    expect(within(grid).queryByRole('rowheader', { name: '5:00 PM' })).toBeNull();
    const availableTime = within(grid).getByRole('button', {
      name: /^Choose Tuesday at 5:00 PM/,
    });
    expect(availableTime).toHaveTextContent('5:00 PM');
    expect(availableTime).not.toHaveTextContent('weekly openings');
    expect(availableTime).not.toHaveTextContent('Sam');
    expect(availableTime).not.toHaveTextContent('Ana');
    expect(screen.getByText('Live availability')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById('available-weekly-times'),
      ),
    );
  });

  it('opens the first 7 days with times when these are empty, and says so', async () => {
    const searchSlots = vi
      .fn()
      .mockImplementationOnce(async (query: { weekStart: string }) => ({
        status: 'ready',
        weekStart: query.weekStart,
        displayTimezone: 'UTC',
        slots: [],
        nextTutorCursor: null,
      }))
      .mockImplementation(async (query: { weekStart: string }) => ({
        status: 'ready',
        weekStart: query.weekStart,
        displayTimezone: 'UTC',
        slots: [slot],
        nextTutorCursor: null,
      }));
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ searchSlots })}
        timezone="UTC"
      />,
    );

    await selectSubject('Algebra');

    expect(
      await screen.findByRole('grid', { name: 'Available weekly times in UTC' }),
    ).toBeTruthy();
    const thisWeek = searchSlots.mock.calls[0]![0].weekStart;
    const nextWeek = searchSlots.mock.calls[1]![0].weekStart;
    expect(nextWeek).toBe(addWeeks(thisWeek, 1));
    expect(searchSlots).toHaveBeenLastCalledWith(
      expect.objectContaining({ weekStart: nextWeek }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      /Nothing was open .* – .*, so here are the first 7 days with times/,
    );
    expect(screen.queryByText('No open times in these 7 days.')).toBeNull();
  });

  it('shows the 7 days from today, with today as the first column', async () => {
    const searchSlots = vi.fn(async (query: { weekStart: string }) => ({
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: 'UTC',
      slots: [slot],
      nextTutorCursor: null,
    }));
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ searchSlots } as unknown as Partial<Api>)}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    const grid = await screen.findByRole('grid', {
      name: 'Available weekly times in UTC',
    });
    const today = new Date();
    expect(searchSlots.mock.calls[0]![0].weekStart).toBe(
      today.toISOString().slice(0, 10),
    );
    const firstColumn = within(grid).getAllByRole('columnheader')[0]!;
    expect(firstColumn).toHaveTextContent(
      today.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    );
    expect(screen.getByText(/^Next 7 days · /)).toBeTruthy();
  });

  it('offers the next opening when the family moves to an empty week', async () => {
    const searchSlots = vi.fn(async (query: { weekStart: string }) => ({
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: 'UTC',
      // Only the first week searched has times.
      slots: searchSlots.mock.calls.length === 1 ? [slot] : [],
      nextTutorCursor: null,
    }));
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ searchSlots } as unknown as Partial<Api>)}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    // The search starts today, so there is nothing earlier to show.
    expect(await screen.findByRole('button', { name: 'Previous 7 days' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));

    expect(await screen.findByText('No open times in these 7 days.')).toBeTruthy();
    expect(await screen.findByText(/No openings in the next few months/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous 7 days' })).toBeEnabled();
  });

  it('lists times day by day on a phone instead of the week grid', async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      render(
        <BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />,
      );
      await selectSubject('Algebra');
      const days = await screen.findByRole('list', {
        name: 'Available weekly times in UTC',
      });
      expect(screen.queryByRole('grid')).toBeNull();
      expect(within(days).getByText('Tue')).toBeTruthy();
      expect(
        within(days).getByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
      ).toHaveTextContent('5:00 PM');
    } finally {
      window.innerWidth = width;
    }
  });

  it('keeps late-night times one click away when daytime times exist', async () => {
    const lateSlot: WeeklySlotVM = {
      ...slot,
      displayWeekday: 'WE',
      displayLocalTime: '02:30',
      quoteVersion: 'l'.repeat(64),
    };
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({
          searchSlots: vi.fn().mockResolvedValue({
            status: 'ready',
            weekStart: '2027-01-04',
            displayTimezone: 'UTC',
            slots: [slot, lateSlot],
            nextTutorCursor: null,
          }),
        })}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    const grid = await screen.findByRole('grid', {
      name: 'Available weekly times in UTC',
    });
    expect(within(grid).queryByRole('button', { name: /^Choose Wednesday/ })).toBeNull();

    await userEvent.click(
      screen.getByRole('button', { name: 'Show late-night times (1)' }),
    );

    expect(
      within(grid).getByRole('rowheader', { name: 'Late night (1 time)' }),
    ).toBeTruthy();
    expect(
      within(grid).getByRole('button', { name: /^Choose Wednesday at 2:30 AM/ }),
    ).toBeTruthy();
  });

  it('places tutor-local availability in the correct day and time for the user', async () => {
    const userTimezoneSlot: WeeklySlotVM = {
      ...slot,
      weekday: 'TU',
      tutorLocalTime: '23:30',
      tutorTimezone: 'America/Los_Angeles',
      displayWeekday: 'WE',
      displayLocalTime: '02:30',
      recurrenceWeekday: 'WE',
      recurrenceLocalTime: '02:30',
      recurrenceTimezone: 'America/New_York',
      lessons: [
        {
          startAt: '2027-01-06T07:30:00.000Z',
          endAt: '2027-01-06T08:30:00.000Z',
          billingDate: '2027-01-06',
          priceMinor: 4500,
        },
      ],
    };
    const api = fakeApi({
      searchSlots: vi.fn().mockResolvedValue({
        status: 'ready',
        weekStart: '2027-01-04',
        displayTimezone: 'America/New_York',
        slots: [userTimezoneSlot],
        nextTutorCursor: null,
      }),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="America/New_York"
      />,
    );
    await selectSubject('Algebra');

    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ displayTimezone: 'America/New_York' }),
    );
    expect(
      await screen.findByText('Times are in your timezone (America/New_York)', {
        exact: false,
      }),
    ).toBeTruthy();
    const choice = await screen.findByRole('button', {
      name: /^Choose Wednesday at 2:30 AM/,
    });
    const row = choice.closest('[role="row"]');
    expect(row).not.toBeNull();
    expect(within(row!).getAllByRole('gridcell')[2]).toContainElement(choice);
    expect(choice).toHaveTextContent('2:30 AM');
    expect(choice).not.toHaveTextContent('11:30 PM');
  });

  it('starts on the subject chosen in Explore Classes', async () => {
    searchParams.value = new URLSearchParams('subject=algebra');
    const api = fakeApi();
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    // With one student and the subject from the link, the family lands on times.
    await waitFor(() =>
      expect(api.searchSlots).toHaveBeenCalledWith(
        expect.objectContaining({ learnerProfileId: 'maya', subjectId: 'algebra' }),
      ),
    );
    expect(document.getElementById('available-weekly-times')).toHaveAttribute(
      'aria-current',
      'step',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Change subject' }));
    expect(screen.getByRole('button', { name: /Algebra/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByRole('button', { name: /Explore all classes/ })).toBeNull();
  });

  it('ignores a subject in the link that is not bookable', async () => {
    searchParams.value = new URLSearchParams('subject=latin');
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />);
    expect(await screen.findByRole('button', { name: 'Algebra' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('starts on the first of several students, with the step open to confirm (ADR-040 §9)', async () => {
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        learners: [
          { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
          { learnerProfileId: 'leo', displayName: 'Leo', gradeRequired: false },
        ],
        currency: 'USD',
        subjects: [
          { subjectId: 'algebra', name: 'Algebra', paymentOption: 'lesson_credit' },
        ],
        requestableSubjects: [],
      }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByRole('radio', { name: 'Maya' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Leo' })).not.toBeChecked();
    // Choosing another student moves on with them.
    await userEvent.click(screen.getByRole('radio', { name: 'Leo' }));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('group', { name: 'Subject' })).toBeTruthy();
  });

  it('opens family settings to add a student', async () => {
    const openFamily = vi.fn();
    window.addEventListener('iconicedu:open-user-settings', openFamily);
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />);

    // The only student is chosen for the family; Change reopens the step.
    await userEvent.click(await screen.findByRole('button', { name: 'Change student' }));
    await userEvent.click(screen.getByRole('button', { name: /Add a student/ }));
    expect(openFamily).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { tab: 'family', action: 'add-child' } }),
    );
    // Picking the same student again confirms it and moves on to the subject.
    await userEvent.click(screen.getByRole('radio', { name: 'Maya' }));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('group', { name: 'Subject' })).toBeTruthy();
    window.removeEventListener('iconicedu:open-user-settings', openFamily);
  });

  it('refreshes students and selects the newly created child on return', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const initialOptions = {
      learners: [{ learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false }],
      currency: 'USD',
      subjects: [
        { subjectId: 'algebra', name: 'Algebra', paymentOption: 'pay_after' as const },
      ],
    };
    const api = fakeApi({
      options: vi
        .fn()
        .mockResolvedValueOnce(initialOptions)
        .mockResolvedValueOnce({
          ...initialOptions,
          learners: [
            ...initialOptions.learners,
            { learnerProfileId: 'noah', displayName: 'Noah', gradeRequired: false },
          ],
        }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await screen.findByText('Maya');

    window.dispatchEvent(
      new CustomEvent('iconicedu:add-child-profile-finished', {
        detail: { learnerProfileId: 'noah' },
      }),
    );

    // The new child becomes the student for this booking.
    await screen.findByText('Noah');
    expect(screen.queryByText('Maya')).toBeNull();
    expect(api.options).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('link', { name: 'Skip for now' })).toBeNull();
  });

  it('returns from cancelled child creation without refreshing or changing selection', async () => {
    const api = fakeApi();
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await screen.findByText('Maya');

    window.dispatchEvent(
      new CustomEvent('iconicedu:add-child-profile-finished', {
        detail: { learnerProfileId: null },
      }),
    );

    expect(api.options).toHaveBeenCalledOnce();
    expect(screen.getByText('Maya')).toBeTruthy();
  });

  it('shows every bookable subject as a pill, including Math, ELA, and Science', async () => {
    const subjects = ['Math', 'English Language Arts', 'Science', 'Study Skills'].map(
      (name) => ({
        subjectId: name.toLowerCase().replaceAll(' ', '-'),
        name,
        paymentOption: 'pay_after' as const,
      }),
    );
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({
          options: vi.fn().mockResolvedValue({
            learners: [
              { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
            ],
            currency: 'USD',
            subjects,
          }),
        })}
        timezone="UTC"
      />,
    );

    const subjectsGroup = await screen.findByRole('group', { name: 'Subject' });
    expect(within(subjectsGroup).getByRole('button', { name: 'Math' })).toBeTruthy();
    expect(
      within(subjectsGroup).getByRole('button', { name: 'English Language Arts' }),
    ).toBeTruthy();
    expect(within(subjectsGroup).getByRole('button', { name: 'Science' })).toBeTruthy();
    expect(
      within(subjectsGroup).getByRole('button', { name: 'Study Skills' }),
    ).toBeTruthy();

    await userEvent.click(within(subjectsGroup).getByRole('button', { name: 'Science' }));
    // The choice folds into the step summary and the family moves on to times.
    expect(screen.queryByRole('group', { name: 'Subject' })).toBeNull();
    expect(screen.getByText('Science')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Change subject' }));
    expect(
      within(screen.getByRole('group', { name: 'Subject' })).getByRole('button', {
        name: /Science/,
      }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('charges today exactly the credit added, with nothing on top (ADR-040 §6)', async () => {
    const api = fakeApi({ createHold: vi.fn().mockResolvedValue(creditHold()) });
    await chooseTime(api);
    await screen.findByRole('button', { name: 'Add $45.00 credit and book' });
    expect(screen.getByText('Charged today: $45.00')).toBeTruthy();
    expect(screen.queryByText(/card processing fee/)).toBeNull();
  });

  it('hides the teacher choice when only one teacher teaches the subject', async () => {
    const api = fakeApi();
    await chooseTime(api);
    expect(screen.queryByRole('group', { name: 'Teacher' })).toBeNull();
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ tutorProfileId: undefined }),
    );
  });

  it('finds a weekly time, holds it, and pays the chosen starting credit through Stripe', async () => {
    const api = fakeApi();
    const navigate = await chooseTime(api);

    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({
        learnerProfileId: 'maya',
        subjectId: 'algebra',
        displayTimezone: 'UTC',
      }),
    );
    const pay = await screen.findByRole('button', { name: 'Add $45.00 credit and book' });
    expect(screen.getByText(/Matched with Sam/)).toBeTruthy();
    expect(screen.getByText('Reserved for you')).toBeTruthy();
    expect(screen.getByText(/remaining · until/)).toBeTruthy();
    expect(screen.getByText('Charged today: $45.00')).toBeTruthy();
    expect(api.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        learnerProfileId: 'maya',
        subjectId: 'algebra',
        tutorProfileId: 'tutor-1',
        firstLessonAt: '2027-01-05T17:00:00.000Z',
        quoteVersion: 'q'.repeat(64),
        recurrenceWeekday: 'TU',
        recurrenceLocalTime: '17:00',
        recurrenceTimezone: 'UTC',
      }),
    );
    await userEvent.click(pay);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/hold'),
    );
    expect(api.startCheckout).toHaveBeenCalledWith('hold-1', {
      quoteVersion: 'h'.repeat(64),
      returnPath: '/iconic/book',
      ui: 'in_page',
    });
  });

  it('asks for a missing grade inside the flow, then lets the family search', async () => {
    const ready = {
      learners: [{ learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false }],
      currency: 'USD',
      subjects: [
        { subjectId: 'algebra', name: 'Algebra', paymentOption: 'lesson_credit' },
      ],
    };
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        ...ready,
        learners: [{ ...ready.learners[0], gradeRequired: true }],
      }),
      setLearnerGrade: vi.fn().mockResolvedValue(ready),
    });
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    // The grade comes first: subjects wait until the student is ready.
    expect(screen.queryByRole('group', { name: 'Subject' })).toBeNull();
    const save = await screen.findByRole('button', { name: 'Save grade' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.selectOptions(
      screen.getByLabelText('What grade is Maya in?'),
      'grade_6',
    );
    await userEvent.click(save);
    await waitFor(() =>
      expect(api.setLearnerGrade).toHaveBeenCalledWith('maya', 'grade_6'),
    );
    expect(api.searchSlots).not.toHaveBeenCalled();
    await selectSubject('Algebra');
    await waitFor(() => expect(api.searchSlots).toHaveBeenCalledOnce());
    expect(screen.queryByText('What grade is Maya in?')).toBeNull();
  });

  it('re-holds the same time when the family picks another starting credit option', async () => {
    const api = fakeApi();
    await chooseTime(api);
    await userEvent.click(await screen.findByLabelText(/Rest of this month/));
    await waitFor(() => expect(api.createHold).toHaveBeenCalledTimes(2));
    expect(api.releaseHold).toHaveBeenCalledWith('hold-1');
    expect(api.createHold).toHaveBeenLastCalledWith(
      expect.objectContaining({ firstPurchase: 'rest_of_month' }),
    );
  });

  it('confirms a pay-after booking with nothing to pay today once terms are accepted', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue(payAfterHold),
      acceptPayAfter: vi.fn().mockResolvedValue({
        ...payAfterHold,
        status: 'confirmed',
        enrollmentId: 'e-1',
        classroom: { status: 'ready', classroomId: 'space-a', channelId: 'channel-a' },
      }),
    });
    await chooseTime(api);
    expect(await screen.findByText('Nothing to pay today')).toBeTruthy();
    const confirm = screen.getByRole('button', {
      name: 'Confirm booking · nothing to pay today',
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(confirm);
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open classroom' })).toHaveAttribute(
      'href',
      '/iconic/s/channel-a',
    );
    expect(screen.getByRole('link', { name: 'Continue to home' })).toHaveAttribute(
      'href',
      '/iconic',
    );
    expect(api.acceptPayAfter).toHaveBeenCalledWith('hold-1', 'terms-v1');
    // The family is taken straight into the new classroom, once.
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/iconic/s/channel-a'));
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it('books with credit on hand, without a payment page, when credit covers it', async () => {
    searchParams.value = new URLSearchParams();
    const covered = creditHold();
    covered.firstPurchaseOptions = covered.firstPurchaseOptions.map((option) => ({
      ...option,
      availableCreditAppliedMinor: option.lessonsMinor,
      chargeTodayMinor: 0,
    }));
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue(covered),
      confirmWithCredit: vi.fn().mockResolvedValue({
        ...covered,
        status: 'confirmed',
        enrollmentId: 'e-2',
        classroom: { status: 'setting_up', classroomId: null },
      }),
    });
    const navigate = await chooseTime(api);
    expect(
      await screen.findByText(/Nothing to pay today: \$45\.00 of your credit/),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Book using your credit' }));
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
    expect(api.confirmWithCredit).toHaveBeenCalledWith('hold-1');
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('in a dialog, starts with the first student and gives an unpaid time back', async () => {
    searchParams.value = new URLSearchParams('booking=1&from=signup');
    window.history.replaceState(null, '', '/iconic/billing?booking=1&from=signup');
    const ready = await fakeApi().options();
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        ...ready,
        learners: [
          { learnerProfileId: 'ada', displayName: 'Ada', gradeRequired: false },
          { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
        ],
      }),
    });
    const { unmount } = render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        timezone="UTC"
        inDialog
        firstLearnerId="maya"
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ learnerProfileId: 'maya' }),
    );
    await userEvent.click(
      (await screen.findAllByRole('button', { name: /^Choose / }))[0]!,
    );
    await screen.findByRole('button', { name: /credit and book/ });
    expect(window.location.pathname + window.location.search).toBe(
      '/iconic/billing?booking=1&from=signup&hold=hold-1',
    );
    expect(api.releaseHold).not.toHaveBeenCalled();
    unmount();
    expect(api.releaseHold).toHaveBeenCalledWith('hold-1');
  });

  it('keeps the held time in the address, so a refresh or Back returns to it', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const api = fakeApi();
    await chooseTime(api);
    await screen.findByRole('button', { name: /credit and book/ });
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      '/iconic/book?from=signup&hold=hold-1',
    );
    // Already on screen: the link is not read again.
    expect(api.getHold).not.toHaveBeenCalled();
  });

  it('lets a guardian with no student add one from here', async () => {
    const opened = vi.fn();
    window.addEventListener('iconicedu:open-user-settings', opened);
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({
          options: vi.fn().mockResolvedValue({
            learners: [],
            currency: 'USD',
            subjects: [],
            requestableSubjects: [],
          }),
        })}
        timezone="UTC"
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Add a student' }));
    expect((opened.mock.calls[0]![0] as CustomEvent).detail).toEqual({
      tab: 'family',
      action: 'add-child',
    });
    window.removeEventListener('iconicedu:open-user-settings', opened);
  });

  describe('asking for a card and offering autopay', () => {
    const noCard = { familyId: 'family-1', savedCard: null, autopay: false };
    const agree = () =>
      userEvent.click(
        screen.getByRole('checkbox', { name: /I agree to pay monthly for the lessons/ }),
      );
    const tickAutopay = () =>
      userEvent.click(
        screen.getByRole('checkbox', { name: 'Pay my bills automatically (optional)' }),
      );
    const payAfterApi = (held: Partial<BookingHoldVM>, overrides: Partial<Api> = {}) =>
      fakeApi({
        createHold: vi.fn().mockResolvedValue({ ...payAfterHold, ...held }),
        acceptPayAfter: vi.fn().mockResolvedValue({
          ...payAfterHold,
          status: 'confirmed',
          enrollmentId: 'e-1',
          classroom: { status: 'setting_up', classroomId: null },
        }),
        ...overrides,
      });

    it('asks for a card on a pay-after booking with free trials, saying nothing is charged', async () => {
      const api = payAfterApi({
        cardOffer: noCard,
        introductoryOffer: {
          type: 'first_week_free',
          lessonStartAt: slot.lessons[0]!.startAt,
          discountMinor: 9000,
          freeLessonCount: 2,
        },
      });
      const navigate = await chooseTime(api);
      expect(
        await screen.findByText(
          "You won't be charged today. Your 2 free trial lessons won't be charged.",
        ),
      ).toBeTruthy();
      await agree();
      await userEvent.click(screen.getByRole('button', { name: /^Add card and book/ }));
      await waitFor(() =>
        expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/card'),
      );
      expect(api.acceptPayAfter).toHaveBeenCalledTimes(1);
      // No consent was given, so none is sent.
      expect(api.addCard).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        returnPath: '/iconic/book?hold=hold-1',
        ui: 'in_page',
      });
    });

    it('sends the autopay terms with the card only when the family ticks them', async () => {
      const api = payAfterApi({ cardOffer: noCard });
      await chooseTime(api);
      await screen.findByText(AUTOPAY_CONSENT_TEXT);
      await agree();
      await tickAutopay();
      await userEvent.click(screen.getByRole('button', { name: /^Add card and book/ }));
      await waitFor(() =>
        expect(api.addCard).toHaveBeenCalledWith(
          'family-1',
          expect.objectContaining({ autopayConsentText: AUTOPAY_CONSENT_TEXT }),
        ),
      );
    });

    it('lets the family book without a card', async () => {
      const api = payAfterApi({ cardOffer: noCard });
      await chooseTime(api);
      await screen.findByText('Add a card for later');
      await agree();
      await userEvent.click(screen.getByRole('button', { name: 'Book without a card' }));
      expect(await screen.findByText('Booking confirmed')).toBeTruthy();
      expect(api.addCard).not.toHaveBeenCalled();
    });

    it('keeps the booking when the card page cannot open', async () => {
      const api = payAfterApi(
        { cardOffer: noCard },
        { addCard: vi.fn().mockRejectedValue(new ApiHttpError(409, 'No')) },
      );
      await chooseTime(api);
      await screen.findByText('Add a card for later');
      await agree();
      await userEvent.click(screen.getByRole('button', { name: /^Add card and book/ }));
      expect(await screen.findByText('Booking confirmed')).toBeTruthy();
      expect(api.releaseHold).not.toHaveBeenCalled();
    });

    it('turns autopay on for a card already saved, without asking for another', async () => {
      const api = payAfterApi({
        cardOffer: { ...noCard, savedCard: { brand: 'visa', last4: '4242' } },
      });
      const navigate = await chooseTime(api);
      await screen.findByText(/Uses your card ending 4242/);
      expect(screen.queryByText('Add a card for later')).toBeNull();
      await agree();
      await tickAutopay();
      await userEvent.click(screen.getByRole('button', { name: /^Confirm booking/ }));
      expect(await screen.findByText('Booking confirmed')).toBeTruthy();
      expect(api.turnOnAutopay).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        consentText: AUTOPAY_CONSENT_TEXT,
      });
      expect(navigate).not.toHaveBeenCalled();
    });

    it('saves the card with the payment when credit is bought, and only offers it once', async () => {
      const api = fakeApi({
        createHold: vi.fn().mockResolvedValue(creditHold({ cardOffer: noCard })),
      });
      await chooseTime(api);
      await screen.findByText(/This saves the card you pay with/);
      expect(screen.queryByText('Add a card for later')).toBeNull();
      await tickAutopay();
      await userEvent.click(screen.getByRole('button', { name: /credit and book/ }));
      await waitFor(() =>
        expect(api.startCheckout).toHaveBeenCalledWith('hold-1', {
          quoteVersion: 'h'.repeat(64),
          returnPath: '/iconic/book',
          autopayConsentText: AUTOPAY_CONSENT_TEXT,
          ui: 'in_page',
        }),
      );
    });

    it('offers nothing when autopay is already on', async () => {
      const api = payAfterApi({
        cardOffer: {
          familyId: 'family-1',
          savedCard: { brand: 'visa', last4: '4242' },
          autopay: true,
        },
      });
      await chooseTime(api);
      await screen.findByText('Nothing to pay today');
      expect(screen.queryByText(AUTOPAY_CONSENT_TEXT)).toBeNull();
    });
  });

  it('does not add a redundant skip link when booking options cannot load', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const api = fakeApi({
      options: vi.fn().mockRejectedValue(new ApiHttpError(503, 'Unavailable')),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load booking options.',
    );
    expect(screen.queryByRole('link', { name: 'Skip for now' })).toBeNull();
    expect(api.createHold).not.toHaveBeenCalled();
  });

  it('goes back to fresh times, keeping the choices, when the held time is gone', async () => {
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue(payAfterHold),
      acceptPayAfter: vi
        .fn()
        .mockRejectedValue(
          new ApiHttpError(
            409,
            'That first lesson is now too soon for the tutor. Choose a time again.',
          ),
        ),
    });
    await chooseTime(api);
    await userEvent.click(await screen.findByRole('checkbox'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm booking · nothing to pay today' }),
    );
    expect(
      await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    ).toBeTruthy();
    expect(api.searchSlots).toHaveBeenCalledTimes(2);
    expect(api.searchSlots).toHaveBeenLastCalledWith(
      expect.objectContaining({ learnerProfileId: 'maya', subjectId: 'algebra' }),
    );
    expect(api.releaseHold).toHaveBeenCalledWith('hold-1');
  });

  it('stays on the hold for errors that are not conflicts', async () => {
    const api = fakeApi({
      startCheckout: vi.fn().mockRejectedValue(new ApiHttpError(503, 'Unavailable')),
    });
    await chooseTime(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add $45.00 credit and book' }),
    );
    await waitFor(() => expect(api.startCheckout).toHaveBeenCalled());
    expect(
      screen.getByRole('button', { name: 'Add $45.00 credit and book' }),
    ).toBeTruthy();
    expect(api.searchSlots).toHaveBeenCalledTimes(1);
  });

  it('shows prior and refreshed lesson dates and prices after a stale quote', async () => {
    const api = fakeApi({
      createHold: vi
        .fn()
        .mockRejectedValueOnce(new ApiHttpError(409, 'The quote changed.'))
        .mockResolvedValueOnce(creditHold()),
    });
    const revised = {
      ...slot,
      quoteVersion: 'r'.repeat(64),
      firstLessonPriceMinor: 5000,
      lessons: [{ ...slot.lessons[1]!, priceMinor: 5000 }],
    };
    const initial = await api.searchSlots({} as Parameters<Api['searchSlots']>[0]);
    vi.mocked(api.searchSlots).mockClear();
    vi.mocked(api.searchSlots)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({
        ...initial,
        status: 'ready',
        weekStart: '2027-01-04',
        displayTimezone: 'UTC',
        slots: [revised],
        nextTutorCursor: null,
      });
    await chooseTime(api);
    expect(await screen.findByText('Previous quote')).toBeTruthy();
    expect(screen.getByText('Updated availability')).toBeTruthy();
    expect(screen.getByText(/Jan 5.*\$45\.00/)).toBeTruthy();
    expect(screen.getByText(/Jan 12.*\$50\.00/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    );
    expect(api.createHold).toHaveBeenLastCalledWith(
      expect.objectContaining({ quoteVersion: revised.quoteVersion }),
    );
  });

  it('explains when a held time disappears and lets the family choose a replacement', async () => {
    const alternate = {
      ...slot,
      tutor: { profileId: 'tutor-2', displayName: 'Alex' },
      quoteVersion: 'a'.repeat(64),
    };
    const api = fakeApi({
      startCheckout: vi.fn().mockRejectedValue(new ApiHttpError(409, 'Hold expired')),
    });
    const ready = {
      status: 'ready' as const,
      weekStart: '2027-01-04',
      displayTimezone: 'UTC',
      nextTutorCursor: null,
    };
    vi.mocked(api.searchSlots)
      .mockResolvedValueOnce({ ...ready, slots: [slot] })
      .mockResolvedValueOnce({ ...ready, slots: [alternate] });
    await chooseTime(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add $45.00 credit and book' }),
    );
    expect(await screen.findByText('That time is no longer available')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    );
    expect(api.createHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        learnerProfileId: 'maya',
        subjectId: 'algebra',
        tutorProfileId: alternate.tutor.profileId,
        quoteVersion: alternate.quoteVersion,
      }),
    );
  });

  it('shows Confirming payment after Stripe until the booking is confirmed', async () => {
    searchParams.value = new URLSearchParams('checkout=success&hold=hold-1');
    const api = fakeApi({
      getHold: vi
        .fn()
        .mockResolvedValueOnce(creditHold())
        .mockResolvedValue(creditHold({ status: 'confirmed', enrollmentId: 'e-1' })),
    });
    render(
      <BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" pollMs={5} />,
    );
    expect(await screen.findByText(/Confirming payment/)).toBeTruthy();
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
  });

  it('searches replacement times for the original learner and subject after late settlement', async () => {
    searchParams.value = new URLSearchParams('checkout=success&hold=hold-1');
    const api = fakeApi({
      getHold: vi.fn().mockResolvedValue(
        creditHold({
          status: 'expired',
          replacementBooking: { learnerProfileId: 'maya', subjectId: 'algebra' },
        }),
      ),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByText(/payment was added as family credit/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Choose a time again' }));
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ learnerProfileId: 'maya', subjectId: 'algebra' }),
    );
  });

  it('says the first bill is free when its only lessons are introductory', async () => {
    const free = {
      ...payAfterHold,
      payAfterTerms: {
        ...payAfterHold.payAfterTerms!,
        estimate: { ...payAfterHold.payAfterTerms!.estimate, firstBillEstimateMinor: 0 },
      },
    };
    await chooseTime(fakeApi({ createHold: vi.fn().mockResolvedValue(free) }));
    expect(
      await screen.findByText('The lessons on your first bill are free.'),
    ).toBeTruthy();
  });

  it('turns a subject that is not offered into a class request', async () => {
    const api = fakeApi({
      searchSlots: vi.fn().mockResolvedValue({ status: 'not_offered' }),
      requestClass: vi.fn().mockResolvedValue({ success: true, channelId: 'chan-1' }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await selectSubject('Algebra');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Request this class' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    // Algebra is not a standard subject name, so it goes as Other with its name.
    expect(api.requestClass).toHaveBeenCalledWith({
      requestIntent: 'ongoing-tutoring',
      studentProfileIds: ['maya'],
      subjects: ['Other'],
      otherSubject: 'Algebra',
      learningGoals: '',
      specialRequirements: null,
    });
    expect(await screen.findByText('Request sent')).toBeTruthy();
  });

  it('requests a subject no tutor teaches from the subject step', async () => {
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        learners: [
          { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
        ],
        currency: 'USD',
        subjects: [
          { subjectId: 'algebra', name: 'Algebra', paymentOption: 'lesson_credit' },
        ],
        requestableSubjects: [{ subjectId: 'sci', name: 'Science' }],
      }),
      requestClass: vi.fn().mockResolvedValue({ success: true, channelId: 'chan-9' }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Science' }));
    // No slot search: the third step becomes the request.
    expect(api.searchSlots).not.toHaveBeenCalled();
    expect(screen.getByText('Science · class request')).toBeTruthy();
    expect(screen.queryByText('Review and book')).toBeNull();
    // Focus moves to the request step first, as it does for every step.
    await waitFor(() => expect(document.activeElement?.id).toBe('booking-step-request'));
    const form = screen.getByRole('form', { name: 'Class request' });
    await userEvent.type(
      within(form).getByLabelText(/What would you like help with/),
      'Prepare for the science fair',
    );
    await userEvent.click(within(form).getByRole('button', { name: 'Send request' }));

    expect(api.requestClass).toHaveBeenCalledWith(
      expect.objectContaining({
        studentProfileIds: ['maya'],
        subjects: ['Science'],
        otherSubject: null,
        learningGoals: 'Prepare for the science fair',
      }),
    );
    expect(await screen.findByText('Request sent')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the conversation' })).toHaveAttribute(
      'href',
      '/iconic/c/chan-9',
    );
  });

  it('asks which subject for "Something else" before sending', async () => {
    const api = fakeApi({
      requestClass: vi.fn().mockResolvedValue({ success: true, channelId: 'chan-2' }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Something else' }));
    // Focus moves to the request step first, as it does for every step.
    await waitFor(() => expect(document.activeElement?.id).toBe('booking-step-request'));
    const send = screen.getByRole('button', { name: 'Send request' });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Which subject?'), 'Chess');
    await userEvent.click(send);
    expect(api.requestClass).toHaveBeenCalledWith(
      expect.objectContaining({ subjects: ['Other'], otherSubject: 'Chess' }),
    );
  });

  it('offers a request when no tutor has an opening for months', async () => {
    const searchSlots = vi.fn(async (query: { weekStart: string }) => ({
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: 'UTC',
      slots: [],
      nextTutorCursor: null,
    }));
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ searchSlots } as unknown as Partial<Api>)}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Request this class' }),
    );
    expect(screen.getByText(/No Algebra tutor has an opening/)).toBeTruthy();
    // Going back keeps the subject and its times.
    await userEvent.click(screen.getByRole('button', { name: 'Back to times' }));
    expect(screen.getByText('No open times in these 7 days.')).toBeTruthy();
  });
});

describe('booking helpers', () => {
  it('labels weekly times and walks 7 days at a time from today', () => {
    expect(weeklyLabel('TU', '17:00')).toBe('Every Tuesday at 5:00 PM');
    // Sunday evening in New York is already Monday in Sydney.
    const sundayEvening = new Date('2027-01-10T23:00:00Z');
    expect(searchStartOf(sundayEvening, 'America/New_York')).toBe('2027-01-10');
    expect(searchStartOf(sundayEvening, 'Australia/Sydney')).toBe('2027-01-11');
    expect(addWeeks('2027-01-10', 1)).toBe('2027-01-17');
  });
});
