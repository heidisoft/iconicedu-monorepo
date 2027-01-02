import {
  gradeSortOrder,
  parseGradeLevel,
  type ReportChartVM,
  type ReportMetricVM,
  type ReportVM,
} from '@iconicedu/shared-types';
import type {
  AttendanceRow,
  LessonChangeRow,
  PersonRow,
  SessionRow,
} from './report-data';
import {
  average,
  distinctTrend,
  groupBy,
  orderedBars,
  percent,
  sum,
  topBars,
  trend,
} from './report-math';
import { inCurrent, inPrevious, type ReportRange } from './report-range';

/** Sessions, students and tutors: the sums, kept apart from the queries. */

export type ReportBody = Pick<ReportVM, 'metrics' | 'charts' | 'tables'>;

const hours = (rows: SessionRow[]) => sum(rows.map(({ minutes }) => minutes)) / 60;

const completed = (rows: SessionRow[]) =>
  rows.filter(({ outcome }) => outcome === 'completed');

const ratingOf = (rows: SessionRow[]) =>
  average(rows.flatMap(({ rating }) => (rating === null ? [] : [rating])));

const distinct = (ids: string[][]) => new Set(ids.flat());

/** A session counts for each person in it. */
function sessionsByPerson(rows: SessionRow[], ids: (row: SessionRow) => string[]) {
  const people = new Map<string, SessionRow[]>();
  for (const row of rows)
    for (const id of ids(row)) {
      const own = people.get(id);
      if (own) own.push(row);
      else people.set(id, [row]);
    }
  return people;
}

const lastDate = (rows: SessionRow[]) =>
  rows.reduce<string | null>(
    (last, { date }) => (last === null || date > last ? date : last),
    null,
  );

function splitPeriods<T extends { date: string }>(range: ReportRange, rows: T[]) {
  return {
    now: rows.filter(({ date }) => inCurrent(range, date)),
    before: rows.filter(({ date }) => inPrevious(range, date)),
  };
}

const joinedIn = (
  people: PersonRow[],
  kind: PersonRow['kind'],
  test: (date: string) => boolean,
) => people.filter((person) => person.kind === kind && test(person.joined)).length;

// --- Charts and metrics the overview shares ------------------------------------------

function sessionTrend(range: ReportRange, sessions: SessionRow[]): ReportChartVM {
  return {
    id: 'sessions-trend',
    kind: 'stacked',
    title: 'Sessions over time',
    description: 'Sessions that ended, by whether someone confirmed they took place.',
    format: 'count',
    series: [
      { key: 'completed', label: 'Completed' },
      { key: 'awaiting', label: 'Not confirmed yet' },
      { key: 'disputed', label: 'Disputed' },
    ],
    points: trend(
      range,
      ['completed', 'awaiting', 'disputed'],
      sessions.map(({ date, outcome }) => ({ date, series: outcome, amount: 1 })),
    ),
  };
}

function signUpTrend(range: ReportRange, people: PersonRow[]): ReportChartVM {
  return {
    id: 'sign-ups',
    kind: 'stacked',
    title: 'New people',
    description: 'Students, parents and tutors by the day they were added.',
    format: 'count',
    series: [
      { key: 'child', label: 'Students' },
      { key: 'guardian', label: 'Parents' },
      { key: 'educator', label: 'Tutors' },
    ],
    points: trend(
      range,
      ['child', 'guardian', 'educator'],
      people.map(({ joined, kind }) => ({ date: joined, series: kind, amount: 1 })),
    ),
  };
}

function sessionMetrics(now: SessionRow[], before: SessionRow[]): ReportMetricVM[] {
  return [
    {
      key: 'completed',
      label: 'Completed sessions',
      format: 'count',
      value: completed(now).length,
      previous: completed(before).length,
      better: 'up',
      hint: 'Confirmed by a tutor, parent or staff',
    },
    {
      key: 'hours',
      label: 'Teaching hours',
      format: 'hours',
      value: hours(completed(now)),
      previous: hours(completed(before)),
      better: 'up',
      hint: 'Length of completed sessions',
    },
  ];
}

function activeStudents(now: SessionRow[], before: SessionRow[]): ReportMetricVM {
  return {
    key: 'active_students',
    label: 'Active students',
    format: 'count',
    value: distinct(completed(now).map(({ learnerIds }) => learnerIds)).size,
    previous: distinct(completed(before).map(({ learnerIds }) => learnerIds)).size,
    better: 'up',
    hint: 'At least one completed session',
  };
}

