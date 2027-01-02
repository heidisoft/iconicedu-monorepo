import {
  emptyLessonTallyCounts,
  type LessonTallyBucket,
  type LessonTallyClassroomVM,
  type LessonTallyCountsVM,
  type LessonTallyLessonVM,
} from '@iconicedu/shared-types';

/**
 * ADR-032 §4: counts one classroom booking's lessons over a period from facts
 * that already exist. Pure: `lesson-tally.reader.ts` gathers the facts.
 *
 * - Planned lessons and outcomes count where the lesson is now.
 * - Moves and cancellations count where the lesson originally was.
 * - Make-ups and cover-ups count where they take place.
 */

export interface TallyEnrollmentFact {
  enrollmentId: string;
  classroomId: string;
  role: 'tutor' | 'family' | 'staff';
  familyId: string;
  title: string | null;
  subject: string | null;
  learnerName: string | null;
  tutorName: string | null;
  timezone: string;
  /** Lessons before the booking's billing start aren't the family's lessons. */
  billingStartDate: string | null;
}

export interface TallyOccurrenceFact {
  scheduleId: string;
  occurrenceKey: Date;
  startAt: Date;
  endAt: Date;
}

export interface TallyChangeFact {
  scheduleId: string;
  occurrenceKey: Date;
  kind: 'cancellation' | 'makeup';
  cancellation: 'family_on_time' | 'family_late' | 'tutor' | null;
  movedBy: 'family' | 'tutor' | 'staff' | null;
  scheduledStartAt: Date;
  scheduledEndAt: Date;
  replacementStartAt: Date | null;
  replacementEndAt: Date | null;
  /** Set when a late change used the month's free allowance. */
  allowanceNumber: number | null;
  /** Set on a free late cancellation the family may make up. */
  makeUpBy: Date | null;
}

export type TallyCompletion = 'completed' | 'disputed' | 'awaiting';

export type TallyResolution =
  | 'delivered'
  | 'teacher_absent'
  | 'did_not_happen'
  | 'student_absent'
  | 'not_billable';

export interface TallyCoverUpFact {
  scheduledFor: Date;
  minutes: number;
}

export interface TallyFacts {
  enrollment: TallyEnrollmentFact;
  occurrences: TallyOccurrenceFact[];
  /** Extra lessons' own schedules, by who booked them (ADR-025). */
  extraSchedules: ReadonlyMap<string, 'family' | 'staff' | 'tutor'>;
  changes: TallyChangeFact[];
  /** By `lessonKey`. */
  completions: ReadonlyMap<string, TallyCompletion>;
  /** Staff's latest decision on a lesson, by occurrence key time. */
  resolutions: ReadonlyMap<number, TallyResolution>;
  /** `lesson_billing_states` that take a date off the booking, by occurrence key time. */
  offBooking: ReadonlySet<number>;
  coverUps: TallyCoverUpFact[];
}

export interface TallyPeriod {
  from: string;
  to: string;
  now: Date;
}

export const lessonKey = (scheduleId: string, occurrenceKey: Date) =>
  `${scheduleId}|${occurrenceKey.toISOString()}`;

const localDate = (instant: Date, timezone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);

const RESOLVED_AS: Record<TallyResolution, LessonTallyBucket> = {
  delivered: 'outcome.tookPlace',
  student_absent: 'outcome.learnerAbsent',
  teacher_absent: 'outcome.tutorAbsent',
  did_not_happen: 'outcome.didNotHappen',
  not_billable: 'outcome.didNotHappen',
};

const COMPLETED_AS: Record<TallyCompletion, LessonTallyBucket> = {
  completed: 'outcome.tookPlace',
  disputed: 'outcome.inReview',
  awaiting: 'outcome.awaiting',
};

const CANCELLED_AS = (change: TallyChangeFact): LessonTallyBucket | null => {
  switch (change.cancellation) {
    case 'family_on_time':
      return 'cancelled.familyOnTime';
    case 'family_late':
      return change.allowanceNumber == null
        ? 'cancelled.familyLateCharged'
        : 'cancelled.familyLateFree';
    case 'tutor':
      return 'cancelled.tutor';
    default:
      return null;
  }
};

