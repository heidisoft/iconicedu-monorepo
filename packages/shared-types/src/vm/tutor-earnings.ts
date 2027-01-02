/**
 * Tutor earnings (TASK-030, TASK-031, REQ-020). Amounts are integer minor units
 * in `currency`. A tutor's view never carries the academy margin, family
 * balances or payment amounts: on-collection lessons show only whether the
 * family's payment is received.
 *
 * A tutor paid in another currency (ADR-026) sees pay in that currency: a
 * period's `currency` is the pay currency. Staff also get the billing-currency
 * equivalent at each month's locked rate.
 */

export type TutorPayTiming = 'on_delivery' | 'on_collection';

/** Earned: delivered and billable. Pending: awaiting confirmation, on hold, or a cover-up owed. */
export type TutorEarningStatus = 'earned' | 'pending' | 'scheduled' | 'not_paid';

export type TutorEarningKind = 'lesson' | 'cover_up' | 'cover_up_owed' | 'late_cancel';

export interface TutorEarningLessonVM {
  /** Stable per row: enrollment, occurrence and kind. */
  key: string;
  kind: TutorEarningKind;
  startAt: string;
  /** Calendar date in the billing timezone. */
  date: string;
  learnerName: string | null;
  subjectName: string | null;
  classroomTitle: string | null;
  minutes: number;
  status: TutorEarningStatus;
  /** Why a lesson is pending or not paid, in plain words. */
  statusReason: string | null;
  payMinor: number;
  payTiming: TutorPayTiming;
  /** On collection only: whether the family has paid for this lesson (never an amount). */
  familyPayment: 'received' | 'pending' | null;
  /** Earned and payable now (on delivery, or on collection and paid). */
  payable: boolean;
  /** Only when the organization lets tutors see it. */
  familyPriceMinor: number | null;
  /** Set when the family price is in another currency than the pay (ADR-026). */
  familyPriceCurrency?: string;
  /** Staff only, for a tutor paid in another currency: the pay in the billing currency. */
  billingEquivalentMinor?: number;
  /** The month was approved: pay is fixed and any later change is an adjustment. */
  locked: boolean;
}

export interface TutorEarningAdjustmentVM {
  key: string;
  startAt: string;
  learnerName: string | null;
  /** The month whose approved pay this corrects (YYYY-MM). */
  forMonth: string;
  deltaMinor: number;
  reason: string;
  /** Staff only, for a tutor paid in another currency: the change in the billing currency. */
  billingEquivalentMinor?: number;
}

export interface TutorCoverUpOwedVM {
  id: string;
  startAt: string;
  learnerName: string | null;
  missingMinutes: number;
  deadline: string;
  status: 'owed' | 'scheduled';
  scheduledFor: string | null;
  overdue: boolean;
}

export interface TutorEarningsTotalsVM {
  earnedMinor: number;
  pendingMinor: number;
  scheduledMinor: number;
  payableMinor: number;
  waitingMinor: number;
  adjustmentsMinor: number;
  notPaidCount: number;
}

export interface TutorEarningsPeriodVM {
  /** YYYY-MM */
  month: string;
  currency: string;
  totals: TutorEarningsTotalsVM;
  /** Staff only, when `currency` is a pay currency other than the billing currency. */
  billingCurrency?: string;
  /** The same totals in `billingCurrency`, at each month's locked rate. */
  billingTotals?: TutorEarningsTotalsVM;
  payable: TutorEarningLessonVM[];
  waitingForFamilyPayment: TutorEarningLessonVM[];
  /** Pending, scheduled and not-paid lessons. */
  other: TutorEarningLessonVM[];
  adjustments: TutorEarningAdjustmentVM[];
}

export interface TutorPayoutVM {
  id: string;
  tutorProfileId: string;
  tutorName: string | null;
  currency: string;
  amountMinor: number;
  paidOn: string;
  method: TutorPayoutMethod;
  reference: string | null;
  periodMonth: string | null;
  note: string | null;
  createdAt: string;
  /** Set when staff voided the payout; it no longer counts as paid out. */
  voided: { at: string; reason: string } | null;
  /** The voided payout this one corrects, if any. */
  replacesPayoutId: string | null;
  /** The payout that corrected this one, if any. */
  replacedByPayoutId: string | null;
}

export type TutorPayoutMethod = 'bank_transfer' | 'cash' | 'cheque' | 'payroll' | 'other';

export interface TutorEarningsVM {
  tutorProfileId: string;
  periods: TutorEarningsPeriodVM[];
  coverUpsOwed: TutorCoverUpOwedVM[];
  payouts: TutorPayoutVM[];
}

/**
 * Staff: one tutor's earnings (`GET /billing/:orgId/tutor-earnings/tutors/:tutorProfileId`),
 * for `billing.view` from the role or from a team that looks after the tutor (ADR-037).
 */
export interface StaffTutorEarningsVM extends TutorEarningsVM {
  /**
   * Whether the periods show what families pay. Only with `billing.view` from the role:
   * family prices give away the academy's margin, which stays with the role.
   */
  showsFamilyPrice: boolean;
}

/** Staff: one row per tutor and pay currency for a month. */
export interface TutorEarningsReportRowVM {
  tutorProfileId: string;
  tutorName: string | null;
  /** The currency the tutor is paid in; payouts are recorded in it. */
  currency: string;
  totals: TutorEarningsTotalsVM;
  /** Set when `currency` isn't the billing currency (ADR-026). */
  billingCurrency?: string;
  /** The totals in `billingCurrency`, at each month's locked rate. */
  billingTotals?: TutorEarningsTotalsVM;
  paidOutMinor: number;
  lessonCount: number;
}