function activeTutors(now: SessionRow[], before: SessionRow[]): ReportMetricVM {
  return {
    key: 'active_tutors',
    label: 'Active tutors',
    format: 'count',
    value: distinct(completed(now).map(({ tutorIds }) => tutorIds)).size,
    previous: distinct(completed(before).map(({ tutorIds }) => tutorIds)).size,
    better: 'up',
    hint: 'Taught at least one completed session',
  };
}

function averageRating(now: SessionRow[], before: SessionRow[]): ReportMetricVM {
  return {
    key: 'rating',
    label: 'Average rating',
    format: 'rating',
    value: ratingOf(now),
    previous: ratingOf(before),
    better: 'up',
    hint: 'Out of 5, from rated sessions',
  };
}

// --- Overview -----------------------------------------------------------------------

/** Totals only: no names, so `reports.view` alone may see it. */
/** School order; a grade we do not recognise follows those, and an unset one is last. */
function gradeRank(grade: string): number {
  if (!grade) return Infinity;
  const level = parseGradeLevel(grade);
  return level ? gradeSortOrder(level) : Number.MAX_SAFE_INTEGER;
}

export function buildOverview(
  range: ReportRange,
  data: { sessions: SessionRow[]; people: PersonRow[] },
): ReportBody {
  const { now, before } = splitPeriods(range, data.sessions);
  return {
    metrics: [
      ...sessionMetrics(now, before),
      activeStudents(now, before),
      {
        key: 'new_students',
        label: 'New students',
        format: 'count',
        value: joinedIn(data.people, 'child', (date) => inCurrent(range, date)),
        previous: joinedIn(data.people, 'child', (date) => inPrevious(range, date)),
        better: 'up',
        hint: 'Added in this period',
      },
      activeTutors(now, before),
      averageRating(now, before),
    ],
    charts: [sessionTrend(range, now), signUpTrend(range, data.people)],
    tables: [],
  };
}

// --- Sessions & attendance ------------------------------------------------------------

const DISPUTE_LABELS: Record<string, string> = {
  teacher_absent: 'Tutor absent',
  student_absent: 'Student absent',
  technical_issue: 'Technical issue',
  did_not_happen: 'Did not happen',
  other: 'Other reason',
};

/** Students who came, of those expected. Excused students count on neither side. */
function attendanceRate(rows: AttendanceRow[]) {
  const expected = rows.filter(({ status }) => status !== 'excused');
  return percent(
    expected.filter(({ status }) => status !== 'no_show').length,
    expected.length,
  );
}

