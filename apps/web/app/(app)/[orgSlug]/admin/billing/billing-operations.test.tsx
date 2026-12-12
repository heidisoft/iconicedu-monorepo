import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { BillingStaffOps } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { ActivationPanel } from './activation-panel';
import { BillingOperations } from './billing-operations';
import { DocumentsPanel } from './documents-panel';
import { EnrollmentToolsPanel } from './enrollment-tools-panel';
import { RefundsPanel } from './refunds-panel';
import { ReviewPanel } from './review-panel';
import { StaffBookingPanel } from './staff-booking-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeOps(overrides: Partial<Record<keyof BillingOperationsApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof BillingOperationsApi] = vi.fn();
      return target[key as keyof BillingOperationsApi];
    },
  }) as unknown as BillingOperationsApi & Record<string, ReturnType<typeof vi.fn>>;
}

const reviewItem = (documentId: string, flags: string[]) => ({
  documentId,
  familyId: 'family-a',
  familyName: 'Rivera family',
  kind: 'lessons_bill',
  periodMonth: '2026-11',
  currency: 'USD',
  subtotalMinor: 9000,
  flags,
  autoSendOn: '2026-12-04',
});

beforeEach(() => vi.clearAllMocks());

it('opens only the selected section, and the overview for an unknown one', async () => {
  const documents = vi.fn().mockResolvedValue({ documents: [] });
  const overview = vi.fn().mockResolvedValue(null);
  const api = { documents, overview } as unknown as BillingStaffOps;
  const { rerender } = render(
    <BillingOperations orgId="org-a" api={api} section="documents" />,
  );

  await waitFor(() => expect(documents).toHaveBeenCalledTimes(1));
  expect(overview).not.toHaveBeenCalled();

  rerender(<BillingOperations orgId="org-a" api={api} section="unknown" />);
  await waitFor(() => expect(overview).toHaveBeenCalledTimes(1));
});

