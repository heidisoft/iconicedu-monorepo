/**
 * ADR-032 §4: one lesson count, read the same way by tutors, families and staff.
 * Nothing is stored for it; the API counts from the lessons, changes, completions
 * and cover-ups that already exist.
 *
 * Counting rules:
 * - Planned lessons and their outcomes count in the period the lesson is now in.
 * - Moves and cancellations count in the period the lesson was originally in.
 * - Make-ups and cover-ups count in the period they take place.
 */

export interface LessonTallyCountsVM {
  planned: {
    regular: number;
    extraByFamily: number;
    extraByStaff: number;
    /** Proposed by the tutor and accepted by the family (ADR-032 §3). */
    extraByTutor: number;
  };
  moved: { byTutor: number; byFamilyOrStaff: number; late: number };
  cancelled: {
    familyOnTime: number;
    familyLateCharged: number;
    familyLateFree: number;
    tutor: number;
  };
  madeUp: { makeUps: number; coverUps: number };
  outcome: {
    tookPlace: number;
    learnerAbsent: number;
    tutorAbsent: number;
    didNotHappen: number;
    inReview: number;
    awaiting: number;
  };
}

export type LessonTallyGroup = keyof LessonTallyCountsVM;

/** A count's address, such as `cancelled.familyLateFree`. */
export type LessonTallyBucket = {
  [G in LessonTallyGroup]: `${G}.${Extract<keyof LessonTallyCountsVM[G], string>}`;
}[LessonTallyGroup];

/** One lesson behind the numbers, with every count it is part of. */
export interface LessonTallyLessonVM {
  scheduleId: string | null;
  occurrenceKey: string | null;
  startAt: string;
  endAt: string;
  buckets: LessonTallyBucket[];
}

export interface LessonTallyClassroomVM {
  enrollmentId: string;
  classroomId: string;
  /** How the caller relates to this booking; staff filters read as `staff`. */
  role: 'tutor' | 'family' | 'staff';
  /** The family that pays for the booking. */
  familyId: string;
  title: string | null;
  subject: string | null;
  learnerName: string | null;
  tutorName: string | null;
  /** The time zone the period's dates are read in. */
  timezone: string;
  counts: LessonTallyCountsVM;
  lessons: LessonTallyLessonVM[];
}

export interface LessonTallyVM {
  /** First day of the period, YYYY-MM-DD. */
  from: string;
  /** Day after the last day of the period, YYYY-MM-DD. */
  to: string;
  classrooms: LessonTallyClassroomVM[];
  total: LessonTallyCountsVM;
}

export function emptyLessonTallyCounts(): LessonTallyCountsVM {
  return {
    planned: { regular: 0, extraByFamily: 0, extraByStaff: 0, extraByTutor: 0 },
    moved: { byTutor: 0, byFamilyOrStaff: 0, late: 0 },
    cancelled: { familyOnTime: 0, familyLateCharged: 0, familyLateFree: 0, tutor: 0 },
    madeUp: { makeUps: 0, coverUps: 0 },
    outcome: {
      tookPlace: 0,
      learnerAbsent: 0,
      tutorAbsent: 0,
      didNotHappen: 0,
      inReview: 0,
      awaiting: 0,
    },
  };
}

export function addLessonTallyCounts(
  into: LessonTallyCountsVM,
  from: LessonTallyCountsVM,
): LessonTallyCountsVM {
  for (const group of Object.keys(into) as LessonTallyGroup[]) {
    const target = into[group] as unknown as Record<string, number>;
    const source = from[group] as unknown as Record<string, number>;
    for (const key of Object.keys(target))
      target[key] = (target[key] ?? 0) + (source[key] ?? 0);
  }
  return into;
}

export function sumLessonTallyGroup(
  counts: LessonTallyCountsVM,
  group: LessonTallyGroup,
) {
  return Object.values(counts[group] as unknown as Record<string, number>).reduce(
    (sum, value) => sum + value,
    0,
  );
}

/** The words every screen uses, so families, tutors and staff read the same counts the same way. */
export const LESSON_TALLY_COPY = {
  groups: {
    planned: 'Planned',
    moved: 'Moved',
    cancelled: 'Cancelled',
    madeUp: 'Made up',
    outcome: 'Outcome',
  } satisfies Record<LessonTallyGroup, string>,
  buckets: {
    'planned.regular': 'Weekly lessons',
    'planned.extraByFamily': 'Extra, booked by the family',
    'planned.extraByStaff': 'Extra, booked by the academy',
    'planned.extraByTutor': 'Extra, proposed by the tutor',
    'moved.byTutor': 'Moved by the tutor',
    'moved.byFamilyOrStaff': 'Moved by the family or academy',
    'moved.late': 'Moved late',
    'cancelled.familyOnTime': 'Cancelled by the family in time',
    'cancelled.familyLateCharged': 'Cancelled late, charged',
    'cancelled.familyLateFree': 'Cancelled late, not charged',
    'cancelled.tutor': 'Cancelled by the tutor',
    'madeUp.makeUps': 'Make-up lessons',
    'madeUp.coverUps': 'Cover-up sessions',
    'outcome.tookPlace': 'Took place',
    'outcome.learnerAbsent': 'Learner absent',
    'outcome.tutorAbsent': 'Tutor absent',
    'outcome.didNotHappen': 'Didn’t happen',
    'outcome.inReview': 'Being reviewed',
    'outcome.awaiting': 'Waiting for confirmation',
  } satisfies Record<LessonTallyBucket, string>,
} as const;

export const LESSON_TALLY_BUCKETS = Object.keys(
  LESSON_TALLY_COPY.buckets,
) as LessonTallyBucket[];

/** The non-zero counts of a group, in display order, for a one-line summary. */
export function lessonTallyLines(counts: LessonTallyCountsVM, group: LessonTallyGroup) {
  return LESSON_TALLY_BUCKETS.filter((bucket) => bucket.startsWith(`${group}.`)).flatMap(
    (bucket) => {
      const key = bucket.slice(group.length + 1);
      const value = (counts[group] as unknown as Record<string, number>)[key] ?? 0;
      return value ? [{ bucket, label: LESSON_TALLY_COPY.buckets[bucket], value }] : [];
    },
  );
}

/** The calendar month containing a date, as a tally period. */
export function lessonTallyMonth(date: string): { from: string; to: string } {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const next = month === 12 ? [year + 1, 1] : [year, month + 1];
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    from: `${year}-${pad(month)}-01`,
    to: `${next[0]}-${pad(next[1]!)}-01`,
  };
}
