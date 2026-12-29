import type {
  AddFamilyCreditPayload,
  BookExtraLessonPayload,
  ExtraLessonOptionsVM,
  ExtraLessonResultVM,
  BookableTutorsVM,
  BookingHoldVM,
  BookingOptionsVM,
  CheckoutCardPayload,
  CheckoutStartVM,
  CheckoutStateVM,
  CheckoutUi,
  FamilyBillingCurrencyVM,
  FamilyBillingSummaryVM,
  FamilyCurrencyChoicesVM,
  ConfirmFamilySkipPayload,
  ConfirmFamilyReschedulePayload,
  FamilyMakeUpVM,
  FamilyMovePreviewVM,
  FamilySkipPreviewVM,
  IntroductoryGuaranteeResultVM,
  IntroductoryGuaranteeVM,
  LessonChangeResultVM,
  FamilyCreditHistoryVM,
  FamilyPaymentQuoteVM,
  FirstCreditPurchaseOption,
  MyBillingFamiliesVM,
  MyLessonsVM,
  TutorCancelLessonPayload,
  TutorRescheduleCheckVM,
  TutorRescheduleLessonPayload,
  SetAutoReloadPayload,
  SetFamilyBillingCurrencyPayload,
  UnavailableFamilyCurrencyVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import { apiDelete, apiGet, apiPost, apiPut } from './http-client';

const billing = (orgId: string) => `/billing/${encodeURIComponent(orgId)}`;
const booking = (orgId: string) => `/booking/${encodeURIComponent(orgId)}`;
const familyLessons = (orgId: string, familyId: string, enrollmentId: string) =>
  `${booking(orgId)}/families/${encodeURIComponent(familyId)}/enrollments/${encodeURIComponent(enrollmentId)}/lessons`;

const extraLessons = (orgId: string, familyId: string, enrollmentId: string) =>
  `${booking(orgId)}/families/${encodeURIComponent(familyId)}/enrollments/${encodeURIComponent(enrollmentId)}/extra-lessons`;

/** Times one more lesson can be booked on a weekly class (ADR-025). */
export const fetchExtraLessonOptions = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
) =>
  apiGet<ExtraLessonOptionsVM>(`${extraLessons(orgId, familyId, enrollmentId)}/options`);

export const bookExtraLesson = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  input: BookExtraLessonPayload,
) => apiPost<ExtraLessonResultVM>(extraLessons(orgId, familyId, enrollmentId), input);

/** The signed-in person's lessons in the coming weeks, with what they may change. */
export const fetchMyLessons = (orgId: string) =>
  apiGet<MyLessonsVM>(`/booking/${encodeURIComponent(orgId)}/my-lessons`);

/** Forgiven late cancellations the family can still rebook (#370). */
export const fetchFamilyMakeUps = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
) => apiGet<FamilyMakeUpVM[]>(`${familyLessons(orgId, familyId, enrollmentId)}/make-ups`);

export const previewFamilyLessonSkip = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  occurrenceKey: string,
) =>
  apiGet<FamilySkipPreviewVM>(
    `${familyLessons(orgId, familyId, enrollmentId)}/skip-preview?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
  );

export const confirmFamilyLessonSkip = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  input: ConfirmFamilySkipPayload,
) =>
  apiPost<LessonChangeResultVM>(
    `${familyLessons(orgId, familyId, enrollmentId)}/skip`,
    input,
  );
export const fetchFamilyRescheduleOptions = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  occurrenceKey: string,
) =>
  apiGet<Array<{ startAt: string; endAt: string }>>(
    `${familyLessons(orgId, familyId, enrollmentId)}/reschedule-options?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
  );

export const previewFamilyMove = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  occurrenceKey: string,
) =>
  apiGet<FamilyMovePreviewVM>(
    `${familyLessons(orgId, familyId, enrollmentId)}/reschedule-preview?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
  );

export const confirmFamilyReschedule = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  input: ConfirmFamilyReschedulePayload,
) =>
  apiPost<LessonChangeResultVM>(
    `${familyLessons(orgId, familyId, enrollmentId)}/reschedule`,
    input,
  );

const tutorLessons = (orgId: string, enrollmentId: string) =>
  `${booking(orgId)}/tutor/enrollments/${encodeURIComponent(enrollmentId)}/lessons`;

/** Times in the tutor's weekly hours that suit the student (ADR-041). */
export const fetchTutorRescheduleOptions = (
  orgId: string,
  enrollmentId: string,
  occurrenceKey: string,
) =>
  apiGet<Array<{ startAt: string; endAt: string }>>(
    `${tutorLessons(orgId, enrollmentId)}/reschedule-options?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
  );

/** Whether a tutor can use a time they picked themselves. */
export const checkTutorReschedule = (
  orgId: string,
  enrollmentId: string,
  occurrenceKey: string,
  startAt: string,
) =>
  apiGet<TutorRescheduleCheckVM>(
    `${tutorLessons(orgId, enrollmentId)}/reschedule-check?occurrenceKey=${encodeURIComponent(occurrenceKey)}&startAt=${encodeURIComponent(startAt)}`,
  );

