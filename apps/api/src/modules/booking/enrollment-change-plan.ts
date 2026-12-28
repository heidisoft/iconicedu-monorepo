import type {
  EnrollmentChangeInput,
  EnrollmentChangeRefusal,
} from '@iconicedu/shared-types';

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

/** The iCalendar weekday of a local calendar date (YYYY-MM-DD). */
export function weekdayOf(localDate: string) {
  return WEEKDAYS[new Date(`${localDate}T00:00:00Z`).getUTCDay()]!;
}

/**
 * Whether a dated classroom change can be recorded (TASK-016). Changes never
 * start in the past, so lessons already taught keep their tutor, time and
 * rate; each kind needs its own detail.
 */
export function enrollmentChangeRefusal(input: {
  change: EnrollmentChangeInput;
  today: string;
  status: string;
  current: {
    tutorProfileId: string;
    subjectId: string;
    familyId: string;
    /** The currency the class bills in on the date (ADR-035). */
    currency?: string;
    /** The grade the class is recorded for (ADR-043). */
    gradeId?: string | null;
  };
  /** The learner's families with a billing guardian (DEP-006). */
  eligibleFamilyIds?: readonly string[];
  /** Local date of the first new lesson, for a time change. */
  newStartLocalDate?: string | null;
}): EnrollmentChangeRefusal | null {
  const { change } = input;
  // A paused class moves currency and grade too, so it resumes at the right price.
  const movable =
    input.status === 'active' ||
    ((change.kind === 'billing_currency' || change.kind === 'grade') &&
      input.status === 'paused');
  if (!movable) return 'classroom_not_active';
  if (change.effectiveFrom < input.today) return 'effective_date_past';
  switch (change.kind) {
    case 'tutor':
      if (!change.tutorProfileId) return 'missing_detail';
      if (change.tutorProfileId === input.current.tutorProfileId) return 'no_change';
      return null;
    case 'subject':
      if (!change.subjectId) return 'missing_detail';
      if (change.subjectId === input.current.subjectId) return 'no_change';
      return null;
    case 'billing_family':
      if (!change.billingFamilyId) return 'missing_detail';
      if (change.billingFamilyId === input.current.familyId) return 'no_change';
      if (
        input.eligibleFamilyIds &&
        !input.eligibleFamilyIds.includes(change.billingFamilyId)
      )
        return 'missing_detail';
      return null;
    case 'time':
      if (!change.newStartAt || !change.newEndAt) return 'missing_detail';
      if (Date.parse(change.newEndAt) <= Date.parse(change.newStartAt))
        return 'missing_detail';
      if (!input.newStartLocalDate || input.newStartLocalDate < change.effectiveFrom)
        return 'missing_detail';
      return null;
    case 'pause':
      if (!change.resumeOn || change.resumeOn <= change.effectiveFrom)
        return 'missing_detail';
      return null;
    case 'withdrawal':
      if (!change.creditChoice) return 'missing_detail';
      return null;
    case 'resume':
      return null;
    case 'grade':
      if (!change.gradeId) return 'missing_detail';
      if (change.gradeId === input.current.gradeId) return 'no_change';
      return null;
    case 'billing_currency':
      if (!change.currency) return 'missing_detail';
      if (change.currency === input.current.currency) return 'no_change';
      return null;
  }
}

/**
 * Moves released credit onto replacement lessons in date order, each up to
 * the amount its old lesson held, never more than was released (TASK-016).
 * Whatever is not moved stays available to the family.
 */
export function planReservationMoves(
  released: ReadonlyArray<{ reservedMinor: number }>,
  replacements: ReadonlyArray<{ occurrenceKey: Date }>,
): Array<{ occurrenceKey: Date; amountMinor: number }> {
  return replacements.flatMap((replacement, index) => {
    const amountMinor = released[index]?.reservedMinor ?? 0;
    return amountMinor > 0
      ? [{ occurrenceKey: replacement.occurrenceKey, amountMinor }]
      : [];
  });
}
