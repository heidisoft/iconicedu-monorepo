/**
 * Staff billing area contracts (§1.3; TASK-009, TASK-019, TASK-024, TASK-035):
 * the overview, payments received, payouts to bank, family search and detail,
 * the one exception queue, and CSV reports. Amounts are integer minor units.
 */
import type {
  BillingDocumentDetailVM,
  FamilyBillingSummaryVM,
  PaymentOptionChangeVM,
} from './family-billing';

/** One currency's figures on the overview. */
export interface BillingOverviewTotalsVM {
  currency: string;
  /** Paid in the current billing month (family payments and booking checkouts). */
  collectedMinor: number;
  /** Outstanding on issued documents and owed lessons not yet past due. */
  dueMinor: number;
  /** Outstanding and past its due date. */
  pastDueMinor: number;
  /** Paid and promotional credit not reserved for any lesson. */
  unusedCreditMinor: number;
  /** Refunds requested or approved but not yet completed. */
  refundsPendingMinor: number;
}

/**
 * ADR-035 phase 3b: the month's lessons in the academy currency at their
 * stored rates. Present only when some were billed in another currency.
 */
export interface BillingOverviewLessonsInAcademyVM {
  currency: string;
  familyPriceMinor: number;
  marginMinor: number;
  /** Gain (positive) or loss from rates moving since the lessons were quoted. */
  exchangeMinor: number;
  /** Lessons in another currency whose month has no locked rate yet. */
  unconvertedCount: number;
}

export interface BillingOverviewVM {
  /** YYYY-MM, in the billing timezone. */
  month: string;
  billingTimezone: string;
  totals: BillingOverviewTotalsVM[];
  lessonsInAcademy?: BillingOverviewLessonsInAcademyVM;
  refundsPendingCount: number;
  openExceptionCount: number;
  /** YYYY-MM-DD: the next monthly lessons bill run; null without billing settings. */
  nextStatementDate: string | null;
  /** YYYY-MM-DD: the next monthly credit top-up run. */
  nextTopUpDate: string | null;
}

/** How a payment reached the academy, as far as billing records it. */
export type ReceivedPaymentMethod =
  | 'online_checkout'
  | 'saved_card'
  | 'booking_checkout'
  | 'recorded_external';

export interface ReceivedPaymentSplitVM {
  kind: 'document' | 'owed_lesson' | 'credit' | 'booking';
  description: string;
  quotedMinor: number;
  /** Null until settlement applied it. */
  appliedMinor: number | null;
}

export interface ReceivedPaymentVM {
  id: string;
  source: 'family_payment' | 'booking_checkout';
  paidAt: string;
  familyId: string | null;
  familyName: string | null;
  method: ReceivedPaymentMethod;
  currency: string;
  amountMinor: number;
  /** Kept as credit because no item could take it. */
  unappliedMinor: number;
  externalReference: string | null;
  stripePaymentIntentId: string | null;
  /** The payment in the organization's Stripe Dashboard; null for recorded payments. */
  stripeUrl: string | null;
  splits: ReceivedPaymentSplitVM[];
}

export interface ReceivedPaymentsVM {
  /** YYYY-MM-DD, inclusive. */
  from: string;
  /** YYYY-MM-DD, exclusive. */
  to: string;
  payments: ReceivedPaymentVM[];
}

export type PayoutTransactionMatch =
  | 'matched'
  | 'amount_differs'
  | 'not_in_billing'
  | 'not_applicable';

export interface PayoutTransactionVM {
  id: string;
  type: 'payment' | 'refund' | 'fee' | 'other';
  grossMinor: number;
  feeMinor: number;
  netMinor: number;
  /** Payment intent or refund id at Stripe. */
  sourceId: string | null;
  match: PayoutTransactionMatch;
  familyName: string | null;
}

export interface PayoutVM {
  id: string;
  status: string;
  /** YYYY-MM-DD */
  arrivalDate: string;
  currency: string;
  amountMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  feesMinor: number;
  otherMinor: number;
  /** Payments and refunds in this payout that billing has on record. */
  matchedCount: number;
  unmatchedCount: number;
  transactions: PayoutTransactionVM[];
  stripeUrl: string;
}

export interface PayoutsVM {
  /** YYYY-MM */
  month: string;
  /** False when the organization has no connected Stripe account. */
  connected: boolean;
  /** Set when Stripe could not be read; the page shows it instead of failing. */
  error: string | null;
  payouts: PayoutVM[];
}

