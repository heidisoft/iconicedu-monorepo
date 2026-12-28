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
  /** More than one student is in the class, so each is started on their own. */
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

export interface ClassroomActivationDryRunVM {
  generatedAt: string;
  truncated: boolean;
  summary: { classrooms: number; ready: number };
  manualChecks: string[];
  classrooms: ClassroomActivationPreviewVM[];
}

export interface ActivateClassroomPayload {
  /** The student to start; needed when several of the class await billing. */
  learnerProfileId?: string;
  billingFamilyId: string;
  paymentOption?: TutoringPaymentOption;
  billingStartDate?: string;
  payingGuardianAccountId?: string;
  termsVersion?: string;
  openingCreditMinor?: number;
  openingCreditReference?: string;
  legacyCollectionClosed: boolean;
  reason: string;
}

export interface ClassroomActivationResultVM {
  enrollmentId: string;
  learningSpaceId: string;
  paymentOption: TutoringPaymentOption;
  billingStartDate: string;
  openingCreditMinor: number;
}
