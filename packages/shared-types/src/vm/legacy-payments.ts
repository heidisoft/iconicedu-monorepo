/**
 * TASK-042 and TASK-008: payments families made through legacy Stripe
 * Payment Links, recorded by staff, and the per-lesson credit history that
 * shows which payment paid which lesson.
 */

export type LegacyPaymentVerification =
  | 'stripe_verified'
  | 'staff_reviewed'
  | 'unverified';

/** Where a legacy payment's money goes: an issued bill, unused credit, or history only. */
export type LegacyPaymentAllocation = 'bill' | 'credit' | 'history';

export interface LegacyPaymentVM {
  id: string;
  familyId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  currency: string;
  sourceAccountId: string;
  transactionId: string;
  paymentLinkReference: string | null;
  amountMinor: number;
  refundedMinor: number;
  paidOn: string;
  billDocumentId: string | null;
  billAppliedMinor: number;
  creditMinor: number;
  historicalMinor: number;
  coveredUntil: string | null;
  verification: LegacyPaymentVerification;
  importSource: 'manual' | 'csv';
  createdAt: string;
}

/** Staff input for one legacy payment, shared by single entry and the CSV import. */
export interface RecordLegacyPaymentPayload {
  familyId: string;
  classroomId?: string;
  /** The Stripe account the link was paid to; defaults to the organization's connected account. */
  sourceAccountId?: string;
  transactionId: string;
  paymentLinkReference?: string;
  /** Optional when Stripe can be read: the verified amount is used. */
  amountMinor?: number;
  currency?: string;
  refundedMinor?: number;
  /** YYYY-MM-DD; optional when Stripe can be read. */
  paidOn?: string;
  allocation: LegacyPaymentAllocation;
  billDocumentId?: string;
  /** For allocation 'credit': the unused part; the rest is history. Defaults to all of it. */
  creditMinor?: number;
  coveredUntil?: string;
  /** Required when the payment cannot be read from Stripe and it pays a bill or becomes credit. */
  evidence?: string;
  reason: string;
}

export interface LegacyPaymentLookupVM {
  sourceAccountId: string;
  transactionId: string;
  /** Whether the organization's connected Stripe account can read this payment. */
  verifiable: boolean;
  found: boolean;
  amountMinor: number | null;
  refundedMinor: number | null;
  currency: string | null;
  paidOn: string | null;
  paymentLinkId: string | null;
}

export interface LegacyPaymentRecordResultVM {
  payment: LegacyPaymentVM;
  /** A repeat of an identical entry returns the existing record. */
  duplicate: boolean;
}

export type LegacyImportRowStatus =
  | 'ready'
  | 'partial'
  | 'refunded'
  | 'duplicate'
  | 'currency_mismatch'
  | 'unresolved'
  | 'invalid';

export interface LegacyImportRowVM {
  line: number;
  transactionId: string | null;
  familyId: string | null;
  status: LegacyImportRowStatus;
  /** Why a row will not be imported, or what a partial or refunded row records. */
  message: string | null;
  amountMinor: number | null;
  creditMinor: number;
  billAppliedMinor: number;
  historicalMinor: number;
  verification: LegacyPaymentVerification | null;
  /** Set once an applied import recorded the row. */
  recordedId: string | null;
}

export interface LegacyImportVM {
  applied: boolean;
  fileName: string | null;
  batchId: string | null;
  summary: Record<LegacyImportRowStatus, number>;
  rows: LegacyImportRowVM[];
}

export type LessonCreditSourceKind =
  | 'payment'
  | 'legacy_payment'
  | 'opening_credit'
  | 'promotion'
  | 'adjustment'
  | 'bill';

export interface LessonCreditSourceVM {
  kind: LessonCreditSourceKind;
  label: string;
  reference: string | null;
  paidAt: string | null;
  amountMinor: number;
}

export interface LessonCreditHistoryVM {
  enrollmentId: string;
  occurrenceKey: string;
  lessonDate: string;
  classroomTitle: string | null;
  learnerName: string | null;
  paymentOption: 'lesson_credit' | 'pay_after';
  amountMinor: number;
  status: 'paid' | 'unpaid';
  sources: LessonCreditSourceVM[];
}

export interface FamilyCreditHistoryVM {
  familyId: string;
  currency: string;
  legacyPayments: LegacyPaymentVM[];
  lessons: LessonCreditHistoryVM[];
}