export function buildSessionsReport(
  range: ReportRange,
  data: { sessions: SessionRow[]; attendance: AttendanceRow[] },
): ReportBody {
  const { now, before } = splitPeriods(range, data.sessions);
  const attendance = splitPeriods(range, data.attendance);
  const done = completed(now);
  const countOf = (rows: SessionRow[], outcome: SessionRow['outcome']) =>
    rows.filter((row) => row.outcome === outcome).length;
  const disputed = now.filter(({ outcome }) => outcome === 'disputed');

  const slots = groupBy(now, ({ weekday, hour }) => `${weekday}:${hour}`);
  const statuses = groupBy(attendance.now, ({ status }) => status);
  const classrooms = groupBy(
    now.filter(({ classroomId }) => classroomId !== null),
    ({ classroomId }) => classroomId!,
  );

  return {
    metrics: [
      ...sessionMetrics(now, before),
      {
        key: 'confirmation_rate',
        label: 'Confirmed',
        format: 'percent',
        value: percent(done.length, now.length),
        previous: percent(completed(before).length, before.length),
        better: 'up',
        hint: 'Of all sessions that ended',
      },
      {
        key: 'attendance_rate',
        label: 'Student attendance',
        format: 'percent',
        value: attendanceRate(attendance.now),
        previous: attendanceRate(attendance.before),
        better: 'up',
        hint: 'Of students expected in live sessions',
      },
      {
        key: 'disputed',
        label: 'Disputed sessions',
        format: 'count',
        value: disputed.length,
        previous: countOf(before, 'disputed'),
        better: 'down',
        hint: 'Reported as a problem, not confirmed',
      },
      averageRating(now, before),
    ],
    charts: [
      sessionTrend(range, now),
      {
        id: 'busy-times',
        kind: 'heatmap',
        title: 'Busiest times',
        description: 'Sessions by the weekday and hour they started.',
        format: 'count',
        cells: [...slots.values()].map((rows) => ({
          day: rows[0]!.weekday,
          hour: rows[0]!.hour,
          value: rows.length,
        })),
      },
      {
        id: 'hours-by-subject',
        kind: 'bars',
        title: 'Teaching hours by subject',
        description: 'From completed sessions.',
        format: 'hours',
        series: [{ key: 'hours', label: 'Hours' }],
        points: topBars(
          'hours',
          [...groupBy(done, ({ subject }) => subject ?? '')].map(([subject, rows]) => ({
            key: subject || 'none',
            label: subject || 'No subject',
            value: hours(rows),
          })),
        ),
      },
      {
        id: 'attendance',
        kind: 'bars',
        title: 'Student attendance',
        description: 'How students expected in live sessions took part.',
        format: 'count',
        series: [{ key: 'students', label: 'Student sessions' }],
        points: attendance.now.length
          ? orderedBars('students', [
              {
                key: 'full',
                label: 'Attended',
                value: statuses.get('full')?.length ?? 0,
              },
              {
                key: 'partial',
                label: 'Part of the session',
                value: statuses.get('partial')?.length ?? 0,
              },
              {
                key: 'no_show',
                label: 'Did not join',
                value: statuses.get('no_show')?.length ?? 0,
              },
              {
                key: 'excused',
                label: 'Excused',
                value: statuses.get('excused')?.length ?? 0,
              },
            ])
          : [],
      },
      {
        id: 'dispute-reasons',
        kind: 'bars',
        title: 'Why sessions were disputed',
        description: 'The reason given, for sessions still disputed.',
        format: 'count',
        series: [{ key: 'sessions', label: 'Sessions' }],
        points: topBars(
          'sessions',
          [...groupBy(disputed, ({ disputeCategory }) => disputeCategory ?? 'other')].map(
            ([category, rows]) => ({
              key: category,
              label: DISPUTE_LABELS[category] ?? 'Other reason',
              value: rows.length,
            }),
          ),
        ),
      },
    ],
    tables: [
      {
        id: 'classrooms',
        title: 'By classroom',
        columns: [
          { key: 'classroom', label: 'Classroom', format: 'text' },
          { key: 'subject', label: 'Subject', format: 'text' },
          { key: 'completed', label: 'Completed', format: 'count' },
          { key: 'awaiting', label: 'Not confirmed', format: 'count' },
          { key: 'disputed', label: 'Disputed', format: 'count' },
          { key: 'hours', label: 'Hours', format: 'hours' },
          { key: 'rating', label: 'Rating', format: 'rating' },
          { key: 'last', label: 'Last session', format: 'date' },
        ],
        rows: [...classrooms.values()]
          .sort((a, b) => b.length - a.length)
          .map((rows) => [
            rows[0]!.classroom,
            rows[0]!.subject,
            completed(rows).length,
            countOf(rows, 'awaiting'),
            countOf(rows, 'disputed'),
            hours(completed(rows)),
            ratingOf(rows),
            lastDate(rows),
          ]),
      },
    ],
  };
}

// --- Students & families ----------------------------------------------------------------

const STATUS_LABELS: Array<{ key: string; label: string }> = [
  { key: 'active', label: 'Active account' },
  { key: 'invited', label: 'Invited, not joined' },
  { key: 'suspended', label: 'Suspended' },
];

