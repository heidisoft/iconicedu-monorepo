import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOPAY_CONSENT_TEXT, autoReloadConsentText } from '@iconicedu/shared-types';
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

// Stripe's form is an iframe; here it is ready to pay and always accepts.
vi.mock('@stripe/stripe-js', () => ({ loadStripe: () => Promise.resolve({}) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: () => <div>Card details</div>,
  useCheckoutElements: () => ({
    type: 'success',
    checkout: {
      email: 'parent@example.invalid',
      canConfirm: true,
      confirm: () => Promise.resolve({ type: 'success' }),
    },
  }),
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
    turnOnAutoReload: vi.fn().mockResolvedValue({}),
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
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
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
      await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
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

    const evening = await screen.findByRole('group', { name: 'Tue, Jan 5, evening' });
    expect(screen.getByRole('button', { name: 'Tue, Jan 5, 1 time' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Mon, Jan 4, no times' })).toBeDisabled();
    expect(screen.queryByText('Morning')).toBeNull();
    expect(screen.queryByText('Afternoon')).toBeNull();
    const availableTime = within(evening).getByRole('button', {
      name: /^Choose Tuesday at 5:00 PM/,
    });
    expect(availableTime).toHaveTextContent('5:00 PM');
    expect(availableTime).not.toHaveTextContent('weekly openings');
    expect(availableTime).not.toHaveTextContent('Sam');
    expect(availableTime).not.toHaveTextContent('Ana');
    expect(
      screen.getByText('$45.00 a lesson · 60 minutes · pay ahead with lesson credit'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById('available-weekly-times'),
      ),
    );
  });

  it('offers a class request when these 7 days are empty, with the next opening (ADR-042 §7)', async () => {
    const searchSlots = vi.fn(async (query: { weekStart: string }) => ({
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: 'UTC',
      slots: searchSlots.mock.calls.length === 1 ? [] : [slot],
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

    expect(
      await screen.findByRole('button', { name: 'Request this class' }),
    ).toBeTruthy();
    expect(screen.getByText(/No open times in these 7 days\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();

    await userEvent.click(await screen.findByRole('button', { name: /^Next opening/ }));
    expect(
      await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    ).toBeTruthy();
    expect(searchSlots).toHaveBeenLastCalledWith(
      expect.objectContaining({
        weekStart: addWeeks(searchSlots.mock.calls[0]![0].weekStart, 1),
      }),
    );
  });

  it('reads every tutor before calling the 7 days empty', async () => {
    const searchSlots = vi.fn(
      async (query: { weekStart: string; afterTutorProfileId?: string }) => ({
        status: 'ready',
        weekStart: query.weekStart,
        displayTimezone: 'UTC',
        slots: query.afterTutorProfileId ? [slot] : [],
        nextTutorCursor: query.afterTutorProfileId ? null : 'tutor-0',
      }),
    );
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ searchSlots } as unknown as Partial<Api>)}
        timezone="UTC"
      />,
    );
    await selectSubject('Algebra');
    expect(
      await screen.findByRole('button', { name: /^Choose Tuesday at 5:00 PM/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request this class' })).toBeNull();
    expect(searchSlots).toHaveBeenCalledTimes(2);
  });

  it('shows the 7 days from today, and shows a day’s times when it is chosen', async () => {
    const keys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
    const today = new Date();
    const later = new Date(today.getTime() + 2 * 86_400_000);
    const searchSlots = vi.fn(async (query: { weekStart: string }) => ({
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: 'UTC',
      slots: [
        { ...slot, displayWeekday: keys[today.getUTCDay()], displayLocalTime: '17:00' },
        { ...slot, displayWeekday: keys[later.getUTCDay()], displayLocalTime: '09:00' },
      ],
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
    const strip = await screen.findByRole('group', { name: 'Day' });
    const days = within(strip).getAllByRole('button');
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveAccessibleName('Today, 1 time');
    expect(searchSlots.mock.calls[0]![0].weekStart).toBe(
      today.toISOString().slice(0, 10),
    );
    expect(screen.getByText(/^Next 7 days · /)).toBeTruthy();
    expect(screen.getByRole('button', { name: /at 5:00 PM/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /at 9:00 AM/ })).toBeNull();

    await userEvent.click(days[2]!);

    expect(screen.getByRole('button', { name: /at 9:00 AM/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /at 5:00 PM/ })).toBeNull();
  });

  it('moves 7 days at a time, never before today', async () => {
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
    expect(await screen.findByRole('button', { name: 'Previous 7 days' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));

    expect(await screen.findByText(/No open times in these 7 days\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Request this class' })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Previous 7 days' })).toBeEnabled(),
    );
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
    const lateNight = screen.getByRole('group', { name: 'Wed, Jan 6, late night' });
    const choice = within(lateNight).getByRole('button', {
      name: /^Choose Wednesday at 2:30 AM/,
    });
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

    // Earlier steps can be changed once the search for times has finished.
    await userEvent.click(await screen.findByRole('button', { name: 'Change subject' }));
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

  it('asks which of several students the class is for, with none selected', async () => {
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
    expect(await screen.findByRole('radio', { name: 'Maya' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Leo' })).not.toBeChecked();
    expect(screen.queryByRole('group', { name: 'Subject' })).toBeNull();
    // Choosing a student moves on with them.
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
    await screen.findByRole('button', { name: 'Continue to payment' });
    expect(screen.getByText('Total due today').nextSibling).toHaveTextContent('$45.00');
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
    const pay = await screen.findByRole('button', { name: 'Continue to payment' });
    expect(screen.getByText(/With Sam · 60 minutes/)).toBeTruthy();
    expect(screen.getByText(/Held for you/)).toBeTruthy();
    expect(screen.getByRole('timer')).toBeTruthy();
    expect(screen.getByText('Total due today').nextSibling).toHaveTextContent('$45.00');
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
    expect(await screen.findByText(/^Nothing to pay today\./)).toBeTruthy();
    const confirm = screen.getByRole('button', {
      name: 'Confirm booking',
    });
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Review and book' })).toHaveFocus(),
    );
    // Booking without agreeing says what is missing instead of doing nothing.
    await userEvent.click(confirm);
    expect(screen.getByRole('alert')).toHaveTextContent('Tick this box to book.');
    expect(screen.getByRole('checkbox')).toHaveFocus();
    expect(api.acceptPayAfter).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByRole('alert')).toBeNull();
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

  it('gives an unpaid time back when the family leaves', async () => {
    const api = fakeApi();
    const { unmount } = render(
      <BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />,
    );
    await selectSubject('Algebra');
    await userEvent.click(
      (await screen.findAllByRole('button', { name: /^Choose / }))[0]!,
    );
    await screen.findByRole('button', { name: 'Continue to payment' });
    expect(api.releaseHold).not.toHaveBeenCalled();
    unmount();
    expect(api.releaseHold).toHaveBeenCalledWith('hold-1');
  });

  it('keeps a time it was only sent to, such as a tutor’s offer, when they leave', async () => {
    searchParams.value = new URLSearchParams('hold=hold-1');
    const api = fakeApi({ getHold: vi.fn().mockResolvedValue(creditHold()) });
    const { unmount } = render(
      <BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />,
    );
    await screen.findByRole('button', { name: 'Continue to payment' });
    unmount();
    expect(api.releaseHold).not.toHaveBeenCalled();
  });

  it('leads back to where it was opened, and greets a family from sign-up', async () => {
    searchParams.value = new URLSearchParams('from=billing');
    const { unmount } = render(
      <BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />,
    );
    expect(screen.getByRole('link', { name: 'Billing' })).toHaveAttribute(
      'href',
      '/iconic/billing',
    );
    unmount();
    searchParams.value = new URLSearchParams('from=signup');
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />);
    expect(
      await screen.findByRole('heading', { name: 'Next, book Maya’s first class' }),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('paying on the page', () => {
    const inPage = {
      kind: 'in_page' as const,
      sessionId: 'cs_1',
      clientSecret: 'cs_1_secret',
      publishableKey: 'pk_test',
      stripeAccount: null,
    };
    const openForm = async (overrides: Partial<Api> = {}) => {
      const api = fakeApi({
        startCheckout: vi.fn().mockResolvedValue(inPage),
        checkoutState: vi.fn().mockResolvedValue({
          kind: 'booking',
          state: 'settled',
          bookingOutcome: 'confirmed',
        }),
        ...overrides,
      });
      await chooseTime(api);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Continue to payment' }),
      );
      await screen.findByRole('region', { name: 'Pay and book' });
      return api;
    };

    it('opens the form in the review, with the total still in view, and can go back', async () => {
      await openForm();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('Total due today')).toBeTruthy();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Change' }));
      expect(screen.getByRole('radiogroup')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
    });

    it('waits for the booking once Stripe is paid, and keeps the hold', async () => {
      const api = await openForm({
        getHold: vi
          .fn()
          .mockResolvedValueOnce(creditHold())
          .mockResolvedValue(
            creditHold({
              status: 'confirmed',
              enrollmentId: 'e-1',
              classroom: { status: 'ready', classroomId: 'c', channelId: 'channel-a' },
            }),
          ),
      });
      await userEvent.click(screen.getByRole('button', { name: 'Pay $45.00 now' }));
      expect(await screen.findByText('Booking confirmed')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Continue to payment' })).toBeNull();
      expect(api.releaseHold).not.toHaveBeenCalled();
    });

    it('lets the family pay again when the payment failed', async () => {
      await openForm({
        checkoutState: vi
          .fn()
          .mockResolvedValue({ kind: 'booking', state: 'failed', bookingOutcome: null }),
      });
      await userEvent.click(screen.getByRole('button', { name: 'Pay $45.00 now' }));
      expect(await screen.findByText(/Nothing was charged/)).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
    });
  });

  it('keeps the held time in the address, so a refresh or Back returns to it', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const api = fakeApi();
    await chooseTime(api);
    await screen.findByRole('button', { name: 'Continue to payment' });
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
    const amounts = { thresholdMinor: 4500, reloadMinor: 18000, weeklyCapMinor: 36000 };
    const autoReload = {
      ...amounts,
      consentText: autoReloadConsentText({ currency: 'USD', ...amounts }),
    };
    const box = (name: string) => screen.getByRole('checkbox', { name });
    const agree = () =>
      userEvent.click(
        screen.getByRole('checkbox', { name: /I agree to pay monthly for the lessons/ }),
      );
    const toggleAutopay = () => userEvent.click(box('Pay my bills automatically'));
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
      await toggleAutopay();
      await userEvent.click(screen.getByRole('button', { name: /^Add card and book/ }));
      await waitFor(() =>
        expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/card'),
      );
      expect(api.acceptPayAfter).toHaveBeenCalledTimes(1);
      // Autopay was unticked, so no consent is sent.
      expect(api.addCard).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        returnPath: '/iconic/book?hold=hold-1',
        saveCard: true,
        ui: 'in_page',
      });
    });

    it('sends the autopay terms with the card unless the family unticks them', async () => {
      const api = payAfterApi({ cardOffer: noCard });
      await chooseTime(api);
      await screen.findByText(AUTOPAY_CONSENT_TEXT);
      expect(box('Pay my bills automatically')).toBeChecked();
      // The button itself saves the card, and pay-after has no credit to reload.
      expect(screen.queryByRole('checkbox', { name: 'Save this card' })).toBeNull();
      await agree();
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
      await screen.findByText(/use your card ending 4242/);
      expect(screen.queryByText('Add a card for later')).toBeNull();
      await agree();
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
        createHold: vi
          .fn()
          .mockResolvedValue(
            creditHold({ cardOffer: { ...noCard, autoReload: amounts } }),
          ),
      });
      await chooseTime(api);
      // Everything starts ticked, each with its full terms on the page.
      expect(await screen.findByText(AUTOPAY_CONSENT_TEXT)).toBeTruthy();
      expect(screen.getByText(new RegExp('at least 7 days from now'))).toHaveTextContent(
        autoReload.consentText,
      );
      expect(box('Save this card')).toBeChecked();
      expect(box('Pay my bills automatically')).toBeChecked();
      expect(box('Reload my lesson credit automatically')).toBeChecked();
      expect(screen.queryByText('Add a card for later')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Continue to payment' }));
      await waitFor(() =>
        expect(api.startCheckout).toHaveBeenCalledWith('hold-1', {
          quoteVersion: 'h'.repeat(64),
          returnPath: '/iconic/book',
          saveCard: true,
          autopayConsentText: AUTOPAY_CONSENT_TEXT,
          autoReload,
          ui: 'in_page',
        }),
      );
    });

    it('sends nothing about the card once the family unticks keeping it', async () => {
      const api = fakeApi({
        createHold: vi
          .fn()
          .mockResolvedValue(
            creditHold({ cardOffer: { ...noCard, autoReload: amounts } }),
          ),
      });
      await chooseTime(api);
      await screen.findByText(AUTOPAY_CONSENT_TEXT);
      await userEvent.click(box('Save this card'));
      // Both charge the saved card, so they go with it.
      expect(box('Pay my bills automatically')).not.toBeChecked();
      expect(box('Reload my lesson credit automatically')).not.toBeChecked();
      await userEvent.click(screen.getByRole('button', { name: 'Continue to payment' }));
      await waitFor(() =>
        expect(api.startCheckout).toHaveBeenCalledWith('hold-1', {
          quoteVersion: 'h'.repeat(64),
          returnPath: '/iconic/book',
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
      await screen.findByText(/^Nothing to pay today\./);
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
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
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
      await screen.findByRole('button', { name: 'Continue to payment' }),
    );
    await waitFor(() => expect(api.startCheckout).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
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
      await screen.findByRole('button', { name: 'Continue to payment' }),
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

  it('says so when confirming takes long, and still shows the booking once it is confirmed', async () => {
    searchParams.value = new URLSearchParams('checkout=success&hold=hold-1');
    let confirmed = false;
    const getHold = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          confirmed
            ? creditHold({ status: 'confirmed', enrollmentId: 'e-1' })
            : creditHold(),
        ),
      );
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi({ getHold })}
        timezone="UTC"
        pollMs={5}
        slowAfterMs={20}
      />,
    );
    expect(await screen.findByText('This is taking longer than usual')).toBeTruthy();
    expect(screen.getByText(/please don’t pay again/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Billing' })).toHaveAttribute(
      'href',
      '/iconic/billing',
    );
    expect(screen.queryByRole('button', { name: 'Continue to payment' })).toBeNull();
    // A failed read does not end the wait.
    getHold.mockRejectedValueOnce(new Error('offline'));
    const reads = getHold.mock.calls.length;
    await waitFor(() => expect(getHold.mock.calls.length).toBeGreaterThan(reads + 1));
    confirmed = true;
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

  it('takes only requests until the family’s currency is settled (ADR-043 §3)', async () => {
    const api = fakeApi({
      options: vi.fn().mockResolvedValue({
        learners: [
          { learnerProfileId: 'maya', displayName: 'Maya', gradeRequired: false },
        ],
        currency: 'USD',
        subjects: [],
        requestableSubjects: [{ subjectId: 'algebra', name: 'Algebra' }],
        unavailableCurrency: { currency: 'NZD', regional: false },
      }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByText(/We can’t take payments in NZD yet/)).toBeTruthy();
    expect(screen.queryByText(/No subjects have tutors/)).toBeNull();
    expect(screen.queryByText(/No tutor teaches these yet/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Algebra' }));
    expect(screen.getByRole('form', { name: 'Class request' })).toBeTruthy();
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

  it('requests the class from an empty 7 days, and goes back to its times', async () => {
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
    expect(screen.getByText(/No open times in these 7 days\./)).toBeTruthy();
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
