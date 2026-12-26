import type {
  BillingLookupsVM,
  ApplyEnrollmentChangePayload,
  CancelLessonPayload,
  CorrectAttendancePayload,
  EnrollmentChangeInput,
  EnrollmentChangePreviewVM,
  EnrollmentChangeResultVM,
  LessonAdjustmentsVM,
  LessonChangeResultVM,
  ScheduleMakeUpPayload,
  ExtraLessonOptionsVM,
  ExtraLessonResultVM,
  StaffBookExtraLessonPayload,
  ActivateClassroomPayload,
  BillingDocumentDetailVM,
  BillingDocumentStatus,
  BillingDocumentsVM,
  BookingCheckoutExceptionsVM,
  BookingHoldVM,
  WeeklySlotVM,
  ClassroomActivationDryRunVM,
  ClassroomActivationResultVM,
  FamilyPaymentExceptionsVM,
  FamilyPaymentQuoteVM,
  MonthEndReviewVM,
  PaymentOptionSwitchPreviewVM,
  ReconciliationOverviewVM,
  RecordExternalFamilyPaymentPayload,
  StaffRefundRequestsVM,
  StaffRefundRequestVM,
  SwitchPaymentOptionPayload,
  TutoringPaymentOption,
  WeeklySlotSearchVM,
} from '@iconicedu/shared-types';
import type {
  PastDueOverviewVM,
  RecordPastDueDecisionPayload,
  EnforcePastDueDecisionPayload,
  EnforcePastDueDecisionResultVM,
} from '@iconicedu/shared-types';
import { legacyPaymentsApi } from './legacy-payments.api';

type QueryParams = Record<string, string | number | boolean | null | undefined>;

