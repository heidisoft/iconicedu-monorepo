import {
  tallyClassroom,
  lessonKey,
  type TallyChangeFact,
  type TallyFacts,
} from './lesson-tally';

const at = (iso: string) => new Date(iso);
const WEEKLY = 'weekly-schedule';
const EXTRA = 'extra-schedule';

function lesson(day: string, scheduleId = WEEKLY) {
  const startAt = at(`${day}T15:00:00.000Z`);
  return {
    scheduleId,
    occurrenceKey: startAt,
    startAt,
    endAt: new Date(startAt.getTime() + 60 * 60_000),
  };
}

function change(day: string, overrides: Partial<TallyChangeFact>): TallyChangeFact {
  const start = at(`${day}T15:00:00.000Z`);
  return {
    scheduleId: WEEKLY,
    occurrenceKey: start,
    kind: 'cancellation',
    cancellation: null,
    movedBy: null,
    scheduledStartAt: start,
    scheduledEndAt: new Date(start.getTime() + 60 * 60_000),
    replacementStartAt: null,
    replacementEndAt: null,
    allowanceNumber: null,
    makeUpBy: null,
    ...overrides,
  };
}

function facts(overrides: Partial<TallyFacts> = {}): TallyFacts {
  return {
    enrollment: {
      enrollmentId: 'enrollment-1',
      classroomId: 'classroom-1',
      role: 'tutor',
      familyId: 'family-1',
      title: 'Maths with Ada',
      subject: 'Maths',
      learnerName: 'Sam',
      tutorName: 'Ada',
      timezone: 'UTC',
      billingStartDate: '2026-12-01',
    },
    occurrences: [],
    extraSchedules: new Map(),
    changes: [],
    completions: new Map(),
    resolutions: new Map(),
    offBooking: new Set(),
    coverUps: [],
    ...overrides,
  };
}

const DECEMBER = {
  from: '2026-12-01',
  to: '2027-01-01',
  now: at('2026-12-20T00:00:00.000Z'),
};

