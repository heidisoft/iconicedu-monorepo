import type {
  AttendanceCorrection,
  LessonCancellationKind,
  LessonCancelledBy,
} from '@iconicedu/shared-types';

const HOUR_MS = 60 * 60_000;

export interface CancellationPolicy {
  cancellationCutoffHours: number;
  lateCancellationBillable: boolean;
  noShowBillable: boolean;
  /** #370: late family cancellations forgiven per class and billing month. */
  lateCancelAllowancePerMonth: number;
  lateCancelMakeUpDays: number;
  lateCancelTutorShareBps: number;
  /** ADR-020: a late move is judged like a late cancellation. */
  lateMovesCount: boolean;
}

/** The booking's snapshotted policy, with the platform defaults for older bookings. */
export function cancellationPolicyOf(
  snapshot: Record<string, unknown>,
): CancellationPolicy {
  const hours = snapshot.cancellationCutoffHours;
  const count = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
  return {
    cancellationCutoffHours: count(hours, 24),
    lateCancellationBillable: snapshot.lateCancellationBillable === true,
    noShowBillable: snapshot.noShowBillable === true,
    // Classes booked before the allowance existed have none.
    lateCancelAllowancePerMonth: count(snapshot.lateCancelAllowancePerMonth, 0),
    lateCancelMakeUpDays: count(snapshot.lateCancelMakeUpDays, 14),
    lateCancelTutorShareBps: count(snapshot.lateCancelTutorShareBps, 5000),
    lateMovesCount: snapshot.lateMovesCount === true,
  };
}

/**
 * Classifies a cancellation (TASK-014, plan §1.2). A tutor cancellation is
 * never billable. A family cancellation is on time strictly before the cutoff
 * (the lesson start minus the snapshotted cutoff hours); at or after the cutoff
 * it is late, and charged only when the booking's policy says so and the
 * month's allowance does not cover it (#370).
 */
export function classifyCancellation(input: {
  cancelledBy: LessonCancelledBy;
  lessonStartAt: Date;
  now: Date;
  policy: CancellationPolicy;
  /** Late cancellations already forgiven for the class in the lesson's billing month. */
  allowanceUsed?: number;
}): {
  cancellation: LessonCancellationKind;
  cutoffAt: Date;
  billable: boolean;
  covered: boolean;
} {
  const cutoffAt = new Date(
    input.lessonStartAt.getTime() - input.policy.cancellationCutoffHours * HOUR_MS,
  );
  if (input.cancelledBy === 'tutor')
    return { cancellation: 'tutor', cutoffAt, billable: false, covered: false };
  const late = input.now.getTime() >= cutoffAt.getTime();
  // The allowance is for calling ahead; after the start it is a missed lesson.
  const covered =
    late &&
    input.now.getTime() < input.lessonStartAt.getTime() &&
    (input.allowanceUsed ?? 0) < input.policy.lateCancelAllowancePerMonth;
  return {
    cancellation: late ? 'family_late' : 'family_on_time',
    cutoffAt,
    billable: late && !covered && input.policy.lateCancellationBillable,
    covered,
  };
}

/** The staff resolution an attendance correction records for billing. */
export function resolutionOfCorrection(correction: AttendanceCorrection) {
  switch (correction) {
    case 'completed':
      return 'delivered' as const;
    case 'no_show':
      return 'student_absent' as const;
    case 'tutor_absent':
      return 'teacher_absent' as const;
    case 'did_not_happen':
      return 'did_not_happen' as const;
  }
}

export interface Interval {
  startAt: string;
  endAt: string;
}

export function overlaps(left: Interval, right: Interval) {
  return (
    Date.parse(left.startAt) < Date.parse(right.endAt) &&
    Date.parse(right.startAt) < Date.parse(left.endAt)
  );
}

/** The proposed lessons that overlap anything already occupying the tutor or learner. */
export function conflictsOf(
  proposed: readonly Interval[],
  occupied: readonly Interval[],
): Interval[] {
  return proposed.filter((lesson) => occupied.some((busy) => overlaps(lesson, busy)));
}

/**
 * The reservation a make-up can put back on its lesson (TASK-014): the credit
 * the last release took off it, when the family still has that much available.
 * Otherwise nothing moves now and the lesson is reserved by the next top-up or
 * when it is charged.
 */
export function reservationToRestore(input: {
  reservedMinor: number;
  releasedMinor: number;
  availableMinor: number;
}) {
  if (input.reservedMinor > 0 || input.releasedMinor <= 0) return 0;
  return input.releasedMinor <= input.availableMinor ? input.releasedMinor : 0;
}
