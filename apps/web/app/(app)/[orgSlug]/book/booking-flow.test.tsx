import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingHoldVM, WeeklySlotVM } from '@iconicedu/shared-types';

import { BookingFlow } from '@iconicedu/web/app/(app)/[orgSlug]/book/booking-flow';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { bookingApi } from '@iconicedu/web/lib/booking/booking.api';
import {
  addWeeks,
  weekStartOf,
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
          trialPriceMinor: 0,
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
    startCheckout: vi
      .fn()
      .mockResolvedValue({ url: 'https://checkout.stripe.test/hold' }),
    ...overrides,
  } as Api;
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
  await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
  await userEvent.click(screen.getByRole('button', { name: 'Find a weekly time' }));
  expect(await screen.findByText('Every Tuesday at 5:00 PM')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Choose this time' }));
  return navigate;
}

describe('BookingFlow', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    searchParams.value = new URLSearchParams();
  });

  it('lets the family choose a teacher and only searches that teacher’s times', async () => {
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
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    await waitFor(() =>
      expect(api.listTutors).toHaveBeenCalledWith({
        learnerProfileId: 'maya',
        subjectId: 'algebra',
      }),
    );
    const teachers = await screen.findByRole('group', { name: 'Teacher' });
    expect(within(teachers).getByRole('button', { name: 'Any teacher' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(teachers).getByRole('button', { name: 'Sam' }));
    await userEvent.click(screen.getByRole('button', { name: 'Find a weekly time' }));
    expect(api.searchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: 'algebra', tutorProfileId: 'tutor-1' }),
    );
  });

  it('shows available slots in a dated weekly grid', async () => {
    render(
      <BookingFlow
        orgId="org-1"
        orgSlug="iconic"
        api={fakeApi()}
        navigate={vi.fn()}
        timezone="UTC"
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    await userEvent.click(screen.getByRole('button', { name: 'Find a weekly time' }));

    const grid = await screen.findByRole('grid', {
      name: 'Available weekly times in UTC',
    });
    expect(within(grid).getByRole('columnheader', { name: /Mon Jan 4/ })).toBeTruthy();
    expect(within(grid).getByRole('columnheader', { name: /Tue Jan 5/ })).toBeTruthy();
    expect(within(grid).getByRole('rowheader', { name: '5:00 PM' })).toBeTruthy();
    expect(
      within(grid).getByRole('button', { name: 'Choose this time' }),
    ).toHaveTextContent('Sam');
  });

  it('starts on the subject chosen in Explore Classes', async () => {
    searchParams.value = new URLSearchParams('subject=algebra');
    const api = fakeApi();
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByRole('button', { name: 'Algebra' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(/Need a different subject\?/)).toBeTruthy();
  });

  it('ignores a subject in the link that is not bookable', async () => {
    searchParams.value = new URLSearchParams('subject=latin');
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={fakeApi()} timezone="UTC" />);
    expect(await screen.findByRole('button', { name: 'Algebra' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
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
    expect(screen.getByText('Charged today: $45.00')).toBeTruthy();
    expect(api.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        learnerProfileId: 'maya',
        subjectId: 'algebra',
        tutorProfileId: 'tutor-1',
        firstLessonAt: '2027-01-05T17:00:00.000Z',
        quoteVersion: 'q'.repeat(64),
      }),
    );
    await userEvent.click(pay);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/hold'),
    );
    expect(api.startCheckout).toHaveBeenCalledWith('hold-1', {
      quoteVersion: 'h'.repeat(64),
      returnPath: '/iconic/book',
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
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    const find = screen.getByRole('button', { name: 'Find a weekly time' });
    expect((find as HTMLButtonElement).disabled).toBe(true);
    const save = screen.getByRole('button', { name: 'Save grade' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.selectOptions(
      screen.getByLabelText('What grade is Maya in?'),
      'grade_6',
    );
    await userEvent.click(save);
    await waitFor(() =>
      expect(api.setLearnerGrade).toHaveBeenCalledWith('maya', 'grade_6'),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Find a weekly time' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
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

  it('lets a new guardian skip booking even if options cannot load', async () => {
    searchParams.value = new URLSearchParams('from=signup');
    const api = fakeApi({
      options: vi.fn().mockRejectedValue(new ApiHttpError(503, 'Unavailable')),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load booking options.',
    );
    expect(screen.getByRole('link', { name: 'Skip for now' })).toHaveAttribute(
      'href',
      '/iconic',
    );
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
    expect(await screen.findByText('Every Tuesday at 5:00 PM')).toBeTruthy();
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
    await userEvent.click(screen.getByRole('button', { name: 'Choose this time' }));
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
    await userEvent.click(screen.getByRole('button', { name: 'Choose this time' }));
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

  it('books a free trial as one lesson with nothing to pay', async () => {
    const trialHold = {
      ...payAfterHold,
      lessons: [{ ...slot.lessons[0]!, priceMinor: 0 }],
      payAfterTerms: {
        ...payAfterHold.payAfterTerms!,
        estimate: { ...payAfterHold.payAfterTerms!.estimate, firstBillEstimateMinor: 0 },
      },
    };
    const api = fakeApi({
      createHold: vi.fn().mockResolvedValue(trialHold),
      acceptPayAfter: vi.fn().mockResolvedValue({ ...trialHold, status: 'confirmed' }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    await userEvent.click(
      screen.getByLabelText('Book a single trial lesson first (free)'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Find a weekly time' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Choose this time' }),
    );
    expect(await screen.findByText('Trial lesson on Tue, Jan 5')).toBeTruthy();
    expect(screen.getByText('This trial lesson is free.')).toBeTruthy();
    expect(api.createHold).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'trial' }),
    );
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm booking · nothing to pay today' }),
    );
    expect(await screen.findByText('Booking confirmed')).toBeTruthy();
  });

  it('routes a subject that is not offered to Request a Class', async () => {
    const api = fakeApi({
      searchSlots: vi.fn().mockResolvedValue({ status: 'not_offered' }),
    });
    render(<BookingFlow orgId="org-1" orgSlug="iconic" api={api} timezone="UTC" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Algebra' }));
    await userEvent.click(screen.getByRole('button', { name: 'Find a weekly time' }));
    expect(
      await screen.findByText(
        /not open for booking yet\. Request it from Explore Classes/,
      ),
    ).toBeTruthy();
  });
});

describe('booking helpers', () => {
  it('labels weekly times and walks weeks from Monday', () => {
    expect(weeklyLabel('TU', '17:00')).toBe('Every Tuesday at 5:00 PM');
    expect(weekStartOf(new Date(2027, 0, 7))).toBe('2027-01-04');
    expect(addWeeks('2027-01-04', 1)).toBe('2027-01-11');
  });
});