export function buildPeopleReport(
  range: ReportRange,
  data: { sessions: SessionRow[]; people: PersonRow[]; familyDates: string[] },
): ReportBody {
  const { now, before } = splitPeriods(range, data.sessions);
  const students = data.people.filter(({ kind }) => kind === 'child');
  const learnersNow = distinct(completed(now).map(({ learnerIds }) => learnerIds));
  const learnersBefore = distinct(completed(before).map(({ learnerIds }) => learnerIds));
  const returning = [...learnersBefore].filter((id) => learnersNow.has(id)).length;

  const byLearner = sessionsByPerson(completed(now), ({ learnerIds }) => learnerIds);

  const statuses = groupBy(students, ({ status }) => status);

  return {
    metrics: [
      activeStudents(now, before),
      {
        key: 'returning',
        label: 'Returning students',
        format: 'percent',
        value: percent(returning, learnersBefore.size),
        better: 'up',
        hint: 'Active last period and again in this one',
      },
      {
        key: 'new_students',
        label: 'New students',
        format: 'count',
        value: joinedIn(data.people, 'child', (date) => inCurrent(range, date)),
        previous: joinedIn(data.people, 'child', (date) => inPrevious(range, date)),
        better: 'up',
        hint: 'Added in this period',
      },
      {
        key: 'new_families',
        label: 'New families',
        format: 'count',
        value: data.familyDates.filter((date) => inCurrent(range, date)).length,
        previous: data.familyDates.filter((date) => inPrevious(range, date)).length,
        better: 'up',
        hint: 'Added in this period',
      },
      {
        key: 'students',
        label: 'All students',
        format: 'count',
        value: students.length,
        hint: 'In the organization today',
      },
      {
        key: 'families',
        label: 'All families',
        format: 'count',
        value: data.familyDates.length,
        hint: 'In the organization today',
      },
    ],
    charts: [
      signUpTrend(range, data.people),
      {
        id: 'active-students',
        kind: 'line',
        title: 'Active students over time',
        description: 'Students with at least one completed session.',
        format: 'count',
        series: [{ key: 'students', label: 'Students' }],
        points: distinctTrend(
          range,
          'students',
          completed(now).map(({ date, learnerIds }) => ({ date, ids: learnerIds })),
        ),
      },
      {
        id: 'student-status',
        kind: 'bars',
        title: 'Student accounts',
        description: 'Where every student’s account stands today.',
        format: 'count',
        series: [{ key: 'students', label: 'Students' }],
        points: students.length
          ? orderedBars(
              'students',
              STATUS_LABELS.map(({ key, label }) => ({
                key,
                label,
                value: statuses.get(key)?.length ?? 0,
              })),
            )
          : [],
      },
      {
        id: 'students-by-grade',
        kind: 'bars',
        title: 'Students by grade',
        description: 'The grade on each student’s profile today.',
        format: 'count',
        series: [{ key: 'students', label: 'Students' }],
        // In school order, so the shape of the roster shows; unset grades go last.
        points: orderedBars(
          'students',
          [...groupBy(students, ({ grade }) => grade ?? '')]
            .sort(([a], [b]) => gradeRank(a) - gradeRank(b) || a.localeCompare(b))
            .map(([grade, rows]) => ({
              key: grade || 'none',
              label: grade || 'Not set',
              value: rows.length,
            })),
        ),
      },
      {
        id: 'parents-by-country',
        kind: 'bars',
        title: 'Parents by country',
        description: 'From parents’ profiles today.',
        format: 'count',
        series: [{ key: 'parents', label: 'Parents' }],
        points: topBars(
          'parents',
          [
            ...groupBy(
              data.people.filter(({ kind }) => kind === 'guardian'),
              ({ country }) => country ?? '',
            ),
          ].map(([country, rows]) => ({
            key: country || 'none',
            label: country || 'Not set',
            value: rows.length,
          })),
        ),
      },
    ],
    tables: [
      {
        id: 'students',
        title: 'Student activity',
        description:
          'Students with the fewest completed sessions in this period come first.',
        columns: [
          { key: 'student', label: 'Student', format: 'text' },
          { key: 'family', label: 'Family', format: 'text' },
          { key: 'sessions', label: 'Sessions', format: 'count' },
          { key: 'hours', label: 'Hours', format: 'hours' },
          { key: 'last', label: 'Last session', format: 'date' },
          { key: 'joined', label: 'Added', format: 'date' },
        ],
        rows: students
          .filter(({ status }) => status === 'active')
          .map((student) => ({ student, rows: byLearner.get(student.profileId) ?? [] }))
          .sort(
            (a, b) =>
              a.rows.length - b.rows.length ||
              (a.student.name ?? '').localeCompare(b.student.name ?? ''),
          )
          .map(({ student, rows }) => [
            student.name,
            student.family,
            rows.length,
            hours(rows),
            lastDate(rows),
            student.joined,
          ]),
      },
    ],
  };
}

// --- Tutors ----------------------------------------------------------------------------