export function tallyClassroom(
  facts: TallyFacts,
  period: TallyPeriod,
): LessonTallyClassroomVM {
  const { enrollment } = facts;
  const inPeriod = (instant: Date) => {
    const date = localDate(instant, enrollment.timezone);
    return date >= period.from && date < period.to;
  };
  const counts = emptyLessonTallyCounts();
  const lessons = new Map<string, LessonTallyLessonVM>();
  const count = (
    bucket: LessonTallyBucket,
    key: string,
    lesson: Omit<LessonTallyLessonVM, 'buckets'>,
  ) => {
    const [group, name] = bucket.split('.') as [keyof LessonTallyCountsVM, string];
    (counts[group] as unknown as Record<string, number>)[name]! += 1;
    const entry = lessons.get(key) ?? { ...lesson, buckets: [] };
    entry.buckets.push(bucket);
    lessons.set(key, entry);
  };
  const asLesson = (
    scheduleId: string | null,
    occurrenceKey: Date | null,
    startAt: Date,
    endAt: Date,
  ) => ({
    scheduleId,
    occurrenceKey: occurrenceKey?.toISOString() ?? null,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
  });

  for (const occurrence of facts.occurrences) {
    if (!inPeriod(occurrence.startAt)) continue;
    if (facts.offBooking.has(occurrence.occurrenceKey.getTime())) continue;
    if (
      enrollment.billingStartDate &&
      localDate(occurrence.startAt, enrollment.timezone) < enrollment.billingStartDate
    )
      continue;
    const key = lessonKey(occurrence.scheduleId, occurrence.occurrenceKey);
    const lesson = asLesson(
      occurrence.scheduleId,
      occurrence.occurrenceKey,
      occurrence.startAt,
      occurrence.endAt,
    );
    const extra = facts.extraSchedules.get(occurrence.scheduleId);
    count(
      extra === 'family'
        ? 'planned.extraByFamily'
        : extra === 'staff'
          ? 'planned.extraByStaff'
          : extra === 'tutor'
            ? 'planned.extraByTutor'
            : 'planned.regular',
      key,
      lesson,
    );
    if (occurrence.endAt.getTime() > period.now.getTime()) continue;
    const resolution = facts.resolutions.get(occurrence.occurrenceKey.getTime());
    count(
      resolution
        ? RESOLVED_AS[resolution]
        : COMPLETED_AS[facts.completions.get(key) ?? 'awaiting'],
      key,
      lesson,
    );
  }

  // A make-up is a move of a lesson whose free late cancellation offered one.
  const madeUpable = new Set(
    facts.changes
      .filter((change) => change.kind === 'cancellation' && change.makeUpBy)
      .map((change) => lessonKey(change.scheduleId, change.occurrenceKey)),
  );
  for (const change of facts.changes) {
    const key = lessonKey(change.scheduleId, change.occurrenceKey);
    const original = asLesson(
      change.scheduleId,
      change.occurrenceKey,
      change.scheduledStartAt,
      change.scheduledEndAt,
    );
    if (change.kind === 'cancellation') {
      const bucket = CANCELLED_AS(change);
      if (bucket && inPeriod(change.scheduledStartAt)) count(bucket, key, original);
      continue;
    }
    if (madeUpable.has(key)) {
      const startAt = change.replacementStartAt ?? change.scheduledStartAt;
      if (inPeriod(startAt))
        count(
          'madeUp.makeUps',
          key,
          asLesson(
            change.scheduleId,
            change.occurrenceKey,
            startAt,
            change.replacementEndAt ?? change.scheduledEndAt,
          ),
        );
      continue;
    }
    if (!inPeriod(change.scheduledStartAt)) continue;
    count(
      change.movedBy === 'tutor' ? 'moved.byTutor' : 'moved.byFamilyOrStaff',
      key,
      original,
    );
    if (change.allowanceNumber != null) count('moved.late', key, original);
  }

  for (const [index, coverUp] of facts.coverUps.entries()) {
    if (!inPeriod(coverUp.scheduledFor)) continue;
    const endAt = new Date(coverUp.scheduledFor.getTime() + coverUp.minutes * 60_000);
    count(
      'madeUp.coverUps',
      `cover-up|${index}`,
      asLesson(null, null, coverUp.scheduledFor, endAt),
    );
  }

  return {
    enrollmentId: enrollment.enrollmentId,
    classroomId: enrollment.classroomId,
    role: enrollment.role,
    familyId: enrollment.familyId,
    title: enrollment.title,
    subject: enrollment.subject,
    learnerName: enrollment.learnerName,
    tutorName: enrollment.tutorName,
    timezone: enrollment.timezone,
    counts,
    lessons: [...lessons.values()].sort((a, b) => a.startAt.localeCompare(b.startAt)),
  };
}
