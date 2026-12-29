import type {
  AcceptLessonProposalPayload,
  ChooseClassOfferChildResultVM,
  FamilyClassOfferVM,
  FamilyClassOffersVM,
  AcceptLessonProposalResultVM,
  AddFamilyCreditPayload,
  FamilyLessonProposalVM,
  FamilyLessonProposalsVM,
  BookExtraLessonPayload,
  ExtraLessonOptionsVM,
  ExtraLessonResultVM,
  BillingDocumentDetailVM,
  CheckoutCardPayload,
  CheckoutStartVM,
  CheckoutStateVM,
  CheckoutUi,
  FamilyBillingSummaryVM,
  ConfirmFamilySkipPayload,
  ConfirmFamilyReschedulePayload,
  FamilyMakeUpVM,
  FamilyMovePreviewVM,
  FamilySkipPreviewVM,
  FamilyUpcomingLessonVM,
  IntroductoryGuaranteeResultVM,
  IntroductoryGuaranteeVM,
  LessonChangeResultVM,
  FamilyCreditHistoryVM,
  FamilyPaymentQuoteVM,
  FamilyPaymentSelection,
  FamilyRefundRequestVM,
  FamilyStatementVM,
  MyBillingFamiliesVM,
  MyLessonsVM,
  SetAutoReloadPayload,
  FamilyBillingCurrencyVM,
  SetFamilyBillingCurrencyPayload,
} from '@iconicedu/shared-types';
import { checkoutStatePath } from '@iconicedu/web/lib/payments/checkout.api';

type ApiClient = {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
  getBlob(path: string): Promise<Blob>;
};

const org = (orgId: string) => `/billing/${encodeURIComponent(orgId)}`;

function selectionBody(selection: FamilyPaymentSelection) {
  return 'payAll' in selection ? { payAll: true } : { itemIds: selection.itemIds };
}

