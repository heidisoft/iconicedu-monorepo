/**
 * Staff billing operations contracts: refund approval (TASK-012), booking
 * checkout exceptions (TASK-024) and classroom activation (TASK-041).
 * Amounts are integer minor units.
 */
import type { TutoringPaymentOption } from './tutoring-booking';

export type RefundRequestStatus =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'completed';

export interface StaffRefundPortionVM {
  id: string;
  method: 'stripe' | 'manual';
  paymentIntentId: string | null;
  providerRefundId: string | null;
  failureReason: string | null;
  manualReference: string | null;
  amountMinor: number;
  status: 'pending' | 'succeeded' | 'manual_payout_required' | 'paid_out';
  sentAt: string | null;
}

export interface StaffRefundRequestVM {
  id: string;
  status: RefundRequestStatus;
  origin: string;
  amountMinor: number;
  currency: string;
  requestReason: string | null;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  sendBy: string | null;
  completedAt: string | null;
  /** Approved and past the organization's refund target. */
  overdue: boolean;
  portions: StaffRefundPortionVM[];
}

export interface StaffRefundRequestsVM {
  refunds: StaffRefundRequestVM[];
}

export type BookingCheckoutExceptionKind =
  | 'settlement_failed'
  | 'paid_after_hold_ended'
  | 'lessons_not_reserved';

export interface BookingCheckoutExceptionVM {
  attemptId: string;
  holdId: string;
  payerAccountId: string;
  amountMinor: number;
  currency: string;
  paymentVerifiedAt: string;
  settledAt: string | null;
  kind: BookingCheckoutExceptionKind;
  enrollmentId: string | null;
  unreservedLessonCount: number;
  settlementAttempts: number;
  lastError: string | null;
  stripePaymentIntentId: string | null;
}

export interface BookingCheckoutExceptionsVM {
  exceptions: BookingCheckoutExceptionVM[];
}

export type ClassroomActivationIssue =
  | 'several_tutors'
  | 'no_learner'
  | 'no_tutor'
  | 'no_billing_family'
  | 'multiple_billing_families'
  | 'no_schedule'
  | 'subject_not_in_catalog'
  | 'not_offered'
  | 'no_grade'
  | 'no_rate';

/** What staff read for each issue: in the activation list and when activating is refused. */
export const ACTIVATION_ISSUE_LABELS: Record<ClassroomActivationIssue, string> = {
  several_tutors: 'More than one tutor: billing pays one tutor per class',
  no_learner: 'No learner',
  no_tutor: 'No tutor',
  no_billing_family: 'No family with a billing guardian',
  multiple_billing_families: 'Several billing families: choose the payer',
  no_schedule: 'No schedule',
  subject_not_in_catalog: 'Subject not in the catalog',
  not_offered: 'Subject not offered for booking',
  no_grade: 'Add the student’s grade in their profile first',
  no_rate: 'No rate in effect',
};

/** One student of a classroom awaiting billing; a group class has one for each (ADR-042 §4). */
export interface ClassroomActivationPreviewVM {
  learningSpaceId: string;
  title: string;
  learnerProfileId: string | null;
  learnerName: string | null;
  /** More than one student is in the class. From today on, each is started on their own. */
  group: boolean;
  tutorProfileId: string | null;
  subjectId: string | null;
  billingFamilyIds: string[];
  currency: string | null;
  paymentOption: TutoringPaymentOption | null;
  proposedBillingStartDate: string | null;
  lessonMinutes: number | null;
  lessonPrice: { familyPriceMinor: number; tutorPayMinor: number } | null;
  issues: ClassroomActivationIssue[];
  ready: boolean;
}

/** How far back a classroom can start billing, as for changing older attendance (ADR-045). */
export const PAST_BILLING_MONTHS = 3;

