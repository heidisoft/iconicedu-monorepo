import type { CheckoutUi } from './payment-providers';
import type { BillingDocumentIssuerVM } from './billing-settings';
import type { CardFeePolicyVM, CardFeeVM } from './card-fee';
/**
 * Family billing contracts (TASK-009, TASK-011, TASK-013, TASK-020):
 * monthly top-ups and bills, what a family owes, family payments, and the
 * saved card used for autopay. Amounts are integer minor units.
 */
import type { TutoringPaymentOption } from './tutoring-booking';

export type BillingDocumentKind =
  | 'credit_top_up'
  | 'catch_up_top_up'
  | 'lessons_bill'
  | 'credit_note';

export type BillingDocumentStatus = 'draft' | 'issued' | 'paid' | 'void';

export interface BillingDocumentVM {
  id: string;
  kind: BillingDocumentKind;
  status: BillingDocumentStatus;
  /** Gapless per organization; null for a draft. */
  number: number | null;
  currency: string;
  familyId: string;
  familyName: string | null;
  /** YYYY-MM */
  periodMonth: string;
  /** YYYY-MM-DD */
  dueDate: string | null;
  subtotalMinor: number;
  creditAppliedMinor: number;
  totalDueMinor: number;
  outstandingMinor: number;
  issuedAt: string | null;
}

export interface BillingDocumentLineVM {
  id: string;
  kind: 'lessons_credit' | 'lesson' | 'adjustment';
  description: string;
  lessonCount: number;
  amountMinor: number;
}

export interface BillingDocumentDetailVM extends BillingDocumentVM {
  lines: Array<BillingDocumentLineVM & { taxMinor?: number }>;
  /** Tax within the document's amounts (REQ-017); 0 when no tax applies. */
  taxMinor?: number;
  /** The organization's tax rate on the document's date, or null for no tax. */
  tax?: { label: string; basisPoints: number; inclusive: boolean } | null;
  /** Legal name, address, tax ID and branding on the document's date (REQ-013). */
  issuer?: BillingDocumentIssuerVM | null;
}

export interface BillingDocumentsVM {
  documents: BillingDocumentVM[];
}

/** Something a family can pay now. Owed lessons are always paid first (REQ-026). */
export interface FamilyOpenItemVM {
  kind: 'document' | 'owed_lesson';
  id: string;
  outstandingMinor: number;
  dueDate: string;
  description: string;
}

export interface FamilyPaymentQuoteVM {
  currency: string;
  items: Array<FamilyOpenItemVM & { position: number }>;
  totalMinor: number;
  /** Echo it when paying; a changed total is refused as `stale_quote`. */
  quoteVersion: string;
  /**
   * ADR-035 phase 2: the card processing fee and its tax added when paying by
   * card. Absent or zero when the organization doesn't pass the fee on.
   */
  cardFee?: CardFeeVM | null;
}

export type FamilyPaymentSelection = { payAll: true } | { itemIds: string[] };

export interface RecordExternalFamilyPaymentPayload {
  currency: string;
  selection: FamilyPaymentSelection;
  quoteVersion: string;
  amountMinor: number;
  externalReference: string;
  reason?: string;
}

