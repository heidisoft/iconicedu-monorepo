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
  estimatedCreditReturnMinor: number;
  currency: string;
}

export interface ConfirmFamilySkipPayload {
  occurrenceKey: string;
  operationKey: string;
  expectedBillable: boolean;
}

export interface FamilyUpcomingLessonVM {
  occurrenceKey: string;
  startAt: string;
  endAt: string;
}

export interface ConfirmFamilyReschedulePayload {
  occurrenceKey: string;
  startAt: string;
  operationKey: string;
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