export const cancelTutorLesson = (
  orgId: string,
  enrollmentId: string,
  input: TutorCancelLessonPayload,
) => apiPost<LessonChangeResultVM>(`${tutorLessons(orgId, enrollmentId)}/cancel`, input);

export const rescheduleTutorLesson = (
  orgId: string,
  enrollmentId: string,
  input: TutorRescheduleLessonPayload,
) =>
  apiPost<LessonChangeResultVM>(`${tutorLessons(orgId, enrollmentId)}/reschedule`, input);

const guarantee = (orgId: string, familyId: string, enrollmentId: string) =>
  familyLessons(orgId, familyId, enrollmentId).replace(/lessons$/, 'guarantee');

export const fetchIntroductoryGuarantee = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
) => apiGet<IntroductoryGuaranteeVM>(guarantee(orgId, familyId, enrollmentId));

export const confirmIntroductoryGuarantee = (
  orgId: string,
  familyId: string,
  enrollmentId: string,
  operationKey: string,
) =>
  apiPost<IntroductoryGuaranteeResultVM>(guarantee(orgId, familyId, enrollmentId), {
    operationKey,
  });

const family = (orgId: string, familyId: string) =>
  `${billing(orgId)}/families/${encodeURIComponent(familyId)}/billing`;

/**
 * Family billing and booking (apps/api `billing/:orgId`, `booking/:orgId`).
 * `my-families` answers 404 while tutoring booking is off for the
 * organization, which is how the app decides to show Billing at all.
 */
export const fetchMyBillingFamilies = (orgId: string) =>
  apiGet<MyBillingFamiliesVM>(`${billing(orgId)}/my-families`);

export const fetchFamilyBillingSummary = (orgId: string, familyId: string) =>
  apiGet<FamilyBillingSummaryVM>(family(orgId, familyId));

/** ADR-035: the currency the family is billed in, and the ones it may choose. */
export const fetchFamilyBillingCurrency = (orgId: string, familyId: string) =>
  apiGet<FamilyBillingCurrencyVM>(
    `${billing(orgId)}/families/${encodeURIComponent(familyId)}/currency`,
  );

/** ADR-043 §3: what a parent chooses from at sign-up. */
export const fetchFamilyCurrencyChoices = (orgId: string) =>
  apiGet<FamilyCurrencyChoicesVM>(`${billing(orgId)}/currency-choices`);

export const savePreferredCurrency = (profileId: string, currency: string) =>
  apiPut<{
    preferredCurrency: string | null;
    unavailable: UnavailableFamilyCurrencyVM | null;
  }>(`/profiles/${encodeURIComponent(profileId)}/preferred-currency`, { currency });

export const setFamilyBillingCurrency = (
  orgId: string,
  familyId: string,
  input: SetFamilyBillingCurrencyPayload,
) =>
  apiPut<FamilyBillingCurrencyVM>(
    `${billing(orgId)}/families/${encodeURIComponent(familyId)}/currency`,
    input,
  );

/** Earlier payment-link payments and which payment paid each lesson (TASK-008, TASK-042). */
export const fetchFamilyCreditHistory = (orgId: string, familyId: string) =>
  apiGet<FamilyCreditHistoryVM>(
    `${billing(orgId)}/families/${encodeURIComponent(familyId)}/credit-history`,
  );

export const quoteFamilyPayAll = (orgId: string, familyId: string, currency: string) =>
  apiPost<FamilyPaymentQuoteVM>(`${family(orgId, familyId)}/quote`, {
    currency,
    payAll: true,
  });

/** Payment for everything owed: our own pay page or Stripe's (ADR-030). */
export const startFamilyPayAll = (
  orgId: string,
  familyId: string,
  input: {
    currency: string;
    quoteVersion: string;
    returnPath: string;
    ui?: CheckoutUi;
  } & CheckoutCardPayload,
) =>
  apiPost<CheckoutStartVM>(`${family(orgId, familyId)}/payments`, {
    ...input,
    payAll: true,
  });

/** Quote chosen items, for a notice's or a classroom's items (TASK-022, TASK-025). */
export const quoteFamilyItems = (
  orgId: string,
  familyId: string,
  currency: string,
  itemIds: string[],
) =>
  apiPost<FamilyPaymentQuoteVM>(`${family(orgId, familyId)}/quote`, {
    currency,
    itemIds,
  });

/** Payment for chosen items; owed lessons are always included (REQ-026). */
export const startFamilyItemsPayment = (
  orgId: string,
  familyId: string,
  input: {
    currency: string;
    itemIds: string[];
    quoteVersion: string;
    returnPath: string;
    ui?: CheckoutUi;
  },
) => apiPost<CheckoutStartVM>(`${family(orgId, familyId)}/payments`, input);

/** Add credit now, on our own pay page or Stripe's (ADR-030). */
export const startAddFamilyCredit = (
  orgId: string,
  familyId: string,
  input: AddFamilyCreditPayload,
) => apiPost<CheckoutStartVM>(`${family(orgId, familyId)}/credit`, input);