export interface FamilyPaymentVM {
  id: string;
  origin: 'checkout' | 'autopay' | 'staff_record' | 'legacy_link' | 'auto_reload';
  status: 'open' | 'paid' | 'failed' | 'expired';
  currency: string;
  amountMinor: number;
  /** ADR-035 phase 2: the card fee and its tax charged with this payment, if any. */
  cardFeeMinor?: number;
  cardFeeTaxMinor?: number;
  unappliedMinor: number;
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface SavedCardVM {
  id: string;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  autopay: boolean;
  /** Autopay stops after repeated failures until the family pays or re-enables it. */
  autopayPaused: boolean;
}

export interface FamilyBillingAccountVM {
  currency: string;
  availableCreditMinor: number;
  promoCreditMinor: number;
  reservedCreditMinor: number;
  totalDueMinor: number;
  openItems: FamilyOpenItemVM[];
  documents: BillingDocumentVM[];
  payments: FamilyPaymentVM[];
  savedCard: SavedCardVM | null;
  /** The family's auto-reload settings, or null before they set it up. */
  autoReload?: AutoReloadVM | null;
  /** The organization's bounds and suggested amounts for adding credit. */
  creditLimits?: CreditLimitsVM;
}

/**
 * Why auto-reload did not charge last time it was due. `paused` follows
 * repeated card failures; `weekly_cap` means another reload would pass the
 * weekly maximum; `outside_limits` means the organization has since narrowed
 * its bounds and the family should choose new amounts.
 */
export type AutoReloadHoldReason = 'paused' | 'weekly_cap' | 'outside_limits' | 'no_card';

/** Auto-reload: add credit from the saved card when the balance runs low. */
export interface AutoReloadVM {
  enabled: boolean;
  /** Reload when available credit drops below this. */
  thresholdMinor: number;
  /** How much one reload adds. */
  reloadMinor: number;
  /** The most auto-reload charges in any 7 days. */
  weeklyCapMinor: number;
  /** Charged by auto-reload in the last 7 days, including charges still processing. */
  spentThisWeekMinor: number;
  /** Set when auto-reload is on but will not charge until something changes. */
  holdReason: AutoReloadHoldReason | null;
  consentedAt: string | null;
}

/** The organization's bounds for credit, with amounts suggested from weekly lessons. */
export interface CreditLimitsVM {
  topUpMinMinor: number;
  topUpMaxMinor: number;
  /** The highest weekly maximum a family may choose. */
  weeklyCapMaxMinor: number;
  /** How many auto-reloads may run in a day. */
  maxReloadsPerDay: number;
  /** What this family's booked weekly lessons cost in this currency; 0 when none. */
  weeklyLessonsMinor: number;
  /** Quick amounts for Add credit. */
  presetsMinor: number[];
  suggested: {
    thresholdMinor: number;
    reloadMinor: number;
    weeklyCapMinor: number;
  };
}

export interface FamilyBillingClassroomVM {
  enrollmentId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  learnerName: string | null;
  learnerProfileId?: string;
  currency: string;
  paymentOption: 'lesson_credit' | 'pay_after';
  status: 'active' | 'paused';
  /** What one lesson in this classroom costs (its latest booked price), TASK-022. */
  lessonPriceMinor?: number | null;
  /** Credit set aside for this classroom's upcoming lessons. */
  reservedCreditMinor?: number;
  /** This classroom's share of top-ups and bills that are still open. */
  openMinor?: number;
  /** Open top-ups and bills that include this classroom, to preselect on Billing. */
  openDocumentIds?: string[];
  /** The classroom's conversation channels, so an app can find it from a channel. */
  channelIds?: string[];
}

export interface FamilyBillingSummaryVM {
  familyId: string;
  /** Booked classrooms this family pays for, for the per-classroom cards. */
  classrooms: FamilyBillingClassroomVM[];
  accounts: FamilyBillingAccountVM[];
  /** Whether this organization takes card payments and can save cards. */
  onlinePayments: boolean;
  /** Automatic offers the family can work toward (ADR-024); absent when none are on. */
  offers?: FamilyOffersVM;
  /**
   * ADR-035 phase 2: the card fee in each account's currency, keyed by
   * currency, shown before a family pays by card. Absent when none applies.
   */
  cardFees?: Record<string, CardFeePolicyVM>;
}

/** A child's progress toward this month's monthly-lessons saving (ADR-024). */
export interface MonthlyOfferProgressVM {
  learnerProfileId: string;
  learnerName: string | null;
  label: string;
  basisPoints: number;
  /** Lessons needed in the month. */
  minCount: number;
  /** Lessons the child is on track for this month, cancellations taken off. */
  expected: number;
  /** First day of the month (YYYY-MM-DD). */
  month: string;
}

export interface FamilyOffersVM {
  monthly: MonthlyOfferProgressVM[];
  /** Bonus credit on a top-up the family adds themselves, once a month. */
  topUpBonus?: {
    label: string;
    basisPoints: number;
    minAmountMinor: number;
    usedThisMonth: boolean;
  } | null;
}

/** Add credit now through Stripe Checkout; bounded by the organization's limits. */
export interface AddFamilyCreditPayload {
  currency: string;
  amountMinor: number;
  /** A path on the web app to return to after Stripe Checkout. */
  returnPath: string;
  /** The form on our own page, or Stripe's hosted page (default). */
  ui?: CheckoutUi;
}

export interface SetAutoReloadPayload {
  currency: string;
  enabled: boolean;
  thresholdMinor: number;
  reloadMinor: number;
  weeklyCapMinor: number;
  /** Required to turn it on: the text from autoReloadConsentText for these amounts. */
  consentText?: string;
}

function formatMinor(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
      minor / 100,
    );
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

/**
 * The words a guardian accepts to turn on auto-reload. The API rebuilds it from
 * the submitted amounts and refuses a mismatch, so the stored consent always
 * names the amounts that will be charged.
 */
export function autoReloadConsentText(input: {
  currency: string;
  thresholdMinor: number;
  reloadMinor: number;
  weeklyCapMinor: number;
}) {
  const money = (minor: number) => formatMinor(minor, input.currency);
  return (
    `I authorize this organization to charge my saved card ${money(input.reloadMinor)} ` +
    `whenever my credit drops below ${money(input.thresholdMinor)}, ` +
    `up to ${money(input.weeklyCapMinor)} in any 7 days. ` +
    'I get a receipt for every charge and can turn this off at any time.'
  );
}

export const AUTOPAY_CONSENT_TEXT =
  'I authorize this organization to charge my saved card for top-ups and bills on their due date, plus any card processing fee and its tax shown in Billing. I can turn this off at any time.';

/**
 * Asking for a card when a booking costs nothing today. The card is only saved:
 * a charge needs autopay consent, so this wording must stay true without it.
 */
export const BOOKING_CARD_COPY = {
  title: 'Add a card for later',
  noChargeToday: "You won't be charged today.",
  freeLessons: (count: number) =>
    count === 1
      ? "Your free trial lesson won't be charged."
      : `Your ${count} free trial lessons won't be charged.`,
  onlyWithAutopay:
    'Stripe keeps your card safe. We never charge it on its own unless you turn on automatic payments.',
  autopayLabel: 'Pay my bills automatically (optional)',
} as const;

/**
 * What autopay charges next, for showing it ahead of time: everything due on the
 * earliest due date, or everything already due. Null when nothing is owed.
 * `today` is YYYY-MM-DD. The API decides the real charge when it runs.
 */
export function nextAutopayCharge(
  openItems: FamilyOpenItemVM[],
  today: string,
): { amountMinor: number; dueDate: string; dueNow: boolean } | null {
  if (!openItems.length) return null;
  const dueDate = openItems.map((item) => item.dueDate).sort()[0]!;
  const dueNow = dueDate <= today;
  const until = dueNow ? today : dueDate;
  return {
    amountMinor: openItems
      .filter((item) => item.dueDate <= until)
      .reduce((total, item) => total + item.outstandingMinor, 0),
    dueDate,
    dueNow,
  };
}

export interface MyBillingFamilyVM {
  familyId: string;
  displayName: string | null;
  /** False: "Billing is managed by another guardian". */
  canManageBilling: boolean;
}

export interface MyBillingFamiliesVM {
  families: MyBillingFamilyVM[];
  /** The organization's web path segment, for payment return links from mobile. */
  orgSlug: string | null;
}

export interface FamilyRefundRequestVM {
  id: string;
  status: 'requested' | 'approved' | 'rejected' | 'cancelled' | 'completed';
  currency: string;
  amountMinor: number;
  createdAt: string;
}

/**
 * A family payment staff must reconcile (TASK-024, REQ-026): settlement keeps
 * failing, money was left unapplied because an item changed after the quote,
 * or a paid top-up could not reserve all its lessons.
 */
export type FamilyPaymentExceptionKind =
  | 'settlement_failed'
  | 'unapplied_remainder'
  | 'lessons_not_reserved';

export interface FamilyPaymentExceptionVM {
  paymentId: string;
  kinds: FamilyPaymentExceptionKind[];
  familyId: string;
  familyName: string | null;
  origin: FamilyPaymentVM['origin'];
  currency: string;
  amountMinor: number;
  unappliedMinor: number;
  unreservedLessonCount: number;
  paidAt: string | null;
  settlementAttempts: number;
  lastError: string | null;
}

export interface FamilyPaymentExceptionsVM {
  exceptions: FamilyPaymentExceptionVM[];
}

/** TASK-010: one recorded payment option switch for a classroom. */
export interface PaymentOptionChangeVM {
  changeId: string;
  fromOption: TutoringPaymentOption;
  toOption: TutoringPaymentOption;
  /** Billing-timezone date the new option starts, YYYY-MM-DD. */
  effectiveFrom: string;
  reason: string;
  releasedCreditMinor: number;
  createdAt: string;
}

/** What a switch would do, shown to staff before they confirm it. */
export interface PaymentOptionSwitchPreviewVM {
  enrollmentId: string;
  classroomTitle: string | null;
  familyId: string;
  currency: string;
  /** The option on the effective date before the switch. */
  fromOption: TutoringPaymentOption;
  toOption: TutoringPaymentOption;
  effectiveFrom: string;
  /** Credit reserved for lessons on or after the date, returned to available credit. */
  releasedCreditMinor: number;
  releasedLessonCount: number;
  /** Pay-after needs the guardian who pays and the terms they accepted. */
  needsPayAfterConsent: boolean;
  /** Set when the switch cannot be made, with the reason. */
  refusal:
    | 'effective_date_past'
    | 'no_change'
    | 'later_switch_exists'
    | 'classroom_not_active'
    | null;
  history: PaymentOptionChangeVM[];
}

export interface SwitchPaymentOptionPayload {
  toOption: TutoringPaymentOption;
  effectiveFrom: string;
  reason: string;
  operationKey: string;
  payingGuardianAccountId?: string;
  acceptedTermsVersion?: string;
}

/** TASK-036: why a drafted lessons bill needs staff review. */
export type MonthEndReviewFlag =
  | 'lessons_on_hold'
  | 'lessons_waiting'
  | 'adjustments'
  | 'credit_note'
  | 'first_bill'
  | 'large_change';

export interface MonthEndReviewItemVM {
  documentId: string;
  familyId: string;
  familyName: string | null;
  kind: string;
  periodMonth: string;
  currency: string;
  subtotalMinor: number;
  flags: MonthEndReviewFlag[];
  /** Unflagged drafts send themselves on this date. */
  autoSendOn: string;
}

export interface MonthEndReviewVM {
  reviewDays: number;
  items: MonthEndReviewItemVM[];
}

/**
 * TASK-032 (REQ-021): whether a learner may join a lesson-credit lesson now.
 * `payment_needed` blocks the join until credit covers it; the family pays
 * `amountMinor` (owed lessons and this lesson) from Billing.
 */
export type JoinCoverageStatus =
  | 'not_applicable'
  | 'covered'
  | 'within_allowance'
  | 'payment_needed';

export interface JoinCoverageVM {
  status: JoinCoverageStatus;
  familyId: string | null;
  currency: string | null;
  /** What to pay to join (payment needed) or to clear the allowance (within it). */
  amountMinor: number;
  /** Last date the learner can join unpaid, YYYY-MM-DD (within allowance). */
  allowanceEndsOn: string | null;
  lessonStartAt: string | null;
  /** Covered by staff letting this one lesson through. */
  overridden: boolean;
}

/** TASK-028: what the daily provider reconciliation found. */
export type ReconciliationDifferenceKind =
  | 'missing_in_ledger'
  | 'missing_at_provider'
  | 'amount_mismatch';

export interface ReconciliationDifferenceVM {
  id: string;
  runDate: string;
  kind: ReconciliationDifferenceKind;
  objectKind: 'payment' | 'refund';
  providerObjectId: string;
  providerAmountMinor: number | null;
  ledgerAmountMinor: number | null;
  currency: string;
  occurredAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
}

export interface ReconciliationRunVM {
  id: string;
  runDate: string;
  status: 'clean' | 'differences' | 'failed';
  providerCount: number;
  ledgerCount: number;
  differenceCount: number;
  error: string | null;
  createdAt: string;
}

export interface ReconciliationOverviewVM {
  runs: ReconciliationRunVM[];
  differences: ReconciliationDifferenceVM[];
}

/**
 * Why a lesson-credit family holds about a month of credit (REQ-004). Web and
 * mobile show the same words on the Billing screen.
 */
export const LESSON_CREDIT_EXPLAINER = {
  title: 'Why you keep a month of credit',
  points: [
    'Lessons are paid a month ahead. Before each month starts, we add up the lessons scheduled for it and ask only for what your credit does not already cover.',
    'Credit is set aside for each lesson as it is booked and used when the lesson takes place.',
    'If you add weekly classes, the next top-up grows, and lessons added mid-month get a small catch-up top-up. If you have fewer classes, it shrinks or is skipped.',
    'Credit you do not use stays on your account and pays for future lessons first.',
  ],
} as const;

/** Shared, deliberately qualified wording for paid and promotional lesson credit. */
export const LESSON_CREDIT_SAFETY_COPY = {
  title: 'Your lesson credit is protected',
  available: 'Money for lessons you have not used remains as credit.',
  neverExpires: 'Never expires.',
  cancellation: (cutoffHours: number) =>
    cutoffHours === 0
      ? 'Cancel before the lesson starts to return its reserved credit to your available balance.'
      : `Cancel more than ${cutoffHours} ${cutoffHours === 1 ? 'hour' : 'hours'} before a lesson to return its reserved credit to your available balance.`,
  refund: 'You can request a refund of unused available paid credit.',
  promotion: 'Promotional credit is not refundable.',
} as const;
