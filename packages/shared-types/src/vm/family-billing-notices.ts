/**
 * Family billing communication (TASK-017, TASK-022, TASK-023): the combined
 * monthly family statement, past-due decisions staff record for a classroom,
 * and pay-after bookings from a family with a past-due balance that wait for
 * staff approval. Amounts are integer minor units; dates are YYYY-MM-DD in the
 * organization's billing timezone.
 */
import type { FamilyOpenItemVM } from './family-billing';
import type { TutoringPaymentOption } from './tutoring-booking';

export interface FamilyStatementClassroomVM {
  enrollmentId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  paymentOption: TutoringPaymentOption;
  status: 'active' | 'paused';
  /** Pay after lessons: the month's lessons bill for this classroom. */
  billedMinor: number;
  billedLessonCount: number;
  /** Lesson credit: next month's top-up for this classroom. */
  topUpMinor: number;
  topUpLessonCount: number;
  /** Credit set aside for this classroom's upcoming lessons. */
  reservedCreditMinor: number;
}

export interface FamilyStatementLearnerVM {
  learnerProfileId: string | null;
  learnerName: string | null;
  classrooms: FamilyStatementClassroomVM[];
}

/** A lesson that falls on the 1st, when that month's top-up is also due. */
export interface FirstOfMonthLessonVM {
  learnerName: string | null;
  classroomTitle: string | null;
  startAt: string;
  billingDate: string;
}

/**
 * "Family statement, December" (REQ-011): one per billing family and currency
 * each month, covering every learner and classroom on both payment options.
 * It summarizes open documents and is never itself payable, so nothing is
 * collected twice: **Pay all due** pays the open items.
 */
export interface FamilyStatementVM {
  familyId: string;
  familyName: string | null;
  currency: string;
  /** The month that closed, YYYY-MM. */
  month: string;
  /** The month the top-ups are for, YYYY-MM. */
  nextMonth: string;
  learners: FamilyStatementLearnerVM[];
  openItems: FamilyOpenItemVM[];
  totalDueMinor: number;
  creditAvailableMinor: number;
  nextDueDate: string | null;
  gracePeriodDays: number;
  /** The last day of grace for the earliest open item. */
  graceEndsOn: string | null;
  firstOfMonthLessons: FirstOfMonthLessonVM[];
  /** What happens to lessons while something is unpaid, in §1.1 wording. */
  whileUnpaid: string[];
}

export type PastDueDecision = 'pause' | 'release' | 'move_to_credit';

export const PAST_DUE_DECISIONS: readonly PastDueDecision[] = [
  'pause',
  'release',
  'move_to_credit',
] as const;

/** A classroom whose family has a top-up or bill past its due date (TASK-017). */
export interface PastDueClassroomVM {
  enrollmentId: string;
  familyId: string;
  familyName: string | null;
  learnerName: string | null;
  classroomTitle: string | null;
  paymentOption: TutoringPaymentOption;
  status: 'active' | 'paused';
  currency: string;
  pastDueMinor: number;
  /** The earliest past-due date for the family. */
  oldestDueDate: string;
  /** Past the grace period: staff should decide. */
  pastGrace: boolean;
  lastDecision: {
    decision: PastDueDecision;
    reason: string;
    decidedAt: string;
  } | null;
}

/** A pay-after booking held for staff because the family has a past-due balance. */
export interface BookingApprovalRequestVM {
  holdId: string;
  familyId: string;
  familyName: string | null;
  learnerName: string | null;
  requestedByAccountId: string;
  termsVersion: string;
  requestedAt: string;
  expiresAt: string;
  pastDueMinor: number;
  currency: string;
}

export interface PastDueOverviewVM {
  classrooms: PastDueClassroomVM[];
  approvals: BookingApprovalRequestVM[];
}

export interface RecordPastDueDecisionPayload {
  decision: PastDueDecision;
  reason: string;
  /** Required for `move_to_credit`: idempotency for the payment option switch. */
  operationKey?: string;
  /** For `move_to_credit`; defaults to the next 1st. */
  effectiveFrom?: string;
}

/**
 * TASK-017: pause or release a past-due classroom so the decision takes effect.
 * Pause cancels the classroom's lessons from today until `resumeOn` (releasing
 * their reserved credit and telling the family); release puts the paused
 * lessons back from today. `operationKey` makes a retry safe.
 */
export interface EnforcePastDueDecisionPayload {
  decision: 'pause' | 'release';
  reason: string;
  /** Pause only: the first lesson date back (YYYY-MM-DD). */
  resumeOn?: string;
  operationKey: string;
}

export interface EnforcePastDueDecisionResultVM {
  enrollmentId: string;
  decision: 'pause' | 'release';
  status: 'active' | 'paused';
  /** The classroom change that moved the lessons, when there was one. */
  changeId: string | null;
}

/** The refusal code a pay-after confirmation gets while the family is past due. */
export const PAST_DUE_APPROVAL_CODE = 'past_due_needs_approval';

/** Family-facing wording for statements and the past-due refusal (§1.1). */
export const FAMILY_BILLING_NOTICE_COPY = {
  statementTitle: (monthLabel: string) => `Family statement, ${monthLabel}`,
  pastDueBooking:
    'Your family has a payment past due, so a staff member will review this booking. We are holding the time and will let you know.',
  whileUnpaidCredit:
    'Lesson credit: lessons already covered by credit go ahead. If a top-up is still unpaid when a lesson starts, the learner can keep joining during the allowance, then adds credit to join.',
  whileUnpaidAfter: (graceDays: number) =>
    `Pay after lessons: lessons continue for ${graceDays} days after a bill's due date. After that, staff may pause the classroom until the bill is paid.`,
  firstOfMonth: (learner: string | null, classroom: string | null, date: string) =>
    `${learner ?? 'A learner'} has a lesson on ${date}${classroom ? ` (${classroom})` : ''}, the day the top-up is due. Pay before the lesson so it is covered.`,
} as const;
