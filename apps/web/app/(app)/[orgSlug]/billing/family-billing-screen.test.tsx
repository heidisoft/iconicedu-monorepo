import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOPAY_CONSENT_TEXT,
  emptyLessonTallyCounts,
  type FamilyBillingAccountVM,
  type FamilyBillingSummaryVM,
  type MyLessonVM,
} from '@iconicedu/shared-types';

import { FamilyBillingScreen } from '@iconicedu/web/app/(app)/[orgSlug]/billing/family-billing-screen';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import type { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';

const { replaceMock, searchParams } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParams.value,
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

type Api = ReturnType<typeof familyBillingApi>;

function account(
  overrides: Partial<FamilyBillingAccountVM> = {},
): FamilyBillingAccountVM {
  return {
    currency: 'USD',
    availableCreditMinor: 500,
    promoCreditMinor: 0,
    reservedCreditMinor: 4500,
    totalDueMinor: 17000,
    openItems: [
      {
        kind: 'owed_lesson',
        id: 'owed-1',
        outstandingMinor: 4000,
        dueDate: '2026-12-15',
        description: 'Maya: lesson on 2026-12-15',
      },
      {
        kind: 'document',
        id: 'doc-1',
        outstandingMinor: 13000,
        dueDate: '2027-01-01',
        description: 'January 2027 top-up #1',
      },
    ],
    documents: [],
    payments: [],
    savedCard: null,
    ...overrides,
  };
}

function summary(
  overrides: Partial<FamilyBillingSummaryVM> = {},
): FamilyBillingSummaryVM {
  return {
    familyId: 'family-1',
    onlinePayments: true,
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomId: 'room-1',
        classroomTitle: 'Algebra with Sam',
        learnerName: 'Maya',
        currency: 'USD',
        paymentOption: 'lesson_credit',
        status: 'active',
      },
    ],
    accounts: [account()],
    ...overrides,
  };
}

function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    // ADR-035: only the academy currency, so the currency card stays hidden.
    billingCurrency: vi
      .fn()
      .mockResolvedValue({ currency: 'USD', options: ['USD'], blockedBy: [] }),
    myFamilies: vi.fn().mockResolvedValue({
      families: [{ familyId: 'family-1', displayName: 'Lee', canManageBilling: true }],
    }),
    summary: vi.fn().mockResolvedValue(summary()),
    document: vi.fn(),
    quote: vi.fn().mockResolvedValue({
      currency: 'USD',
      items: [],
      totalMinor: 17000,
      quoteVersion: 'a'.repeat(64),
    }),
    pay: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/pay' }),
    saveCard: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/setup' }),
    setAutopay: vi.fn(),
    removeCard: vi.fn(),
    refunds: vi.fn().mockResolvedValue({ refunds: [] }),
    requestRefund: vi.fn().mockResolvedValue({}),
    makeUps: vi.fn().mockResolvedValue([]),
    myLessons: vi.fn().mockResolvedValue({ lessons: [], until: '' }),
    introductoryGuarantee: vi.fn().mockResolvedValue({ available: false }),
    ...overrides,
  } as Api;
}

const KEY = '2027-01-10T15:00:00.000Z';

function lesson(overrides: Partial<MyLessonVM> = {}): MyLessonVM {
  return {
    role: 'family',
    enrollmentId: 'enrollment-1',
    familyId: 'family-1',
    classroomId: 'room-1',
    classroomTitle: 'Algebra with Sam',
    learnerName: 'Maya',
    tutorName: 'Sam',
    subject: 'Math',
    scheduleId: 'schedule-1',
    occurrenceKey: KEY,
    startAt: KEY,
    endAt: '2027-01-10T16:00:00.000Z',
    moved: false,
    canReschedule: true,
    canCancel: true,
    ...overrides,
  };
}

const noTally = async ({ from, to }: { from: string; to: string }) => ({
  from,
  to,
  classrooms: [],
  total: emptyLessonTallyCounts(),
});

function renderScreen(api: Api, navigate = vi.fn()) {
  render(
    <FamilyBillingScreen
      orgId="org-1"
      orgSlug="iconic"
      api={api}
      navigate={navigate}
      loadTally={noTally}
    />,
  );
  return navigate;
}