/** The earliest day a classroom can start billing from, given today (both YYYY-MM-DD). */
export function earliestBillingStart(today: string) {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - PAST_BILLING_MONTHS, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - PAST_BILLING_MONTHS, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * How lessons taught before the class's regular billing are paid (ADR-045):
 * on a lessons bill, or from credit for money the family already paid.
 */
export type PastLessonsPayment = 'bill' | 'credit';

/** A classroom started from the list with nothing charged yet: earlier lessons can be brought in. */
export interface ActivatedClassroomVM {
  learningSpaceId: string;
  title: string;
  /** The first day billed now, YYYY-MM-DD. */
  billingStartDate: string;
  students: Array<{
    learnerProfileId: string;
    learnerName: string | null;
    billingFamilyId: string;
    currency: string;
    pastLessonsPayment: PastLessonsPayment | null;
  }>;
}

export interface ClassroomActivationDryRunVM {
  generatedAt: string;
  /** Today in the billing timezone, YYYY-MM-DD; null before billing is set up. */
  today: string | null;
  truncated: boolean;
  summary: { classrooms: number; ready: number };
  manualChecks: string[];
  classrooms: ClassroomActivationPreviewVM[];
  activated: ActivatedClassroomVM[];
}

/** One student's payer, plan and credit. */
export interface ActivateStudentPayload {
  /** The student to start; needed when several of the class await billing. */
  learnerProfileId?: string;
  billingFamilyId: string;
  paymentOption?: TutoringPaymentOption;
  payingGuardianAccountId?: string;
  termsVersion?: string;
  openingCreditMinor?: number;
  openingCreditReference?: string;
  /** Only with a billing start in the past; `bill` unless given. */
  pastLessonsPayment?: PastLessonsPayment;
}

export interface ActivateClassroomPayload extends ActivateStudentPayload {
  /** The first day billed. Before today, a group class starts every student together. */
  billingStartDate?: string;
  /** With a start in the past: when the class begins its own plan. The next 1st unless given. */
  regularBillingFrom?: string;
  /** The other students of a group class, started in the same step. */
  classmates?: ActivateStudentPayload[];
  /** Staff checked that recorded payment link payments were for something else. */
  pastPaymentsReviewed?: boolean;
  legacyCollectionClosed: boolean;
  reason: string;
}

/** Moves the first day billed of an activated classroom back. */
export interface AddEarlierLessonsPayload {
  billingStartDate: string;
  students: PastLessonsStudentPayload[];
  pastPaymentsReviewed?: boolean;
  legacyCollectionClosed: boolean;
  reason: string;
}

export interface PastLessonsStudentPayload {
  learnerProfileId: string;
  billingFamilyId: string;
  pastLessonsPayment: PastLessonsPayment;
  openingCreditMinor?: number;
  openingCreditReference?: string;
}

export interface PreviewPastLessonsPayload {
  billingStartDate: string;
  regularBillingFrom?: string;
  pastPaymentsReviewed?: boolean;
  students: PastLessonsStudentPayload[];
}

export type PastLessonStatus =
  /** Will be charged. */
  | 'charged'
  /** Someone answered, and the rules say no charge. */
  | 'not_charged'
  /** Reported as a problem, or attendance staff's answer waits for a decision. */
  | 'on_hold'
  | 'unanswered'
  /** Before regular billing starts, but not taught yet. */
  | 'upcoming';

export interface PastLessonVM {
  learnerProfileId: string;
  learnerName: string | null;
  startAt: string;
  /** In the billing timezone, YYYY-MM-DD. */
  billingDate: string;
  status: PastLessonStatus;
  /** What the lesson costs, also when it isn't charged yet; null when it can't be priced. */
  priceMinor: number | null;
  tutorPayMinor: number | null;
}

export type PastLessonsBlockerCode =
  | 'no_price'
  | 'other_tutor'
  | 'credit_short'
  | 'payment_link';

export interface PastLessonsBlocker {
  code: PastLessonsBlockerCode;
  learnerProfileId: string;
  message: string;
}

export interface PastLessonsStudentVM {
  learnerProfileId: string;
  learnerName: string | null;
  currency: string;
  payment: PastLessonsPayment;
  chargedCount: number;
  chargedMinor: number;
  tutorPayMinor: number;
  /** Lessons with no final answer yet: charged only once confirmed. */
  openCount: number;
  openMinor: number;
  /** The bills these lessons go on, oldest first; empty when paid from credit. */
  bills: Array<{
    month: string;
    preparedFrom: string;
    lessons: number;
    totalMinor: number;
  }>;
}

/** What starting from a past date would charge. Nothing is saved (ADR-045 §4). */
export interface PastLessonsPreviewVM {
  learningSpaceId: string;
  billingStartDate: string;
  regularBillingFrom: string;
  lessons: PastLessonVM[];
  students: PastLessonsStudentVM[];
  /** Each must be fixed before the classroom can start from this date. */
  blockers: PastLessonsBlocker[];
}

export interface ClassroomActivationResultVM {
  /** The first student's enrollment. */
  enrollmentId: string;
  learningSpaceId: string;
  paymentOption: TutoringPaymentOption;
  billingStartDate: string;
  /** Null when no lesson before today is billed. */
  regularBillingFrom: string | null;
  openingCreditMinor: number;
  /** Lessons that will be charged from before today. */
  pastLessons: number;
}
