/**
 * Staff lesson changes (TASK-014, TASK-015) and effective-dated classroom
 * changes (TASK-016). Dates are billing-timezone calendar dates (YYYY-MM-DD);
 * instants are ISO strings; amounts are integer minor units.
 */

export const LESSON_CANCELLED_BY = ['family', 'tutor'] as const;
export type LessonCancelledBy = (typeof LESSON_CANCELLED_BY)[number];

export type LessonCancellationKind = 'family_on_time' | 'family_late' | 'tutor';

export const ATTENDANCE_CORRECTIONS = [
  'completed',
  'no_show',
  'tutor_absent',
  'did_not_happen',
] as const;
export type AttendanceCorrection = (typeof ATTENDANCE_CORRECTIONS)[number];

export interface CancelLessonPayload {
  occurrenceKey: string;
  cancelledBy: LessonCancelledBy;
  reason: string;
  operationKey: string;
}

export interface CorrectAttendancePayload {
  occurrenceKey: string;
  correction: AttendanceCorrection;
  /** For `completed` when the lesson ran short. */
  verifiedMinutes?: number;
  reason: string;
}

export interface ScheduleMakeUpPayload {
  occurrenceKey: string;
  startAt: string;
  endAt: string;
  reason: string;
  operationKey: string;
}

export interface FamilySkipPreviewVM {
  cutoffAt: string;
  cancellation: LessonCancellationKind;
  billable: boolean;
  /** True when this month's late-cancel allowance covers it: no charge (#370). */
  coveredByAllowance: boolean;
  /** Last date to take the make-up; null when the skip earns none. */
  makeUpBy: string | null;
  estimatedCreditReturnMinor: number;
  currency: string;
}

export interface ConfirmFamilySkipPayload {
  occurrenceKey: string;
  operationKey: string;
  expectedBillable: boolean;
  /** Whether the family was told this uses a free late cancellation; refused when it no longer holds. */
  expectedUsesAllowance?: boolean;
}

/** The introductory offer's "not a fit" guarantee for one classroom (ADR-017). */
export interface IntroductoryGuaranteeVM {
  available: boolean;
  /** Open until the first paid lesson starts; null when none is scheduled. */
  availableUntil: string | null;
  /** Unused paid credit for this class that would be requested back. */
  refundMinor: number;
  currency: string;
}

export interface IntroductoryGuaranteeResultVM {
  refundMinor: number;
  currency: string;
  /** False when nothing was paid, or the credit was kept because the request failed. */
  refundRequested: boolean;
}

/** Family wording of the guarantee, shared by web and mobile. */
export const INTRODUCTORY_GUARANTEE_COPY = {
  question: 'Not the right fit?',
  intro:
    'You can stop before the first paid lesson. You won’t be charged for the free lesson.',
  action: 'End this class',
  confirm: 'Yes, end this class',
  keep: 'Keep this class',
  /** `refund` is the formatted amount, or null when nothing was paid. */
  consequence: (refund: string | null) =>
    refund
      ? `This ends the weekly class and asks the academy to refund ${refund}. Credit for your other classes is not affected.`
      : 'This ends the weekly class. There is nothing to pay.',
  done: (refund: string | null, refundRequested: boolean) =>
    !refund
      ? 'This class has ended. There is nothing to pay.'
      : refundRequested
        ? `This class has ended. Your ${refund} refund request was sent to the academy.`
        : `This class has ended. ${refund} is in your credit; you can request a refund from Billing.`,
} as const;

export interface FamilyUpcomingLessonVM {
  occurrenceKey: string;
  startAt: string;
  endAt: string;
}

/** A cancelled lesson the family can still rebook at no extra cost (#370). */
export interface FamilyMakeUpVM extends FamilyUpcomingLessonVM {
  /** Last date the make-up can be taught (YYYY-MM-DD, billing timezone). */
  makeUpBy: string;
}

/** Family wording of the late-cancel allowance, shared by web and mobile. `by` is a formatted date. */
export const LATE_CANCEL_ALLOWANCE_COPY = {
  preview: (by: string | null) =>
    by
      ? `It’s a late cancellation, but this one is on us. You won’t be charged, and you can pick a make-up time until ${by}.`
      : 'It’s a late cancellation, but this one is on us. You won’t be charged.',
  available: (lesson: string, by: string) =>
    `Make-up for ${lesson}: choose a time until ${by}. If you don’t, nothing is charged.`,
  terms: (perMonth: number) =>
    `Life happens: ${perMonth === 1 ? 'one late cancellation' : `${perMonth} late cancellations`} per class each month ${perMonth === 1 ? 'is' : 'are'} not charged.`,
  /** Booking terms when the tutor's late moves count. */
  moveTerms: 'Moving a lesson after the cutoff counts as a late cancellation.',
  moveUses:
    'It’s a late change, so this move uses one of this month’s free late cancellations. You won’t be charged extra.',
  moveRefused:
    'It’s too late to move this lesson, and this month’s free late cancellations are used. You can keep it or skip it.',
} as const;