describe('FamilyBillingScreen', () => {
  it('ends a class after its free lesson only once the guardian confirms', async () => {
    const useIntroductoryGuarantee = vi
      .fn()
      .mockResolvedValue({ refundMinor: 4500, currency: 'USD', refundRequested: true });
    const api = fakeApi({
      introductoryGuarantee: vi.fn().mockResolvedValue({
        available: true,
        availableUntil: '2027-01-12T17:00:00.000Z',
        refundMinor: 4500,
        currency: 'USD',
      }),
      useIntroductoryGuarantee,
    });
    render(
      <FamilyBillingScreen
        orgId="org-1"
        orgSlug="iconic"
        api={api}
        loadTally={noTally}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'End this class' }));
    expect(screen.getByText(/asks the academy to refund \$45\.00/)).toBeInTheDocument();
    expect(useIntroductoryGuarantee).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, end this class' }));
    expect(
      await screen.findByText(/Your \$45\.00 refund request was sent/),
    ).toBeInTheDocument();
    expect(useIntroductoryGuarantee).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.any(String),
    );
  });

  it('lists upcoming lessons by day with Reschedule and Cancel', async () => {
    const api = fakeApi({
      myLessons: vi.fn().mockResolvedValue({
        lessons: [
          lesson(),
          lesson({ familyId: 'other-family', classroomTitle: 'Not this family' }),
          lesson({ role: 'tutor', classroomTitle: 'Taught by me' }),
          lesson({
            occurrenceKey: '2027-01-17T15:00:00.000Z',
            startAt: '2027-01-18T15:00:00.000Z',
            endAt: '2027-01-18T16:00:00.000Z',
            moved: true,
            canReschedule: false,
          }),
        ],
        until: '2027-03-01T00:00:00.000Z',
      }),
    });
    renderScreen(api);
    const card = await screen.findByRole('region', { name: 'Upcoming lessons' });
    expect(
      await within(card).findAllByRole('group', { name: 'Change Algebra with Sam' }),
    ).toHaveLength(2);
    expect(within(card).queryByText('Not this family')).not.toBeInTheDocument();
    expect(within(card).queryByText('Taught by me')).not.toBeInTheDocument();
    expect(within(card).getByText('Moved')).toBeInTheDocument();
    expect(within(card).getAllByText('Maya · with Sam')).toHaveLength(2);
    const [, moved] = within(card).getAllByRole('button', { name: 'Reschedule' });
    expect(moved).toBeDisabled();
    expect(within(card).getByRole('link', { name: 'Calendar' })).toHaveAttribute(
      'href',
      '/iconic/class-schedule',
    );
  });

  it('moves a lesson only after the guardian confirms the replacement time', async () => {
    const startAt = '2027-01-11T16:00:00.000Z';
    const api = fakeApi({
      myLessons: vi.fn().mockResolvedValue({ lessons: [lesson()], until: '' }),
      rescheduleOptions: vi
        .fn()
        .mockResolvedValue([{ startAt, endAt: '2027-01-11T17:00:00.000Z' }]),
      previewMove: vi
        .fn()
        .mockResolvedValue({ allowed: true, usesAllowance: false, cutoffAt: '' }),
      confirmReschedule: vi.fn().mockResolvedValue({}),
    });
    renderScreen(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Reschedule' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      await within(dialog).findByRole('button', { name: formatLessonMoment(startAt) }),
    );
    expect(api.confirmReschedule).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm new time' }),
    );
    expect(await screen.findByText('Lesson rescheduled.')).toBeTruthy();
    expect(api.confirmReschedule).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.objectContaining({ occurrenceKey: KEY, startAt }),
    );
  });

  it.each([
    [{ allowed: true, usesAllowance: true }, /uses one of this month’s free/, true],
    [{ allowed: false, usesAllowance: false }, /too late to move this lesson/, false],
  ])(
    'explains a late move before any time is picked (ADR-020)',
    async (preview, text, offered) => {
      const startAt = '2027-01-11T16:00:00.000Z';
      const api = fakeApi({
        myLessons: vi.fn().mockResolvedValue({ lessons: [lesson()], until: '' }),
        rescheduleOptions: vi
          .fn()
          .mockResolvedValue([{ startAt, endAt: '2027-01-11T17:00:00.000Z' }]),
        previewMove: vi.fn().mockResolvedValue({ ...preview, cutoffAt: KEY }),
        confirmReschedule: vi.fn().mockResolvedValue({}),
      });
      renderScreen(api);
      await userEvent.click(await screen.findByRole('button', { name: 'Reschedule' }));
      const dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByText(text)).toBeInTheDocument();
      const time = within(dialog).queryByRole('button', {
        name: formatLessonMoment(startAt),
      });
      if (!offered) {
        expect(time).not.toBeInTheDocument();
        expect(
          within(dialog).getByRole('button', { name: 'Confirm new time' }),
        ).toBeDisabled();
        return;
      }
      await userEvent.click(time!);
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Confirm new time' }),
      );
      expect(api.confirmReschedule).toHaveBeenCalledWith(
        'family-1',
        'enrollment-1',
        expect.objectContaining({ startAt, expectedUsesAllowance: true }),
      );
    },
  );

  it('shows the new balance after a cancel returns credit (#366)', async () => {
    const balance = (availableCreditMinor: number) =>
      summary({ accounts: [account({ availableCreditMinor, promoCreditMinor: 0 })] });
    const api = fakeApi({
      summary: vi
        .fn()
        .mockResolvedValueOnce(balance(1_000))
        .mockResolvedValue(balance(5_500)),
      myLessons: vi.fn().mockResolvedValue({ lessons: [lesson()], until: '' }),
      previewSkip: vi.fn().mockResolvedValue({
        billable: false,
        coveredByAllowance: false,
        makeUpBy: null,
        estimatedCreditReturnMinor: 4500,
        currency: 'USD',
      }),
      confirmSkip: vi
        .fn()
        .mockResolvedValue({ billingStatus: 'not_billable', creditReturnedMinor: 4500 }),
    });
    renderScreen(api);
    expect(await screen.findByText('$10.00')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Cancel lesson' }),
    );
    expect(await screen.findByText('$55.00')).toBeInTheDocument();
    expect(screen.getByText('$45.00 returned to your credit.')).toBeInTheDocument();
  });

  it('says a forgiven late cancel is free and lets the family rebook it (#370)', async () => {
    const startAt = '2027-01-18T16:00:00.000Z';
    const makeUp = {
      occurrenceKey: KEY,
      startAt: KEY,
      endAt: '2027-01-10T16:00:00.000Z',
      makeUpBy: '2027-01-24',
    };
    const api = fakeApi({
      myLessons: vi
        .fn()
        .mockResolvedValueOnce({ lessons: [lesson()], until: '' })
        .mockResolvedValue({ lessons: [], until: '' }),
      makeUps: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([makeUp])
        .mockResolvedValue([]),
      previewSkip: vi.fn().mockResolvedValue({
        billable: false,
        coveredByAllowance: true,
        makeUpBy: '2027-01-24',
        estimatedCreditReturnMinor: 4000,
        currency: 'USD',
      }),
      confirmSkip: vi.fn().mockResolvedValue({ billingStatus: 'not_billable' }),
      rescheduleOptions: vi
        .fn()
        .mockResolvedValue([{ startAt, endAt: '2027-01-18T17:00:00.000Z' }]),
      confirmReschedule: vi.fn().mockResolvedValue({}),
    });
    renderScreen(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    let dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(/this one is on us.*make-up time until Jan 24/),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel lesson' }));
    expect(await screen.findByText(/If you don’t, nothing is charged/)).toBeTruthy();
    expect(api.confirmSkip).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.objectContaining({ expectedUsesAllowance: true }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Choose a make-up time' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.click(
      await within(dialog).findByRole('button', { name: formatLessonMoment(startAt) }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm new time' }),
    );
    expect(await screen.findByText('Lesson rescheduled.')).toBeTruthy();
    expect(api.confirmReschedule).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.objectContaining({
        occurrenceKey: KEY,
        startAt,
        expectedUsesAllowance: false,
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Choose a make-up time' }),
      ).not.toBeInTheDocument(),
    );
  });

  it.each([true, false])(
    'shows the cancel consequence and posted credit (billable: %s)',
    async (billable) => {
      const api = fakeApi({
        myLessons: vi.fn().mockResolvedValue({ lessons: [lesson()], until: '' }),
        previewSkip: vi.fn().mockResolvedValue({
          billable,
          estimatedCreditReturnMinor: 4000,
          currency: 'USD',
        }),
        confirmSkip: vi.fn().mockResolvedValue({
          billingStatus: 'settled',
          creditReturnedMinor: billable ? 0 : 4500,
        }),
      });
      renderScreen(api);
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      const dialog = await screen.findByRole('dialog');
      expect(
        await within(dialog).findByText(
          billable
            ? 'This lesson will still be charged.'
            : 'Estimated credit returned: $40.00.',
        ),
      ).toBeTruthy();
      expect(api.confirmSkip).not.toHaveBeenCalled();
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Cancel lesson' }),
      );
      expect(
        await screen.findByText(
          billable ? 'Lesson cancelled.' : '$45.00 returned to your credit.',
        ),
      ).toBeTruthy();
      expect(api.confirmSkip).toHaveBeenCalledWith(
        'family-1',
        'enrollment-1',
        expect.objectContaining({
          occurrenceKey: KEY,
          expectedBillable: billable,
        }),
      );
    },
  );

  beforeEach(() => {
    replaceMock.mockReset();
    searchParams.value = new URLSearchParams();
  });

  it('labels paid and promotional credit', async () => {
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(
        summary({
          accounts: [account({ availableCreditMinor: 5_000, promoCreditMinor: 4_000 })],
          classrooms: [
            {
              ...summary().classrooms[0]!,
              lessonPriceMinor: 4_500,
            },
          ],
        }),
      ),
    });

    renderScreen(api);

    expect(
      await screen.findByText(
        'About 2 lessons at your current average scheduled rate. Actual lesson prices may differ.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Paid credit: $50.00 · refundable while unused and available'),
    ).toBeTruthy();
    expect(screen.getByText('Promotional credit: $40.00 · not refundable')).toBeTruthy();
    expect(screen.getByText('Never expires.')).toBeInTheDocument();
    // The link leads to the refund form on the same page.
    const link = screen.getByRole('link', { name: 'Request a refund' });
    expect(document.querySelector(link.getAttribute('href')!)).toBe(
      screen.getByLabelText('Amount'),
    );
  });

  it('shows what is due, credit and the next payment date, and pays all due through Stripe', async () => {
    const api = fakeApi();
    const navigate = renderScreen(api);

    expect(await screen.findByText('$170.00')).toBeTruthy();
    expect(screen.getByText('$5.00')).toBeTruthy();
    expect(screen.getByText('$45.00 set aside for booked lessons')).toBeTruthy();
    expect(screen.getByText('Dec 15, 2026')).toBeTruthy();
    expect(screen.getByText('Algebra with Sam')).toBeTruthy();
    // Lesson-credit families are told why they keep a month of credit.
    expect(screen.getByText('Why you keep a month of credit')).toBeTruthy();
    expect(
      screen.getByText(/If you add weekly classes, the next top-up grows/),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: /Pay all due/ }));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/pay'),
    );
    expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { payAll: true });
    expect(api.pay).toHaveBeenCalledWith('family-1', {
      currency: 'USD',
      selection: { payAll: true },
      quoteVersion: 'a'.repeat(64),
      returnPath: '/iconic/billing',
      ui: 'in_page',
    });
  });

  it('pays a single item from the breakdown', async () => {
    const api = fakeApi();
    renderScreen(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Show breakdown' }));
    expect(screen.getByText('Maya: lesson on 2026-12-15')).toBeTruthy();
    // Owed lessons are always included, so only documents get their own Pay button.
    const payButtons = screen.getAllByRole('button', { name: 'Pay' });
    expect(payButtons).toHaveLength(1);
    await userEvent.click(payButtons[0]!);
    await waitFor(() =>
      expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { itemIds: ['doc-1'] }),
    );
  });

  it('tells a guardian without billing permission who manages it', async () => {
    renderScreen(
      fakeApi({
        myFamilies: vi.fn().mockResolvedValue({
          families: [
            { familyId: 'family-1', displayName: 'Lee', canManageBilling: false },
          ],
        }),
      }),
    );
    expect(
      await screen.findByText('Billing is managed by another guardian in your family.'),
    ).toBeTruthy();
    // Skipping and moving lessons changes billing, so it is theirs too (#366).
    expect(
      screen.queryByRole('region', { name: 'Upcoming lessons' }),
    ).not.toBeInTheDocument();
  });

  it('turns on autopay only after the guardian accepts the consent', async () => {
    const withCard = summary({
      accounts: [
        account({
          savedCard: {
            id: 'card-1',
            brand: 'visa',
            last4: '4242',
            expMonth: 4,
            expYear: 2030,
            autopay: false,
            autopayPaused: false,
          },
        }),
      ],
    });
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(withCard),
      setAutopay: vi.fn().mockResolvedValue(withCard),
    });
    renderScreen(api);
    await userEvent.click(
      await screen.findByRole('switch', { name: 'Autopay for bills' }),
    );
    const turnOn = screen.getByRole('button', { name: 'Turn on autopay' });
    expect(screen.getByText('VISA ending 4242 · expires 04/2030')).toBeTruthy();
    expect((turnOn as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(turnOn);
    await waitFor(() =>
      expect(api.setAutopay).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        enabled: true,
        consentText: AUTOPAY_CONSENT_TEXT,
      }),
    );
  });

  it('requests a refund of no more than the paid credit available', async () => {
    const api = fakeApi();
    renderScreen(api);
    const amount = await screen.findByLabelText('Amount');
    const submit = screen.getByRole('button', { name: 'Request refund' });
    await userEvent.type(amount, '6');
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.clear(amount);
    await userEvent.type(amount, '5');
    await userEvent.click(submit);
    await waitFor(() =>
      expect(api.requestRefund).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        amountMinor: 500,
        reason: undefined,
      }),
    );
  });

  it('shows an empty state when booking is off for the organization', async () => {
    renderScreen(
      fakeApi({
        myFamilies: vi.fn().mockRejectedValue(new ApiHttpError(404, 'Not found')),
      }),
    );
    expect(await screen.findByText(/There is nothing to bill yet/)).toBeTruthy();
  });

  it('clears the Stripe return marker after a payment', async () => {
    searchParams.value = new URLSearchParams('payment=success');
    renderScreen(fakeApi());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/iconic/billing'));
  });

  it('opens on the family and items from a notice, preselected for payment (TASK-025)', async () => {
    searchParams.value = new URLSearchParams('family=family-2&items=doc-1');
    const api = fakeApi({
      myFamilies: vi.fn().mockResolvedValue({
        families: [
          { familyId: 'family-1', displayName: 'Lee', canManageBilling: true },
          { familyId: 'family-2', displayName: 'Park', canManageBilling: true },
        ],
      }),
    });
    const navigate = renderScreen(api);

    const pay = await screen.findByRole('button', {
      name: 'Pay the items from your notice · $130.00',
    });
    expect(api.summary).toHaveBeenCalledWith('family-2');
    // The breakdown is open, with the notice's item marked.
    expect(
      screen.getByText('January 2027 top-up #1').closest('li')?.dataset.preselected,
    ).toBe('true');
    await userEvent.click(pay);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(api.quote).toHaveBeenCalledWith('family-2', 'USD', { itemIds: ['doc-1'] });
  });

  it('highlights the classroom it was opened from and shows what it costs (TASK-022)', async () => {
    searchParams.value = new URLSearchParams('family=family-1&classroom=room-1');
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(
        summary({
          classrooms: [
            {
              enrollmentId: 'enrollment-1',
              classroomId: 'room-1',
              classroomTitle: 'Algebra with Sam',
              learnerName: 'Maya',
              currency: 'USD',
              paymentOption: 'lesson_credit',
              status: 'active',
              lessonPriceMinor: 4500,
              reservedCreditMinor: 4500,
              openMinor: 13000,
              openDocumentIds: ['doc-1'],
            },
          ],
        }),
      ),
    });
    renderScreen(api);

    const card = (await screen.findByText('Algebra with Sam')).parentElement!;
    expect(card.getAttribute('aria-current')).toBe('true');
    expect(
      screen.getByText(
        'Lesson credit · $45.00 a lesson · $45.00 set aside · $130.00 on open bills',
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Pay for this classroom' }));
    await waitFor(() =>
      expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { itemIds: ['doc-1'] }),
    );
  });
});