/** Typed calls for a family's billing (apps/api `billing/:orgId/families/:familyId/billing`). */
export function familyBillingApi(api: ApiClient, orgId: string) {
  const family = (familyId: string) =>
    `${org(orgId)}/families/${encodeURIComponent(familyId)}`;
  const enrollment = (familyId: string, enrollmentId: string) =>
    `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/enrollments/${encodeURIComponent(enrollmentId)}`;
  const lessons = (familyId: string, enrollmentId: string) =>
    `${enrollment(familyId, enrollmentId)}/lessons`;
  return {
    /** Where a payment started on our own page stands (ADR-030). */
    checkoutState: (sessionId: string) =>
      api.get<CheckoutStateVM>(checkoutStatePath(orgId, sessionId)),
    /** Upcoming lessons the signed-in person may change, in every family and classroom. */
    myLessons: () =>
      api.get<MyLessonsVM>(`/booking/${encodeURIComponent(orgId)}/my-lessons`),
    introductoryGuarantee: (familyId: string, enrollmentId: string) =>
      api.get<IntroductoryGuaranteeVM>(`${enrollment(familyId, enrollmentId)}/guarantee`),
    useIntroductoryGuarantee: (
      familyId: string,
      enrollmentId: string,
      operationKey: string,
    ) =>
      api.post<IntroductoryGuaranteeResultVM>(
        `${enrollment(familyId, enrollmentId)}/guarantee`,
        { operationKey },
      ),
    rescheduleOptions: (familyId: string, enrollmentId: string, occurrenceKey: string) =>
      api.get<Array<{ startAt: string; endAt: string }>>(
        `${lessons(familyId, enrollmentId)}/reschedule-options?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
      ),
    previewMove: (familyId: string, enrollmentId: string, occurrenceKey: string) =>
      api.get<FamilyMovePreviewVM>(
        `${lessons(familyId, enrollmentId)}/reschedule-preview?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
      ),
    confirmReschedule: (
      familyId: string,
      enrollmentId: string,
      input: ConfirmFamilyReschedulePayload,
    ) =>
      api.post<LessonChangeResultVM>(
        `${lessons(familyId, enrollmentId)}/reschedule`,
        input,
      ),
    /** ADR-025: times for a one-off extra lesson on a weekly class. */
    extraLessonOptions: (familyId: string, enrollmentId: string) =>
      api.get<ExtraLessonOptionsVM>(
        `${enrollment(familyId, enrollmentId)}/extra-lessons/options`,
      ),
    bookExtraLesson: (
      familyId: string,
      enrollmentId: string,
      input: BookExtraLessonPayload,
    ) =>
      api.post<ExtraLessonResultVM>(
        `${enrollment(familyId, enrollmentId)}/extra-lessons`,
        input,
      ),
    /** ADR-032: extra lessons a tutor proposed, waiting for the family. */
    lessonProposals: (familyId: string) =>
      api.get<FamilyLessonProposalsVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/lesson-proposals`,
      ),
    acceptLessonProposal: (
      familyId: string,
      proposalId: string,
      input: AcceptLessonProposalPayload,
    ) =>
      api.post<AcceptLessonProposalResultVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/lesson-proposals/${encodeURIComponent(proposalId)}/accept`,
        input,
      ),
    declineLessonProposal: (familyId: string, proposalId: string, reason?: string) =>
      api.post<FamilyLessonProposalVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/lesson-proposals/${encodeURIComponent(proposalId)}/decline`,
        reason ? { reason } : {},
      ),
    /** ADR-032 §7: new classes a tutor offered the family, for a brother or sister. */
    classOffers: (familyId: string) =>
      api.get<FamilyClassOffersVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/class-offers`,
      ),
    chooseClassOfferChild: (
      familyId: string,
      offerId: string,
      learnerProfileId: string,
    ) =>
      api.post<ChooseClassOfferChildResultVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/class-offers/${encodeURIComponent(offerId)}/choose`,
        { learnerProfileId },
      ),
    declineClassOffer: (familyId: string, offerId: string, reason?: string) =>
      api.post<FamilyClassOfferVM>(
        `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/class-offers/${encodeURIComponent(offerId)}/decline`,
        reason ? { reason } : {},
      ),
    upcomingLessons: (familyId: string, enrollmentId: string) =>
      api.get<FamilyUpcomingLessonVM[]>(`${lessons(familyId, enrollmentId)}/upcoming`),
    /** Forgiven late cancellations the family can still rebook (#370). */
    makeUps: (familyId: string, enrollmentId: string) =>
      api.get<FamilyMakeUpVM[]>(`${lessons(familyId, enrollmentId)}/make-ups`),
    previewSkip: (familyId: string, enrollmentId: string, occurrenceKey: string) =>
      api.get<FamilySkipPreviewVM>(
        `${lessons(familyId, enrollmentId)}/skip-preview?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
      ),
    confirmSkip: (
      familyId: string,
      enrollmentId: string,
      input: ConfirmFamilySkipPayload,
    ) => api.post<LessonChangeResultVM>(`${lessons(familyId, enrollmentId)}/skip`, input),
    myFamilies: () => api.get<MyBillingFamiliesVM>(`${org(orgId)}/my-families`),
    summary: (familyId: string) =>
      api.get<FamilyBillingSummaryVM>(`${family(familyId)}/billing`),
    document: (familyId: string, documentId: string) =>
      api.get<BillingDocumentDetailVM>(
        `${family(familyId)}/billing/documents/${encodeURIComponent(documentId)}`,
      ),
    quote: (familyId: string, currency: string, selection: FamilyPaymentSelection) =>
      api.post<FamilyPaymentQuoteVM>(`${family(familyId)}/billing/quote`, {
        currency,
        ...selectionBody(selection),
      }),
    pay: (
      familyId: string,
      input: {
        currency: string;
        selection: FamilyPaymentSelection;
        quoteVersion: string;
        returnPath: string;
        ui?: CheckoutUi;
      } & CheckoutCardPayload,
    ) =>
      api.post<CheckoutStartVM>(`${family(familyId)}/billing/payments`, {
        currency: input.currency,
        ...selectionBody(input.selection),
        quoteVersion: input.quoteVersion,
        returnPath: input.returnPath,
        ...(input.ui ? { ui: input.ui } : {}),
        ...(input.saveCard ? { saveCard: true } : {}),
        ...(input.autopayConsentText
          ? { autopayConsentText: input.autopayConsentText }
          : {}),
      }),
    saveCard: (
      familyId: string,
      input: { currency: string; returnPath: string; ui?: CheckoutUi },
    ) => api.post<CheckoutStartVM>(`${family(familyId)}/billing/card`, input),
    setAutopay: (
      familyId: string,
      input: { currency: string; enabled: boolean; consentText?: string },
    ) => api.put<FamilyBillingSummaryVM>(`${family(familyId)}/billing/autopay`, input),
    /** Add credit now; returns the payment form or Stripe's page to open. */
    addCredit: (familyId: string, input: AddFamilyCreditPayload) =>
      api.post<CheckoutStartVM>(`${family(familyId)}/billing/credit`, input),
    /** ADR-035 phase 3: the family's billing currency (only while family currencies are on). */
    billingCurrency: (familyId: string) =>
      api.get<FamilyBillingCurrencyVM>(`${family(familyId)}/currency`),
    setBillingCurrency: (familyId: string, input: SetFamilyBillingCurrencyPayload) =>
      api.put<FamilyBillingCurrencyVM>(`${family(familyId)}/currency`, input),
    setAutoReload: (familyId: string, input: SetAutoReloadPayload) =>
      api.put<FamilyBillingSummaryVM>(`${family(familyId)}/billing/auto-reload`, input),
    removeCard: (familyId: string, methodId: string) =>
      api.delete<FamilyBillingSummaryVM>(
        `${family(familyId)}/billing/card/${encodeURIComponent(methodId)}`,
      ),
    refunds: (familyId: string) =>
      api.get<{ refunds: FamilyRefundRequestVM[] }>(
        `${family(familyId)}/refund-requests`,
      ),
    requestRefund: (
      familyId: string,
      input: { currency: string; amountMinor: number; reason?: string },
    ) => api.post<FamilyRefundRequestVM>(`${family(familyId)}/refund-requests`, input),
    /** REQ-011: the family statement for a closed month (YYYY-MM), and its PDF copy. */
    statement: (familyId: string, currency: string, month: string) =>
      api.get<FamilyStatementVM>(
        `${family(familyId)}/statement?currency=${encodeURIComponent(currency)}&month=${encodeURIComponent(month)}`,
      ),
    statementPdf: (familyId: string, currency: string, month: string) =>
      api.getBlob(
        `${family(familyId)}/statement/pdf?currency=${encodeURIComponent(currency)}&month=${encodeURIComponent(month)}`,
      ),
    /** Earlier payment-link payments and which payment paid each lesson (TASK-008, TASK-042). */
    creditHistory: (familyId: string, currency: string) =>
      api.get<FamilyCreditHistoryVM>(
        `${family(familyId)}/credit-history?currency=${encodeURIComponent(currency)}`,
      ),
  };
}