/** No pay here: tutor cost is on the finance report, which only owners give out. */
export function buildTutorsReport(
  range: ReportRange,
  data: { sessions: SessionRow[]; people: PersonRow[]; changes: LessonChangeRow[] },
): ReportBody {
  const { now, before } = splitPeriods(range, data.sessions);
  const changes = splitPeriods(range, data.changes);
  const byTutor = (rows: SessionRow[]) =>
    sessionsByPerson(rows, ({ tutorIds }) => tutorIds);
  const cancelled = (rows: LessonChangeRow[]) =>
    rows.filter(({ cancellation }) => cancellation === 'tutor');
  const hoursEach = (rows: SessionRow[]) =>
    average([...byTutor(completed(rows)).values()].map(hours));

  const tutors = data.people.filter(({ kind }) => kind === 'educator');
  const names = new Map(tutors.map(({ profileId, name }) => [profileId, name]));
  const sessions = byTutor(now);
  const cancellations = groupBy(cancelled(changes.now), ({ tutorId }) => tutorId);
  // Tutors who have left still count for the period they taught in.
  const ids = new Set([
    ...tutors
      .filter(({ status }) => status === 'active')
      .map(({ profileId }) => profileId),
    ...sessions.keys(),
  ]);
  const ratings = now.flatMap(({ rating }) =>
    rating === null ? [] : [Math.min(5, Math.max(1, Math.round(rating)))],
  );

  return {
    metrics: [
      activeTutors(now, before),
      ...sessionMetrics(now, before),
      {
        key: 'hours_each',
        label: 'Hours per tutor',
        format: 'hours',
        value: hoursEach(now),
        previous: hoursEach(before),
        hint: 'Average across active tutors',
      },
      averageRating(now, before),
      {
        key: 'tutor_cancellations',
        label: 'Cancelled by tutors',
        format: 'count',
        value: cancelled(changes.now).length,
        previous: cancelled(changes.before).length,
        better: 'down',
        hint: 'Booked lessons tutors cancelled',
      },
    ],
    charts: [
      {
        id: 'active-tutors',
        kind: 'line',
        title: 'Active tutors over time',
        description: 'Tutors who taught at least one completed session.',
        format: 'count',
        series: [{ key: 'tutors', label: 'Tutors' }],
        points: distinctTrend(
          range,
          'tutors',
          completed(now).map(({ date, tutorIds }) => ({ date, ids: tutorIds })),
        ),
      },
      {
        id: 'hours-by-tutor',
        kind: 'bars',
        title: 'Teaching hours by tutor',
        description: 'From completed sessions.',
        format: 'hours',
        series: [{ key: 'hours', label: 'Hours' }],
        points: topBars(
          'hours',
          [...byTutor(completed(now))].map(([id, rows]) => ({
            key: id,
            label: names.get(id) ?? 'Former tutor',
            value: hours(rows),
          })),
          10,
        ),
      },
      {
        id: 'ratings',
        kind: 'bars',
        title: 'Session ratings',
        description: 'Rated sessions by stars, rounded to the nearest star.',
        format: 'count',
        series: [{ key: 'sessions', label: 'Sessions' }],
        points: ratings.length
          ? orderedBars(
              'sessions',
              [5, 4, 3, 2, 1].map((stars) => ({
                key: String(stars),
                label: stars === 1 ? '1 star' : `${stars} stars`,
                value: ratings.filter((rating) => rating === stars).length,
              })),
            )
          : [],
      },
    ],
    tables: [
      {
        id: 'tutors',
        title: 'By tutor',
        columns: [
          { key: 'tutor', label: 'Tutor', format: 'text' },
          { key: 'sessions', label: 'Completed', format: 'count' },
          { key: 'hours', label: 'Hours', format: 'hours' },
          { key: 'students', label: 'Students', format: 'count' },
          { key: 'rating', label: 'Rating', format: 'rating' },
          { key: 'disputed', label: 'Disputed', format: 'count' },
          { key: 'cancelled', label: 'Cancelled by tutor', format: 'count' },
          { key: 'last', label: 'Last session', format: 'date' },
        ],
        rows: [...ids]
          .map((id) => ({ id, rows: sessions.get(id) ?? [] }))
          .sort((a, b) => hours(completed(b.rows)) - hours(completed(a.rows)))
          .map(({ id, rows }) => [
            names.get(id) ?? 'Former tutor',
            completed(rows).length,
            hours(completed(rows)),
            distinct(completed(rows).map(({ learnerIds }) => learnerIds)).size,
            ratingOf(rows),
            rows.filter(({ outcome }) => outcome === 'disputed').length,
            cancellations.get(id)?.length ?? 0,
            lastDate(rows),
          ]),
      },
    ],
  };
}