/** A calendar date (YYYY-MM-DD) as families read it, without timezone shifts. */
export function formatCalendarDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export interface ConfirmFamilyReschedulePayload {
  occurrenceKey: string;
  startAt: string;
  operationKey: string;
  /** What the family was told; the move is refused when it no longer holds. Absent means false. */
  expectedUsesAllowance?: boolean;
}

/** What moving one lesson means for the family, before they pick a time (ADR-020). */
export interface FamilyMovePreviewVM {
  /** False when the move is late, counts, and the month's allowance is used. */
  allowed: boolean;
  /** True when the move uses one of the month's free late cancellations. */
  usesAllowance: boolean;
  cutoffAt: string;
}

export interface LessonChangeResultVM {
  /** Credit returned by the settled skip, when available. */
  creditReturnedMinor?: number;
  changeId: string;
  enrollmentId: string;
  occurrenceKey: string;
  kind: 'cancellation' | 'makeup' | 'attendance';
  cancellation: LessonCancellationKind | null;
  /** Whether the family is charged under the snapshotted policy. */
  billable: boolean | null;
  /** The cutoff the cancellation was judged against. */
  cutoffAt: string | null;
  replacementStartAt: string | null;
  /** Lesson credit put back on the lesson when a make-up replaced a released one. */
  reservedAgainMinor: number;
  /** The lesson's billing status after the change, when it was evaluated. */
  billingStatus: string | null;
}

export const ENROLLMENT_CHANGE_KINDS = [
  'tutor',
  'time',
  'subject',
  'pause',
  'resume',
  'withdrawal',
  'billing_family',
] as const;
export type EnrollmentChangeKind = (typeof ENROLLMENT_CHANGE_KINDS)[number];

export interface EnrollmentChangeInput {
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  tutorProfileId?: string;
  subjectId?: string;
  billingFamilyId?: string;
  /** Tutor or subject change: use the new rate instead of the classroom's (REQ-019). */
  applyNewRate?: boolean;
  /** Time change: the first new lesson's start and end. */
  newStartAt?: string;
  newEndAt?: string;
  /** Pause: the first lesson date back. */
  resumeOn?: string;
  /** Withdrawal: refund unused credit, or keep it for other classrooms. */
  creditChoice?: 'refund' | 'keep';
}

export interface ApplyEnrollmentChangePayload extends EnrollmentChangeInput {
  reason: string;
  operationKey: string;
}

export interface EnrollmentChangeLessonVM {
  occurrenceKey: string;
  startAt: string;
  /** The lesson after the change; null when it is cancelled or released. */
  newStartAt: string | null;
  currentPriceMinor: number | null;
  newPriceMinor: number | null;
  reservedMinor: number;
}

export type EnrollmentChangeRefusal =
  | 'effective_date_past'
  | 'classroom_not_active'
  | 'no_change'
  | 'missing_detail'
  | 'schedule_conflict'
  | 'no_lessons_affected'
  | 'not_paused'
  | 'no_rate';

export interface EnrollmentChangePreviewVM {
  enrollmentId: string;
  classroomTitle: string | null;
  currency: string;
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  lessons: EnrollmentChangeLessonVM[];
  /** Credit returned to the family's available credit (no Stripe refund). */
  releasedCreditMinor: number;
  /** Unused credit a withdrawal can refund. */
  refundableCreditMinor: number;
  /** When the weekly slot is freed for other families; null when it is kept. */
  slotReleasedOn: string | null;
  conflicts: Array<{ startAt: string; endAt: string }>;
  refusal: EnrollmentChangeRefusal | null;
  history: EnrollmentChangeHistoryVM[];
}

export interface EnrollmentChangeHistoryVM {
  changeId: string;
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  reason: string;
  releasedCreditMinor: number;
  createdAt: string;
}

export interface EnrollmentChangeResultVM {
  changeId: string;
  preview: EnrollmentChangePreviewVM;
  refundRequestId: string | null;
}

/** TASK-015: lesson changes billing has not finished applying. */
export interface LessonAdjustmentsVM {
  /** Billed on an issued bill; the correction goes on the family's next bill. */
  pending: Array<{
    enrollmentId: string;
    occurrenceKey: string;
    documentId: string;
    documentNumber: number | null;
    billedMinor: number;
    currentMinor: number;
    currency: string;
  }>;
  /** Lessons billing could not post; retried every 15 minutes. */
  failed: Array<{
    enrollmentId: string;
    occurrenceKey: string;
    attempts: number;
    lastError: string | null;
  }>;
}