type ApiClient = {
  get<T>(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
};

const NO_STORE = { cache: 'no-store' as const };
const id = encodeURIComponent;

export interface StaffHoldInput {
  operationKey: string;
  billingFamilyId: string;
  learnerProfileId: string;
  subjectId: string;
  tutorProfileId: string;
  firstLessonAt: string;
  quoteVersion: string;
  recurrenceWeekday: WeeklySlotVM['recurrenceWeekday'];
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
}

/**
 * Typed calls for the staff Billing operations screen: month-end review,
 * bills and top-ups, refunds, payment exceptions, provider reconciliation,
 * classroom activation, enrollment tools and staff-assisted booking.
 * Every route checks billing permission in apps/api.
 */
export function billingOperationsApi(api: ApiClient, orgId: string) {
  const billing = `/billing/${id(orgId)}`;
  const admin = `/booking/${id(orgId)}/admin`;
  return {
    /** Names behind the IDs these forms ask for (families, subjects, tutors…). */
    lookups: () => api.get<BillingLookupsVM>(`${billing}/lookups`, {}, NO_STORE),
    review: () => api.get<MonthEndReviewVM>(`${billing}/documents/review`, {}, NO_STORE),
    approveUnflagged: () =>
      api.post<{ issued: number; skipped: number }>(
        `${billing}/documents/review/approve-unflagged`,
        {},
      ),
    documents: (status?: BillingDocumentStatus) =>
      api.get<BillingDocumentsVM>(`${billing}/documents`, { status }, NO_STORE),
    quoteDocumentPayment: (familyId: string, documentId: string, currency: string) =>
      api.post<FamilyPaymentQuoteVM>(
        `${billing}/documents/families/${id(familyId)}/quote`,
        {
          currency,
          itemIds: [documentId],
        },
      ),
    recordDocumentPayment: (
      familyId: string,
      input: Omit<RecordExternalFamilyPaymentPayload, 'selection'> & {
        documentId: string;
      },
    ) => {
      const { documentId, ...payment } = input;
      return api.post<unknown>(`${billing}/documents/families/${id(familyId)}/payments`, {
        ...payment,
        itemIds: [documentId],
      });
    },
    issueDrafts: (documentIds: string[]) =>
      api.post<{ issued: number; skipped: number }>(`${billing}/documents/issue`, {
        documentIds,
      }),
    runBilling: () => api.post<unknown>(`${billing}/documents/run`, {}),
    voidDocument: (documentId: string, reason: string) =>
      api.post<BillingDocumentDetailVM>(`${billing}/documents/${id(documentId)}/void`, {
        reason,
      }),

    refunds: (status?: StaffRefundRequestVM['status']) =>
      api.get<StaffRefundRequestsVM>(`${billing}/refunds`, { status }, NO_STORE),
    approveRefund: (requestId: string, reason?: string) =>
      api.post<unknown>(`${billing}/refunds/${id(requestId)}/approve`, { reason }),
    rejectRefund: (requestId: string, reason: string) =>
      api.post<unknown>(`${billing}/refunds/${id(requestId)}/reject`, { reason }),
    recordManualPayout: (portionId: string, reference: string) =>
      api.post<unknown>(`${billing}/refunds/portions/${id(portionId)}/manual-payout`, {
        reference,
      }),

    paymentExceptions: () =>
      api.get<FamilyPaymentExceptionsVM>(
        `${billing}/family-payments/exceptions`,
        {},
        NO_STORE,
      ),
    retrySettlement: (paymentId: string) =>
      api.post<unknown>(`${billing}/family-payments/${id(paymentId)}/settle`, {}),
    reconcilePayment: (paymentId: string, note: string) =>
      api.post<unknown>(`${billing}/family-payments/${id(paymentId)}/reconcile`, {
        note,
      }),
    checkoutExceptions: () =>
      api.get<BookingCheckoutExceptionsVM>(`${admin}/checkouts/exceptions`, {}, NO_STORE),
    reconciliation: (include: 'open' | 'all' = 'open') =>
      api.get<ReconciliationOverviewVM>(
        `${billing}/reconciliation`,
        { include },
        NO_STORE,
      ),
    resolveDifference: (differenceId: string, note: string) =>
      api.post<ReconciliationOverviewVM>(
        `${billing}/reconciliation/differences/${id(differenceId)}/resolve`,
        { note },
      ),

    activationDryRun: () =>
      api.get<ClassroomActivationDryRunVM>(
        `${admin}/classroom-activation/dry-run`,
        {},
        NO_STORE,
      ),
    activateClassroom: (learningSpaceId: string, input: ActivateClassroomPayload) =>
      api.post<ClassroomActivationResultVM>(
        `${admin}/classroom-activation/${id(learningSpaceId)}/activate`,
        input,
      ),

    previewSwitch: (
      enrollmentId: string,
      toOption: TutoringPaymentOption,
      effectiveFrom?: string,
    ) =>
      api.get<PaymentOptionSwitchPreviewVM>(
        `${billing}/enrollments/${id(enrollmentId)}/payment-option/preview`,
        { toOption, effectiveFrom },
        NO_STORE,
      ),
    switchOption: (enrollmentId: string, input: SwitchPaymentOptionPayload) =>
      api.post<PaymentOptionSwitchPreviewVM>(
        `${billing}/enrollments/${id(enrollmentId)}/payment-option`,
        input,
      ),
    overrideLesson: (enrollmentId: string, occurrenceKey: string, reason: string) =>
      api.post<{ enrollmentId: string; occurrenceKey: string; overridden: boolean }>(
        `${billing}/enrollments/${id(enrollmentId)}/join-override`,
        { occurrenceKey, reason },
      ),
    /** TASK-014: staff lesson changes. */
    cancelLesson: (enrollmentId: string, input: CancelLessonPayload) =>
      api.post<LessonChangeResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/lessons/cancel`,
        input,
      ),
    correctAttendance: (enrollmentId: string, input: CorrectAttendancePayload) =>
      api.post<LessonChangeResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/lessons/attendance`,
        input,
      ),
    scheduleMakeUp: (enrollmentId: string, input: ScheduleMakeUpPayload) =>
      api.post<LessonChangeResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/lessons/make-up`,
        input,
      ),
    /** ADR-025: one more lesson on a weekly class, at a time the tutor is free. */
    extraLessonOptions: (enrollmentId: string) =>
      api.get<ExtraLessonOptionsVM>(
        `${admin}/enrollments/${id(enrollmentId)}/extra-lessons/options`,
      ),
    bookExtraLesson: (enrollmentId: string, input: StaffBookExtraLessonPayload) =>
      api.post<ExtraLessonResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/extra-lessons`,
        input,
      ),
    /** TASK-016: dated classroom changes, previewed before staff confirm. */
    previewEnrollmentChange: (enrollmentId: string, input: EnrollmentChangeInput) =>
      api.get<EnrollmentChangePreviewVM>(
        `${admin}/enrollments/${id(enrollmentId)}/changes/preview`,
        { ...input },
        NO_STORE,
      ),
    applyEnrollmentChange: (enrollmentId: string, input: ApplyEnrollmentChangePayload) =>
      api.post<EnrollmentChangeResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/changes`,
        input,
      ),
    /** TASK-015: pending bill adjustments and lessons failing to post. */
    lessonAdjustments: () =>
      api.get<LessonAdjustmentsVM>(
        `${billing}/lesson-outcomes/adjustments`,
        {},
        NO_STORE,
      ),
    overrideAllowance: (input: {
      enrollmentId?: string;
      familyId?: string;
      allowanceWeeks: number;
      reason: string;
    }) =>
      api.post<{ overrideId: string; allowanceWeeks: number }>(
        `${billing}/allowance-overrides`,
        input,
      ),

    searchSlotsForFamily: (input: {
      learnerProfileId: string;
      subjectId: string;
      weekStart: string;
      displayTimezone: string;
      tutorProfileId?: string;
      /** `nextTutorCursor` of the search this one continues. */
      afterTutorProfileId?: string;
    }) => api.get<WeeklySlotSearchVM>(`${admin}/slots`, input, NO_STORE),
    holdForFamily: (input: StaffHoldInput) =>
      api.post<BookingHoldVM>(`${admin}/holds`, input),
    sendPaymentRequest: (holdId: string) =>
      api.post<{ holdId: string; sentAt: string; expiresAt: string }>(
        `${admin}/holds/${id(holdId)}/payment-request`,
        {},
      ),
    confirmPayAfterForFamily: (
      holdId: string,
      input: {
        termsVersion: string;
        payingGuardianAccountId: string;
        consentNote: string;
      },
    ) => api.post<BookingHoldVM>(`${admin}/holds/${id(holdId)}/confirm-pay-after`, input),
    /** Books from the family's credit when it already covers today's lessons. */
    confirmWithCreditForFamily: (
      holdId: string,
      input: { payingGuardianAccountId: string },
    ) =>
      api.post<BookingHoldVM>(`${admin}/holds/${id(holdId)}/confirm-with-credit`, input),
    /** TASK-017 and TASK-023: past-due classrooms and bookings awaiting approval. */
    pastDue: () => api.get<PastDueOverviewVM>(`${billing}/past-due`, {}, NO_STORE),
    decidePastDue: (enrollmentId: string, input: RecordPastDueDecisionPayload) =>
      api.post<{ enrollmentId: string; decision: string }>(
        `${billing}/past-due/enrollments/${id(enrollmentId)}/decision`,
        input,
      ),
    /** TASK-017: pause (until a date) or release a past-due classroom, in its schedule too. */
    enforcePastDue: (enrollmentId: string, input: EnforcePastDueDecisionPayload) =>
      api.post<EnforcePastDueDecisionResultVM>(
        `${admin}/enrollments/${id(enrollmentId)}/past-due`,
        input,
      ),
    approvePastDueBooking: (holdId: string, note: string) =>
      api.post<{ holdId: string; confirmed: boolean }>(
        `${admin}/holds/${id(holdId)}/approve-past-due`,
        { note },
      ),
    declinePastDueBooking: (holdId: string, note: string) =>
      api.post<{ holdId: string; declined: true }>(
        `${admin}/holds/${id(holdId)}/decline-past-due`,
        { note },
      ),
    releaseHoldForFamily: (holdId: string) =>
      api.post<BookingHoldVM>(`${admin}/holds/${id(holdId)}/release`, {}),
    ...legacyPaymentsApi(api, orgId),
  };
}

export type BillingOperationsApi = ReturnType<typeof billingOperationsApi>;

export const REVIEW_FLAG_LABELS = {
  lessons_on_hold: 'Lessons on hold',
  lessons_waiting: 'Lessons waiting for an outcome',
  adjustments: 'Has adjustments',
  credit_note: 'Credit note',
  first_bill: 'First bill',
  large_change: 'Much larger than last month',
} as const;

export const ACTIVATION_ISSUE_LABELS = {
  group_classroom: 'Group classroom (booking billing is one-to-one)',
  no_learner: 'No learner',
  no_tutor: 'No tutor',
  no_billing_family: 'No family with a billing guardian',
  multiple_billing_families: 'Several billing families: choose the payer',
  no_schedule: 'No schedule',
  subject_not_in_catalog: 'Subject not in the catalog',
  not_offered: 'Subject not offered for booking',
  no_rate: 'No rate in effect',
} as const;

/** A fresh idempotency key for one staff action. */
export function operationKey(prefix: string) {
  return `${prefix}:${crypto.randomUUID()}`;
}