describe('tallyClassroom', () => {
  it('counts weekly and extra lessons in the period the lesson is now in', () => {
    const tally = tallyClassroom(
      facts({
        occurrences: [
          lesson('2026-11-24'),
          lesson('2026-12-01'),
          lesson('2026-12-08'),
          lesson('2026-12-10', EXTRA),
          lesson('2026-12-11', 'staff-extra'),
          lesson('2026-12-12', 'tutor-extra'),
          lesson('2027-01-05'),
        ],
        extraSchedules: new Map([
          [EXTRA, 'family'],
          ['staff-extra', 'staff'],
          ['tutor-extra', 'tutor'],
        ]),
      }),
      DECEMBER,
    );
    expect(tally.counts.planned).toEqual({
      regular: 2,
      extraByFamily: 1,
      extraByStaff: 1,
      extraByTutor: 1,
    });
  });

  it('reads dates in the booking time zone', () => {
    // 2026-12-01 03:00 UTC is still 30 November in New York.
    const early = { ...lesson('2026-12-01'), startAt: at('2026-12-01T03:00:00.000Z') };
    const tally = tallyClassroom(
      facts({
        enrollment: {
          ...facts().enrollment,
          timezone: 'America/New_York',
          billingStartDate: null,
        },
        occurrences: [early],
      }),
      DECEMBER,
    );
    expect(tally.counts.planned.regular).toBe(0);
  });

  it('leaves out dates before billing starts and dates taken off the booking', () => {
    const off = lesson('2026-12-15');
    const tally = tallyClassroom(
      facts({
        enrollment: { ...facts().enrollment, billingStartDate: '2026-12-05' },
        occurrences: [lesson('2026-12-01'), lesson('2026-12-08'), off],
        offBooking: new Set([off.occurrenceKey.getTime()]),
      }),
      DECEMBER,
    );
    expect(tally.counts.planned.regular).toBe(1);
  });

  it('gives each past lesson one outcome, staff decisions first', () => {
    const lessons = [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ].map((day) => lesson(day));
    const key = (index: number) => lessonKey(WEEKLY, lessons[index]!.occurrenceKey);
    const tally = tallyClassroom(
      facts({
        occurrences: [...lessons, lesson('2026-12-28')],
        completions: new Map([
          [key(0), 'completed'],
          [key(1), 'disputed'],
          [key(2), 'disputed'],
          [key(3), 'completed'],
        ]),
        resolutions: new Map([
          [lessons[2]!.occurrenceKey.getTime(), 'student_absent'],
          [lessons[3]!.occurrenceKey.getTime(), 'teacher_absent'],
        ]),
      }),
      DECEMBER,
    );
    expect(tally.counts.outcome).toEqual({
      tookPlace: 1,
      learnerAbsent: 1,
      tutorAbsent: 1,
      didNotHappen: 0,
      inReview: 1,
      awaiting: 1,
    });
    expect(tally.counts.planned.regular).toBe(6);
  });

  it('splits cancellations by who and whether a late one was charged', () => {
    const tally = tallyClassroom(
      facts({
        changes: [
          change('2026-12-01', { cancellation: 'family_on_time' }),
          change('2026-12-02', { cancellation: 'family_late' }),
          change('2026-12-03', { cancellation: 'family_late', allowanceNumber: 1 }),
          change('2026-12-04', { cancellation: 'tutor' }),
          change('2026-11-30', { cancellation: 'tutor' }),
        ],
      }),
      DECEMBER,
    );
    expect(tally.counts.cancelled).toEqual({
      familyOnTime: 1,
      familyLateCharged: 1,
      familyLateFree: 1,
      tutor: 1,
    });
    expect(tally.lessons.map((row) => row.buckets)).toEqual([
      ['cancelled.familyOnTime'],
      ['cancelled.familyLateCharged'],
      ['cancelled.familyLateFree'],
      ['cancelled.tutor'],
    ]);
  });

  it('counts a move where the lesson was, and a make-up where it now is', () => {
    const movedOut = change('2026-12-30', {
      kind: 'makeup',
      movedBy: 'tutor',
      replacementStartAt: at('2027-01-02T15:00:00.000Z'),
      replacementEndAt: at('2027-01-02T16:00:00.000Z'),
    });
    const tally = tallyClassroom(
      facts({
        changes: [
          movedOut,
          change('2026-12-08', { kind: 'makeup', movedBy: 'family', allowanceNumber: 1 }),
          change('2026-12-09', { kind: 'makeup', movedBy: null }),
          // A free late cancellation, then the family picks its make-up time.
          change('2026-11-28', {
            cancellation: 'family_late',
            allowanceNumber: 1,
            makeUpBy: at('2026-12-31T00:00:00.000Z'),
          }),
          change('2026-11-28', {
            kind: 'makeup',
            movedBy: 'family',
            replacementStartAt: at('2026-12-04T15:00:00.000Z'),
            replacementEndAt: at('2026-12-04T16:00:00.000Z'),
          }),
        ],
      }),
      DECEMBER,
    );
    expect(tally.counts.moved).toEqual({ byTutor: 1, byFamilyOrStaff: 2, late: 1 });
    expect(tally.counts.madeUp.makeUps).toBe(1);
    expect(tally.counts.cancelled.familyLateFree).toBe(0);
  });

  it('puts the counts of one lesson on that lesson', () => {
    const moved = lesson('2026-12-08');
    const tally = tallyClassroom(
      facts({
        occurrences: [
          {
            ...moved,
            startAt: at('2026-12-09T15:00:00.000Z'),
            endAt: at('2026-12-09T16:00:00.000Z'),
          },
        ],
        changes: [change('2026-12-08', { kind: 'makeup', movedBy: 'tutor' })],
        completions: new Map([[lessonKey(WEEKLY, moved.occurrenceKey), 'completed']]),
      }),
      DECEMBER,
    );
    expect(tally.lessons).toHaveLength(1);
    expect(tally.lessons[0]).toMatchObject({
      startAt: '2026-12-09T15:00:00.000Z',
      buckets: ['planned.regular', 'outcome.tookPlace', 'moved.byTutor'],
    });
  });

  it('counts cover-up sessions when they take place', () => {
    const tally = tallyClassroom(
      facts({
        coverUps: [
          { scheduledFor: at('2026-12-12T10:00:00.000Z'), minutes: 20 },
          { scheduledFor: at('2027-01-12T10:00:00.000Z'), minutes: 20 },
        ],
      }),
      DECEMBER,
    );
    expect(tally.counts.madeUp.coverUps).toBe(1);
    expect(tally.lessons[0]).toMatchObject({
      scheduleId: null,
      endAt: '2026-12-12T10:20:00.000Z',
    });
  });
});