/** Integer minor units as money, e.g. 4500 USD → "$45.00". */
export function formatMinor(amountMinor: number, currency: string, locale?: string) {
  try {
    const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / 10 ** digits);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}

/** Parses an amount typed in major units into minor units; null when not a valid amount. */
export function parseMajorToMinor(value: string, currency: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return null;
  const digits =
    new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const [whole, fraction = ''] = trimmed.split('.');
  if (fraction.length > digits) return null;
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0') || 0);
}

export const DOCUMENT_KIND_LABELS = {
  credit_top_up: 'Top-up',
  catch_up_top_up: 'Catch-up top-up',
  lessons_bill: 'Lessons bill',
  credit_note: 'Credit note',
} as const;

export const PAYMENT_ORIGIN_LABELS = {
  checkout: 'Payment',
  autopay: 'Autopay',
  staff_record: 'Recorded payment',
  legacy_link: 'Earlier payment link',
  auto_reload: 'Auto-reload',
} as const;

export const PAYMENT_STATUS_LABELS = {
  open: 'Processing',
  paid: 'Paid',
  failed: 'Failed',
  expired: 'Not completed',
} as const;

export const REFUND_STATUS_LABELS = {
  requested: 'Requested',
  approved: 'Being sent',
  rejected: 'Declined',
  cancelled: 'Cancelled',
  completed: 'Refunded',
} as const;