export type StaffFamilyFilter =
  | 'top_up_due'
  | 'past_due'
  | 'refund_requested'
  | 'disputed'
  | 'reconciliation_needed';

export interface StaffFamilySearchItemVM {
  familyId: string;
  familyName: string;
  learnerNames: string[];
  flags: StaffFamilyFilter[];
}

export interface StaffFamilySearchVM {
  families: StaffFamilySearchItemVM[];
}

export interface StaffFamilyClassroomVM {
  enrollmentId: string;
  classroomTitle: string | null;
  learnerName: string | null;
  tutorName: string | null;
  paymentOption: 'lesson_credit' | 'pay_after';
  status: string;
  billingStartDate: string | null;
  /** Lessons by billing state: waiting, on hold (disputed), billable and so on. */
  lessonCounts: Record<string, number>;
}

export interface StaffFamilyOptionChangeVM extends PaymentOptionChangeVM {
  enrollmentId: string;
  classroomTitle: string | null;
}

export interface StaffLedgerEntryVM {
  postingId: string;
  createdAt: string;
  currency: string;
  entryType: string;
  /** Change to available (paid and promotional) credit. */
  availableDeltaMinor: number;
  /** Change to reserved credit. */
  reservedDeltaMinor: number;
  lessonAt: string | null;
  reason: string | null;
  externalReference: string | null;
  actorKind: string;
}

export interface StaffFamilyRefundVM {
  id: string;
  status: string;
  origin: string;
  currency: string;
  amountMinor: number;
  createdAt: string;
  sendBy: string | null;
  completedAt: string | null;
}

export interface StaffFamilyDetailVM {
  familyId: string;
  familyName: string;
  learners: Array<{ profileId: string; name: string | null }>;
  classrooms: StaffFamilyClassroomVM[];
  optionHistory: StaffFamilyOptionChangeVM[];
  ledger: StaffLedgerEntryVM[];
  /** Issued and draft documents with their line items. */
  documents: BillingDocumentDetailVM[];
  payments: ReceivedPaymentVM[];
  refunds: StaffFamilyRefundVM[];
  /** Balances, open items and the saved card, as the family sees them. */
  summary: FamilyBillingSummaryVM;
}

/** Every kind the one staff exception queue shows (TASK-024). */
export type BillingExceptionKind =
  | 'paid_after_hold_ended'
  | 'checkout_settlement_failed'
  | 'checkout_lessons_not_reserved'
  | 'payment_settlement_failed'
  | 'payment_unapplied_remainder'
  | 'payment_lessons_not_reserved'
  | 'reconciliation_difference'
  | 'refund_requested'
  | 'refund_past_target'
  | 'refund_failed'
  | 'refund_manual_payout'
  | 'top_up_due'
  | 'bill_past_due'
  | 'pending_switch';

export type BillingExceptionAction =
  | 'retry_settlement'
  | 'mark_reconciled'
  | 'resolve_difference'
  | 'approve_refund'
  | 'reject_refund'
  | 'record_manual_payout'
  | 'record_payment'
  | 'resend_notice'
  | 'void_document'
  | 'open_family';

export interface BillingExceptionVM {
  /** Stable per exception: `${kind}:${sourceId}`. */
  id: string;
  kind: BillingExceptionKind;
  category: 'payment' | 'refund' | 'document' | 'switch' | 'reconciliation';
  /** The record an action applies to: payment, refund request or portion, document, difference, switch. */
  sourceId: string;
  familyId: string | null;
  familyName: string | null;
  currency: string | null;
  amountMinor: number | null;
  /** When it arose. */
  occurredAt: string;
  /** YYYY-MM-DD: a due date, refund target, automatic refund or switch date. */
  dueDate: string | null;
  /** What the family sees about it. */
  familyStatus: string;
  /** The affected lesson, document or classroom. */
  affected: string;
  detail: string | null;
  nextActions: BillingExceptionAction[];
}

export interface BillingExceptionQueueVM {
  exceptions: BillingExceptionVM[];
  counts: Partial<Record<BillingExceptionKind, number>>;
}

export type BillingReportKind =
  | 'collected'
  | 'refunds'
  | 'unpaid_by_age'
  | 'unused_credit'
  | 'revenue_margin';

export interface BillingReportVM {
  report: BillingReportKind;
  from: string;
  to: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
}

export interface ResendBillingDocumentResultVM {
  documentId: string;
  /** False when this key was already used or no guardian can receive the notice. */
  resent: boolean;
  reason: 'sent' | 'already_sent' | 'no_recipient';
}