export interface TutorEarningsReportVM {
  month: string;
  rows: TutorEarningsReportRowVM[];
}

export interface TutorEarningsExportVM {
  filename: string;
  /** Tutors left out because their month isn't approved for payment (ADR-044). */
  notApproved: string[];
  csv: string;
}

export type MarginReportGroup = 'tutor' | 'subject' | 'classroom';

export interface MarginReportLossLessonVM {
  chargeId: string;
  startAt: string;
  tutorName: string | null;
  learnerName: string | null;
  marginMinor: number;
  discountMinor: number;
}

export interface MarginReportRowVM {
  groupId: string | null;
  groupName: string | null;
  currency: string;
  lessonCount: number;
  familyPriceMinor: number;
  tutorPayMinor: number;
  marginMinor: number;
  discountMinor: number;
  /** Tutor shares the academy paid for forgiven late cancellations (#370). */
  lateCancelCostMinor: number;
  /** Margin less discounts and late-cancel shares; negative when the academy lost money. */
  netMarginMinor: number;
  lossLessonCount: number;
}

export interface MarginReportVM {
  month: string;
  groupBy: MarginReportGroup;
  rows: MarginReportRowVM[];
  lossLessons: MarginReportLossLessonVM[];
}

export type CoverUpStatus = 'owed' | 'scheduled' | 'confirmed' | 'credited' | 'cancelled';

export interface StaffCoverUpVM {
  id: string;
  enrollmentId: string;
  startAt: string;
  learnerName: string | null;
  originalTutorProfileId: string;
  originalTutorName: string | null;
  coveringTutorProfileId: string;
  coveringTutorName: string | null;
  currency: string;
  missingMinutes: number;
  owedPayMinor: number;
  familyShareMinor: number;
  coveringPayMinor: number | null;
  /** Set when the covering tutor is paid in another currency (ADR-026). */
  coveringPayCurrency?: string | null;
  /** The covering tutor's pay in `coveringPayCurrency`. */
  coveringPayLocalMinor?: number | null;
  deadline: string;
  status: CoverUpStatus;
  scheduledFor: string | null;
  overdue: boolean;
}

export interface StaffCoverUpsVM {
  coverUps: StaffCoverUpVM[];
}

export type CoverUpAction = 'schedule' | 'confirm' | 'credit';

export interface ResolveCoverUpPayload {
  action: CoverUpAction;
  reason: string;
  coveringTutorProfileId?: string;
  scheduledFor?: string;
  /** schedule: move the deadline (YYYY-MM-DD). */
  deadline?: string;
}

/**
 * Who says a paid lesson took place (ADR-044). A tutor is paid for the lesson, so their
 * word alone is worth a look before the money goes out.
 */
export type TutorPayoutEvidence =
  /** The student or a parent confirmed it. */
  | 'family'
  /** Staff confirmed it or recorded what happened. */
  | 'staff'
  | 'tutor_only'
  | 'nobody'
  /** Pay that needs no confirmation, such as a late cancellation. */
  | 'not_needed';

export interface TutorPayoutReviewLessonVM {
  key: string;
  kind: TutorEarningKind;
  startAt: string;
  learnerName: string | null;
  classroomTitle: string | null;
  minutes: number;
  payMinor: number;
  evidence: TutorPayoutEvidence;
  /** Somebody reported the lesson as wrongly marked complete. */
  reported: boolean;
}

/** One tutor's month in one currency, as staff check it before paying (ADR-044). */
export interface TutorPayoutReviewVM {
  tutorProfileId: string;
  tutorName: string | null;
  currency: string;
  payableMinor: number;
  paidOutMinor: number;
  lessons: TutorPayoutReviewLessonVM[];
  adjustments: TutorEarningAdjustmentVM[];
  /** Past lessons nobody confirmed: not paid until somebody does. */
  unconfirmedCount: number;
  /** Lessons with a problem or an absence staff still have to decide. */
  onHoldCount: number;
  /** Identifies exactly what is shown; approving sends it back. */
  fingerprint: string;
  /** The latest approval; `current` is false once the lessons or amounts changed. */
  approval: {
    approvedAt: string;
    approvedByName: string | null;
    approvedMinor: number;
    note: string | null;
    current: boolean;
  } | null;
}

export interface TutorPayoutReviewsVM {
  month: string;
  reviews: TutorPayoutReviewVM[];
}

export interface ApproveTutorPayoutPayload {
  tutorProfileId: string;
  currency: string;
  /** YYYY-MM */
  month: string;
  fingerprint: string;
  note?: string;
}

export interface RecordTutorPayoutPayload {
  tutorProfileId: string;
  currency: string;
  amountMinor: number;
  paidOn: string;
  method: TutorPayoutMethod;
  reference?: string;
  periodMonth?: string;
  note?: string;
}

/**
 * TASK-031: void a recorded payout that was wrong. A payout is never edited;
 * with `replacement`, the corrected payout is recorded in the same step and
 * points at the one it replaces. The replacement is for the same tutor.
 */
export interface VoidTutorPayoutPayload {
  reason: string;
  replacement?: Omit<RecordTutorPayoutPayload, 'tutorProfileId'>;
}

export interface TutorPayTimingOverrideVM {
  id: string;
  scope: 'tutor' | 'classroom';
  tutorProfileId: string | null;
  classroomId: string | null;
  name: string | null;
  payTiming: TutorPayTiming;
  effectiveFrom: string;
  reason: string;
  createdAt: string;
}

export interface PublishPayTimingOverridePayload {
  scope: 'tutor' | 'classroom';
  tutorProfileId?: string;
  classroomId?: string;
  payTiming: TutorPayTiming;
  effectiveFrom: string;
  reason: string;
}
