import type {
  BillingExceptionKind,
  BillingExceptionQueueVM,
  BillingOverviewVM,
  BillingReportKind,
  BillingReportVM,
  FamilyBillingCurrencyVM,
  PayoutsVM,
  ReceivedPaymentMethod,
  ReceivedPaymentsVM,
  ResendBillingDocumentResultVM,
  StaffFamilyDetailVM,
  StaffFamilyFilter,
  StaffFamilySearchVM,
  StaffRefundRequestVM,
} from '@iconicedu/shared-types';

type QueryParams = Record<string, string | number | boolean | null | undefined>;

type ApiClient = {
  get<T>(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<T>;
  getText(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<string>;
  getBlob(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<Blob>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body: unknown): Promise<T>;
};

const NO_STORE = { cache: 'no-store' as const };
const id = encodeURIComponent;

/**
 * Typed calls for the staff billing area (§1.3): overview, payments received,
 * payouts to bank, families, the exception queue, reports with CSV, and
 * document PDF and resend. Every route checks billing permission in apps/api.
 */
export function billingStaffAreaApi(api: ApiClient, orgId: string) {
  const billing = `/billing/${id(orgId)}`;
  return {
    overview: () => api.get<BillingOverviewVM>(`${billing}/overview`, {}, NO_STORE),
    paymentsReceived: (range: { from?: string; to?: string; familyId?: string } = {}) =>
      api.get<ReceivedPaymentsVM>(`${billing}/payments-received`, range, NO_STORE),
    payouts: (month?: string) =>
      api.get<PayoutsVM>(`${billing}/payouts`, { month }, NO_STORE),
    searchFamilies: (query: { q?: string; filter?: StaffFamilyFilter }) =>
      api.get<StaffFamilySearchVM>(`${billing}/staff-families`, query, NO_STORE),
    familyDetail: (familyId: string) =>
      api.get<StaffFamilyDetailVM>(
        `${billing}/staff-families/${id(familyId)}`,
        {},
        NO_STORE,
      ),
    exceptionQueue: () =>
      api.get<BillingExceptionQueueVM>(`${billing}/exception-queue`, {}, NO_STORE),
    report: (report: BillingReportKind, range: { from?: string; to?: string } = {}) =>
      api.get<BillingReportVM>(`${billing}/reports/${id(report)}`, range, NO_STORE),
    reportCsv: (report: BillingReportKind, range: { from?: string; to?: string } = {}) =>
      api.getText(`${billing}/reports/${id(report)}/csv`, range, NO_STORE),
    documentPdf: (documentId: string) =>
      api.getBlob(`${billing}/documents/${id(documentId)}/pdf`, {}, NO_STORE),
    resendDocument: (documentId: string, operationKey: string) =>
      api.post<ResendBillingDocumentResultVM>(
        `${billing}/documents/${id(documentId)}/resend`,
        { operationKey },
      ),
    /** Refunds unused credit to the family (staff-initiated, approved at once). */
    refundCredit: (input: {
      familyId: string;
      currency: string;
      amountMinor: number;
      reason: string;
      /** ADR-035: return a whole payment's card fee (the API defaults to true). */
      includeCardFee?: boolean;
    }) => api.post<StaffRefundRequestVM>(`${billing}/refunds`, input),
    /** ADR-035 phase 3: a family's billing currency; staff change it with a reason. */
    familyCurrency: (familyId: string) =>
      api.get<FamilyBillingCurrencyVM>(
        `${billing}/staff/families/${id(familyId)}/currency`,
        {},
        NO_STORE,
      ),
    setFamilyCurrency: (familyId: string, input: { currency: string; reason: string }) =>
      api.put<FamilyBillingCurrencyVM>(
        `${billing}/staff/families/${id(familyId)}/currency`,
        input,
      ),
  };
}

export type BillingStaffAreaApi = ReturnType<typeof billingStaffAreaApi>;

export const PAYMENT_METHOD_LABELS: Record<ReceivedPaymentMethod, string> = {
  online_checkout: 'Online checkout',
  saved_card: 'Saved card (autopay)',
  booking_checkout: 'Booking checkout',
  recorded_external: 'Recorded (cash or transfer)',
};

export const FAMILY_FILTER_LABELS: Record<StaffFamilyFilter, string> = {
  top_up_due: 'Top-up due',
  past_due: 'Past due',
  refund_requested: 'Refund requested',
  disputed: 'Lessons on hold',
  reconciliation_needed: 'Needs reconciliation',
};

export const EXCEPTION_KIND_LABELS: Record<BillingExceptionKind, string> = {
  paid_after_hold_ended: 'Paid after the hold ended',
  checkout_settlement_failed: 'Booking payment not settled',
  checkout_lessons_not_reserved: 'Booking lessons not reserved',
  payment_settlement_failed: 'Payment not settled',
  payment_unapplied_remainder: 'Money left unapplied',
  payment_lessons_not_reserved: 'Top-up lessons not reserved',
  reconciliation_difference: 'Stripe reconciliation difference',
  refund_requested: 'Refund awaiting approval',
  refund_past_target: 'Refund past its target date',
  refund_failed: 'Refund failed at Stripe',
  refund_manual_payout: 'Refund needs a manual payout',
  top_up_due: 'Top-up due',
  bill_past_due: 'Past due',
  pending_switch: 'Pending payment option switch',
};

export const REPORT_LABELS: Record<BillingReportKind, string> = {
  collected: 'Money collected',
  refunds: 'Refunds',
  unpaid_by_age: 'Unpaid by age',
  unused_credit: 'Unused credit',
  revenue_margin: 'Revenue and margin',
};

/** Saves text or a blob as a file in the browser. */
export function downloadFile(
  content: Blob | string,
  fileName: string,
  type = 'text/csv',
) {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Everything the staff billing screen calls: operations plus the staff area. */
export type BillingStaffOps = import('./billing-operations.api').BillingOperationsApi &
  BillingStaffAreaApi;