it('records an issued bill as paid using its current quote and the external reference', async () => {
  const ops = fakeOps({
    documents: vi
      .fn()
      .mockResolvedValueOnce({
        documents: [
          {
            id: 'doc-a',
            familyId: 'family-a',
            kind: 'lessons_bill',
            status: 'issued',
            familyName: 'Rivera family',
            currency: 'USD',
            outstandingMinor: 9000,
            totalDueMinor: 9000,
            periodMonth: '2026-11',
            number: 1,
          },
        ],
      })
      .mockResolvedValue({ documents: [] }),
    quoteDocumentPayment: vi.fn().mockResolvedValue({
      items: [{ id: 'doc-a' }],
      totalMinor: 9000,
      quoteVersion: 'version-a',
    }),
    recordDocumentPayment: vi.fn().mockResolvedValue({}),
  });
  const user = userEvent.setup();
  render(<DocumentsPanel ops={ops} />);
  await user.click(await screen.findByRole('button', { name: 'Mark payment received…' }));
  await user.type(
    screen.getByLabelText('External transaction reference'),
    'TRANSFER-101',
  );
  await user.click(screen.getByRole('button', { name: 'Record $90.00 received' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Payment received and recorded.',
  );
  expect(ops.recordDocumentPayment).toHaveBeenCalledWith('family-a', {
    documentId: 'doc-a',
    currency: 'USD',
    quoteVersion: 'version-a',
    amountMinor: 9000,
    externalReference: 'TRANSFER-101',
  });
});

it('approves unflagged drafts and shows why flagged ones wait', async () => {
  const ops = fakeOps({
    review: vi
      .fn()
      .mockResolvedValueOnce({
        reviewDays: 3,
        items: [reviewItem('doc-a', []), reviewItem('doc-b', ['large_change'])],
      })
      .mockResolvedValue({
        reviewDays: 3,
        items: [reviewItem('doc-b', ['large_change'])],
      }),
    approveUnflagged: vi.fn().mockResolvedValue({ issued: 1, skipped: 0 }),
  });
  const user = userEvent.setup();
  render(<ReviewPanel ops={ops} />);
  expect(await screen.findByText('Much larger than last month')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Approve 1 unflagged' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Issued 1 bill(s).');
  expect(ops.approveUnflagged).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Approve 0 unflagged' })).toBeDisabled(),
  );
});

it('declines a refund with a reason and records a manual payout', async () => {
  const refund = {
    id: 'refund-a',
    status: 'requested',
    origin: 'family',
    amountMinor: 4500,
    currency: 'USD',
    requestReason: 'Moving away',
    decisionReason: null,
    createdAt: '2026-12-01T00:00:00Z',
    decidedAt: null,
    sendBy: null,
    completedAt: null,
    overdue: false,
    portions: [],
  };
  const approved = {
    ...refund,
    id: 'refund-b',
    status: 'approved',
    portions: [
      {
        id: 'portion-a',
        method: 'stripe',
        paymentIntentId: 'pi_1',
        providerRefundId: null,
        failureReason: 'charge_disputed',
        manualReference: null,
        amountMinor: 4500,
        status: 'manual_payout_required',
        sentAt: null,
      },
    ],
  };
  const ops = fakeOps({
    refunds: vi.fn().mockResolvedValue({ refunds: [refund, approved] }),
    rejectRefund: vi.fn().mockResolvedValue({}),
    recordManualPayout: vi.fn().mockResolvedValue({}),
  });
  const user = userEvent.setup();
  render(<RefundsPanel ops={ops} />);
  await user.click(await screen.findByRole('button', { name: 'Decline…' }));
  await user.type(screen.getByLabelText('Reason for declining'), 'Credit already used');
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  expect(ops.rejectRefund).toHaveBeenCalledWith('refund-a', 'Credit already used');

  await user.type(screen.getByLabelText('Payout reference'), 'BANK-77');
  await user.click(screen.getByRole('button', { name: 'Record payout' }));
  expect(ops.recordManualPayout).toHaveBeenCalledWith('portion-a', 'BANK-77');
});

it('blocks activation until staff confirm the legacy collection is closed', async () => {
  const ops = fakeOps({
    activationDryRun: vi.fn().mockResolvedValue({
      generatedAt: '2026-12-06T00:00:00Z',
      truncated: false,
      summary: { classrooms: 1, ready: 1 },
      manualChecks: ['Confirm each family has no open legacy payment link.'],
      classrooms: [
        {
          learningSpaceId: 'space-a',
          title: 'Maths with Sam',
          learnerProfileId: 'learner-a',
          tutorProfileId: 'tutor-a',
          subjectId: 'subject-a',
          billingFamilyIds: ['family-a'],
          currency: 'USD',
          paymentOption: 'lesson_credit',
          proposedBillingStartDate: '2027-01-01',
          lessonMinutes: 60,
          lessonPrice: { familyPriceMinor: 4500, tutorPayMinor: 3000 },
          issues: [],
          ready: true,
        },
      ],
    }),
    activateClassroom: vi.fn().mockResolvedValue({
      enrollmentId: 'enrollment-a',
      learningSpaceId: 'space-a',
      paymentOption: 'lesson_credit',
      billingStartDate: '2027-01-01',
      openingCreditMinor: 2500,
    }),
  });
  const user = userEvent.setup();
  render(<ActivationPanel ops={ops} />);
  await user.click(await screen.findByRole('button', { name: 'Activate…' }));
  await user.type(screen.getByLabelText(/Unused legacy credit/), '25');
  await user.type(screen.getByLabelText('Legacy reference'), 'OLD-9');
  await user.type(screen.getByLabelText('Reason'), 'Moving to monthly billing');
  await user.click(screen.getByRole('button', { name: 'Start monthly billing' }));
  // The browser refuses the form until the box is ticked.
  expect(ops.activateClassroom).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText(/legacy payment link and balance are closed/));
  await user.click(screen.getByRole('button', { name: 'Start monthly billing' }));
  expect(ops.activateClassroom).toHaveBeenCalledWith(
    'space-a',
    expect.objectContaining({
      billingFamilyId: 'family-a',
      paymentOption: 'lesson_credit',
      billingStartDate: '2027-01-01',
      openingCreditMinor: 2500,
      openingCreditReference: 'OLD-9',
      legacyCollectionClosed: true,
    }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Monthly billing starts 2027-01-01',
  );
});

it('shows why a payment option switch is refused', async () => {
  const ops = fakeOps({
    previewSwitch: vi.fn().mockResolvedValue({
      enrollmentId: 'enrollment-a',
      classroomTitle: 'Maths',
      familyId: 'family-a',
      currency: 'USD',
      fromOption: 'pay_after',
      toOption: 'pay_after',
      effectiveFrom: '2026-12-07',
      releasedCreditMinor: 0,
      releasedLessonCount: 0,
      needsPayAfterConsent: false,
      refusal: 'no_change',
      history: [],
    }),
  });
  const user = userEvent.setup();
  render(<EnrollmentToolsPanel ops={ops} />);
  const switchSection = screen.getByRole('heading', {
    name: 'Switch payment option',
  }).parentElement!;
  await user.type(within(switchSection).getByLabelText('Enrollment'), 'enrollment-a');
  await user.click(within(switchSection).getByRole('button', { name: 'Preview switch' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('already uses this option');
  expect(
    screen.queryByRole('button', { name: 'Confirm switch' }),
  ).not.toBeInTheDocument();
});

it('holds a time for a family and sends them the payment link', async () => {
  const slot = {
    tutor: { profileId: 'tutor-a', displayName: 'Sam' },
    weekday: 'MO',
    tutorLocalTime: '17:00',
    tutorTimezone: 'UTC',
    displayWeekday: 'MO',
    displayLocalTime: '17:00',
    displayTimeVaries: false,
    durationMinutes: 60,
    currency: 'USD',
    paymentOption: 'lesson_credit',
    firstLessonPriceMinor: 4500,
    lessons: [
      {
        startAt: '2026-12-07T17:00:00Z',
        endAt: '2026-12-07T18:00:00Z',
        billingDate: '2026-12-07',
        priceMinor: 4500,
      },
    ],
    skippedForClosure: [],
    quoteVersion: 'q'.repeat(64),
  };
  const hold = {
    holdId: 'hold-a',
    status: 'held',
    expiresAt: '2026-12-08T17:00:00Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    quoteVersion: slot.quoteVersion,
    lessons: slot.lessons,
    firstPurchaseOptions: [],
    selectedFirstPurchase: null,
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
  };
  const ops = fakeOps({
    searchSlotsForFamily: vi.fn().mockResolvedValue({
      status: 'ready',
      weekStart: '2026-12-07',
      displayTimezone: 'UTC',
      slots: [slot],
      nextTutorCursor: null,
    }),
    holdForFamily: vi.fn().mockResolvedValue(hold),
    sendPaymentRequest: vi
      .fn()
      .mockRejectedValueOnce(
        new ApiHttpError(409, 'The family has no guardian who can pay.'),
      ),
  });
  const user = userEvent.setup();
  render(<StaffBookingPanel ops={ops} />);
  await user.type(screen.getByLabelText('Family'), 'family-a');
  await user.type(screen.getByLabelText('Learner'), 'learner-a');
  await user.type(screen.getByLabelText('Subject'), 'subject-a');
  await user.click(screen.getByRole('button', { name: 'Find times' }));
  await user.click(await screen.findByRole('button', { name: 'Hold' }));
  expect(ops.holdForFamily).toHaveBeenCalledWith(
    expect.objectContaining({
      billingFamilyId: 'family-a',
      learnerProfileId: 'learner-a',
      subjectId: 'subject-a',
      tutorProfileId: 'tutor-a',
      firstLessonAt: '2026-12-07T17:00:00Z',
      quoteVersion: slot.quoteVersion,
      operationKey: expect.stringMatching(/^staff-hold:/),
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Send payment link to the family' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The family has no guardian who can pay.',
  );
});

it("books a family from their credit when it covers today's lessons", async () => {
  const lesson = {
    startAt: '2026-12-07T17:00:00Z',
    endAt: '2026-12-07T18:00:00Z',
    billingDate: '2026-12-07',
    priceMinor: 4500,
  };
  const slot = {
    tutor: { profileId: 'tutor-a', displayName: 'Sam' },
    weekday: 'MO',
    tutorLocalTime: '17:00',
    tutorTimezone: 'UTC',
    displayWeekday: 'MO',
    displayLocalTime: '17:00',
    displayTimeVaries: false,
    durationMinutes: 60,
    currency: 'USD',
    paymentOption: 'lesson_credit',
    firstLessonPriceMinor: 4500,
    lessons: [lesson],
    skippedForClosure: [],
    quoteVersion: 'q'.repeat(64),
  };
  const hold = {
    holdId: 'hold-b',
    status: 'held',
    expiresAt: '2026-12-08T17:00:00Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    quoteVersion: slot.quoteVersion,
    lessons: [lesson],
    firstPurchaseOptions: [
      {
        option: 'rest_of_month',
        lessonCount: 1,
        lessonsMinor: 4500,
        availableCreditAppliedMinor: 4500,
        chargeTodayMinor: 0,
        isDefault: true,
      },
    ],
    selectedFirstPurchase: 'rest_of_month',
    payAfterEstimate: null,
    payAfterTerms: null,
    enrollmentId: null,
    classroom: null,
  };
  const ops = fakeOps({
    searchSlotsForFamily: vi.fn().mockResolvedValue({
      status: 'ready',
      weekStart: '2026-12-07',
      displayTimezone: 'UTC',
      slots: [slot],
      nextTutorCursor: null,
    }),
    holdForFamily: vi.fn().mockResolvedValue(hold),
    confirmWithCreditForFamily: vi.fn().mockResolvedValue({
      ...hold,
      status: 'confirmed',
      enrollmentId: 'enrollment-b',
      classroom: { status: 'ready', classroomId: 'space-b', channelId: 'channel-b' },
    }),
  });
  const user = userEvent.setup();
  render(<StaffBookingPanel ops={ops} />);
  await user.type(screen.getByLabelText('Family'), 'family-a');
  await user.type(screen.getByLabelText('Learner'), 'learner-a');
  await user.type(screen.getByLabelText('Subject'), 'subject-a');
  await user.click(screen.getByRole('button', { name: 'Find times' }));
  await user.click(await screen.findByRole('button', { name: 'Hold' }));

  expect(await screen.findByText(/Nothing to pay today/)).toHaveTextContent('$45.00');
  expect(
    screen.queryByRole('button', { name: 'Send payment link to the family' }),
  ).toBeNull();
  await user.type(screen.getByLabelText('Paying guardian'), 'guardian-a');
  await user.click(screen.getByRole('button', { name: "Book from the family's credit" }));

  expect(ops.confirmWithCreditForFamily).toHaveBeenCalledWith('hold-b', {
    payingGuardianAccountId: 'guardian-a',
  });
  expect(await screen.findByText(/classroom is ready/)).toBeTruthy();
  expect(ops.sendPaymentRequest).not.toHaveBeenCalled();
});

it('passes the caller’s billing permissions to the section, hiding what they may not do', async () => {
  const VIEW_ONLY = {
    view: true,
    operate: false,
    refund: false,
    close: false,
    settings: false,
  };
  const documents = {
    documents: [
      {
        id: 'doc-a',
        familyId: 'family-a',
        kind: 'lessons_bill',
        status: 'issued',
        familyName: 'Rivera family',
        currency: 'USD',
        outstandingMinor: 9000,
        totalDueMinor: 9000,
        periodMonth: '2026-11',
        number: 1,
      },
    ],
  };
  const api = fakeOps({ documents: vi.fn().mockResolvedValue(documents) });
  const { unmount } = render(
    <BillingOperations
      orgId="org-a"
      api={api as unknown as BillingStaffOps}
      section="documents"
      actions={VIEW_ONLY}
    />,
  );
  expect(await screen.findByText(/Rivera family/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Mark payment received…' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Run monthly billing now' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Void/ })).toBeNull();
  unmount();

  // Day-to-day billing records payments; running and voiding bills is month end.
  render(
    <BillingOperations
      orgId="org-a"
      api={api as unknown as BillingStaffOps}
      section="documents"
      actions={{ ...VIEW_ONLY, operate: true }}
    />,
  );
  expect(
    await screen.findByRole('button', { name: 'Mark payment received…' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Run monthly billing now' })).toBeNull();
});
