import type { ClassSessionCompletionStatus } from '@prisma/client';

type Completion = {
  status: ClassSessionCompletionStatus;
  resolvedAt: Date | null;
  verifiedMinutes: number | null;
  /** When the row was disputed; a staff resolution after it closes the dispute. */
  disputedAt?: Date | null;
};

export type LessonBillingOutcome =
  | { status: 'outside_billing' | 'waiting' | 'on_hold' | 'not_billable' }
  | { status: 'billable'; chargeMinutes: number; coverUpMinutes: number };

export type StaffResolution = {
  resolvedAt: Date;
  decision:
    | { kind: 'teacher_absent' | 'did_not_happen' | 'student_absent' | 'not_billable' }
    | { kind: 'delivered'; verifiedMinutes: number };
};

/** Classifies one enrolled learner's occurrence using its billing-date and policy snapshots. */
export function resolveLessonBillingOutcome(input: {
  billingDate: string;
  billingStartDate: string;
  scheduledMinutes: number;
  now: Date;
  completions: readonly Completion[];
  shortLessonPolicy: 'cover_up' | 'prorate';
  cancellation?: 'tutor' | 'family_on_time' | 'family_late';
  lateCancellationBillable: boolean;
  noShowBillable: boolean;
  /** Explicit staff decision supplied after the dispute is closed. */
  staffResolution?: StaffResolution;
  /** When attendance staff said something other than a full lesson, for billing staff to decide. */
  attendanceAnsweredAt?: Date;
}): LessonBillingOutcome {
  if (input.billingDate < input.billingStartDate) return { status: 'outside_billing' };
  // A family dispute outranks a tutor confirmation until staff resolve it. A
  // dispute raised after the staff resolution reopens the hold.
  const resolvedAt = input.staffResolution?.resolvedAt.getTime();
  const openDispute = input.completions.some((row) => {
    if (row.status !== 'disputed') return false;
    const raisedAt = (row.disputedAt ?? row.resolvedAt)?.getTime();
    return resolvedAt === undefined || raisedAt === undefined || raisedAt >= resolvedAt;
  });
  if (openDispute) return { status: 'on_hold' };
  const answeredAt = input.attendanceAnsweredAt?.getTime();
  if (answeredAt !== undefined && (resolvedAt === undefined || answeredAt > resolvedAt))
    return { status: 'on_hold' };
  const fullCharge = {
    status: 'billable' as const,
    chargeMinutes: input.scheduledMinutes,
    coverUpMinutes: 0,
  };
  if (input.staffResolution) {
    const { decision, resolvedAt } = input.staffResolution;
    if (input.now.getTime() - resolvedAt.getTime() <= 60_000) {
      return { status: 'waiting' };
    }
    if (decision.kind === 'delivered')
      return priceDelivery(decision.verifiedMinutes, input);
    return decision.kind === 'student_absent' && input.noShowBillable
      ? fullCharge
      : { status: 'not_billable' };
  }
  if (input.cancellation) {
    return input.cancellation === 'family_late' && input.lateCancellationBillable
      ? fullCharge
      : { status: 'not_billable' };
  }

  const settled = input.completions.filter(
    (row) =>
      (row.status === 'confirmed' || row.status === 'auto_confirmed') &&
      row.resolvedAt !== null &&
      input.now.getTime() - row.resolvedAt.getTime() > 60_000,
  );
  if (!settled.length) return { status: 'waiting' };

  // A verified duration takes precedence over a participant's unverified confirmation.
  const deliveredMinutes = Math.min(
    input.scheduledMinutes,
    ...settled.flatMap((row) =>
      row.verifiedMinutes === null ? [] : [row.verifiedMinutes],
    ),
  );
  return priceDelivery(deliveredMinutes, input);
}

function priceDelivery(
  verifiedMinutes: number,
  input: { scheduledMinutes: number; shortLessonPolicy: 'cover_up' | 'prorate' },
): LessonBillingOutcome {
  const deliveredMinutes = Math.min(verifiedMinutes, input.scheduledMinutes);
  return input.shortLessonPolicy === 'prorate'
    ? { status: 'billable', chargeMinutes: deliveredMinutes, coverUpMinutes: 0 }
    : {
        status: 'billable',
        chargeMinutes: input.scheduledMinutes,
        coverUpMinutes: input.scheduledMinutes - deliveredMinutes,
      };
}