/** Autopay for bills on the saved card; returns the updated billing summary. */
export const setFamilyAutopay = (
  orgId: string,
  familyId: string,
  input: { currency: string; enabled: boolean; consentText?: string },
) => apiPut<FamilyBillingSummaryVM>(`${family(orgId, familyId)}/autopay`, input);

/** Saves a card; nothing is charged. What was accepted with it is then on. */
export const startFamilyCardSetup = (
  orgId: string,
  familyId: string,
  input: {
    currency: string;
    returnPath: string;
    ui?: CheckoutUi;
  } & CheckoutCardPayload,
) => apiPost<CheckoutStartVM>(`${family(orgId, familyId)}/card`, input);

/** Removes the saved card, which also turns automatic payments off. */
export const removeFamilyCard = (orgId: string, familyId: string, methodId: string) =>
  apiDelete<FamilyBillingSummaryVM>(
    `${family(orgId, familyId)}/card/${encodeURIComponent(methodId)}`,
  );

/** Auto-reload amounts and consent; returns the updated billing summary. */
export const setFamilyAutoReload = (
  orgId: string,
  familyId: string,
  /** `atCheckout`: accepted while booking, so the first reload waits. */
  input: SetAutoReloadPayload & { atCheckout?: boolean },
) => apiPut<FamilyBillingSummaryVM>(`${family(orgId, familyId)}/auto-reload`, input);

export const fetchBookingOptions = (orgId: string, signal?: AbortSignal) =>
  apiGet<BookingOptionsVM>(`${booking(orgId)}/options`, undefined, { signal });

export const setLearnerGrade = (
  orgId: string,
  learnerProfileId: string,
  gradeLevel: string,
) =>
  apiPut<BookingOptionsVM>(
    `${booking(orgId)}/learners/${encodeURIComponent(learnerProfileId)}/grade`,
    { gradeLevel },
  );

export const searchBookingSlots = (
  orgId: string,
  query: {
    learnerProfileId: string;
    subjectId: string;
    weekStart: string;
    displayTimezone: string;
    tutorProfileId?: string;
    /** A tutor's code (ADR-032): only their times. */
    tutorCode?: string;
    afterTutorProfileId?: string;
  },
) => apiGet<WeeklySlotSearchVM>(`${booking(orgId)}/slots`, query);

/** Browse by teacher: tutors who teach this subject at the learner's grade. */
export const fetchBookableTutors = (
  orgId: string,
  query: { learnerProfileId: string; subjectId: string },
) => apiGet<BookableTutorsVM>(`${booking(orgId)}/tutors`, query);

export const createBookingHold = (
  orgId: string,
  input: {
    operationKey: string;
    learnerProfileId: string;
    subjectId: string;
    tutorProfileId: string;
    /** The tutor's code the family came with, recorded on the booking (ADR-032). */
    tutorCode?: string;
    firstLessonAt: string;
    quoteVersion: string;
    recurrenceWeekday: WeeklySlotVM['recurrenceWeekday'];
    recurrenceLocalTime: string;
    recurrenceTimezone: string;
    firstPurchase?: FirstCreditPurchaseOption;
  },
) => apiPost<BookingHoldVM>(`${booking(orgId)}/holds`, input);

export const releaseBookingHold = (orgId: string, holdId: string) =>
  apiPost<BookingHoldVM>(
    `${booking(orgId)}/holds/${encodeURIComponent(holdId)}/release`,
    {},
  );

export const fetchBookingHold = (orgId: string, holdId: string) =>
  apiGet<BookingHoldVM>(`${booking(orgId)}/holds/${encodeURIComponent(holdId)}`);

export const acceptPayAfter = (orgId: string, holdId: string, termsVersion: string) =>
  apiPost<BookingHoldVM>(
    `${booking(orgId)}/holds/${encodeURIComponent(holdId)}/accept-pay-after`,
    { termsVersion },
  );

/** Credit on hand covers the first purchase (`chargeTodayMinor` 0): book without paying. */
export const confirmBookingWithCredit = (orgId: string, holdId: string) =>
  apiPost<BookingHoldVM>(
    `${booking(orgId)}/holds/${encodeURIComponent(holdId)}/confirm-with-credit`,
    {},
  );

/** Payment for the first credit purchase, on our own pay page or Stripe's (ADR-030). */
export const startBookingCheckout = (
  orgId: string,
  holdId: string,
  input: {
    quoteVersion: string;
    returnPath: string;
    ui?: CheckoutUi;
  } & CheckoutCardPayload,
) =>
  apiPost<CheckoutStartVM>(
    `${booking(orgId)}/holds/${encodeURIComponent(holdId)}/checkout`,
    input,
  );

/** Where a payment started on IconicEdu's own page stands (ADR-030). */
export const fetchCheckoutState = (orgId: string, sessionId: string) =>
  apiGet<CheckoutStateVM>(`${billing(orgId)}/checkouts/${encodeURIComponent(sessionId)}`);
