import type { ReportChartVM, ReportMetricVM } from '@iconicedu/shared-types';
import type { ReportBody } from './activity-reports';
import type {
  AttemptRow,
  BookingRow,
  ChargeRow,
  EnrollmentRow,
  LessonChangeRow,
  MoneyRow,
  PaymentRow,
  SkillScoreRow,
} from './report-data';
import {
  average,
  groupBy,
  orderedBars,
  percent,
  sum,
  topBars,
  trend,
} from './report-math';
import { daysBetween, inCurrent, inPrevious, type ReportRange } from './report-range';

/** Enrollments, learning and finance: the sums, kept apart from the queries. */

const current = <T extends { date: string }>(range: ReportRange, rows: T[]) =>
  rows.filter(({ date }) => inCurrent(range, date));
const previous = <T extends { date: string }>(range: ReportRange, rows: T[]) =>
  rows.filter(({ date }) => inPrevious(range, date));

// --- Bookings & enrollments ---------------------------------------------------------------

/** Bookings that became enrollments, of those that are settled either way. */
function bookingRate(rows: BookingRow[]) {
  const settled = rows.filter(({ outcome }) => outcome !== 'held');
  return percent(
    settled.filter(({ outcome }) => outcome === 'confirmed').length,
    settled.length,
  );
}

const LESSON_CHANGES: Array<{
  key: string;
  label: string;
  matches: (row: LessonChangeRow) => boolean;
}> = [
  {
    key: 'family_on_time',
    label: 'Cancelled by family, in time',
    matches: (row) => row.cancellation === 'family_on_time',
  },
  {
    key: 'family_late',
    label: 'Cancelled by family, late',
    matches: (row) => row.cancellation === 'family_late',
  },
  {
    key: 'tutor',
    label: 'Cancelled by tutor',
    matches: (row) => row.cancellation === 'tutor',
  },
  {
    key: 'moved',
    label: 'Moved or made up',
    matches: (row) => row.kind === 'makeup',
  },
];

export function buildEnrollmentsReport(
  range: ReportRange,
  data: {
    enrollments: EnrollmentRow[];
    bookings: BookingRow[];
    changes: LessonChangeRow[];
  },
): ReportBody {
  const { enrollments } = data;
  const started = (test: (date: string) => boolean) =>
    enrollments.filter(({ created }) => test(created));
  const ended = (test: (date: string) => boolean) =>
    enrollments.filter(({ ended: date }) => date !== null && test(date));
  /** Enrolled the day before a period began, so "ended" has something to be a share of. */
  const enrolledBefore = (day: string) =>
    enrollments.filter(
      ({ created, ended: date }) => created < day && (date === null || date >= day),
    );
  const endedShare = (from: string, test: (date: string) => boolean) => {
    const base = enrolledBefore(from);
    return percent(
      base.filter(({ ended: date }) => date !== null && test(date)).length,
      base.length,
    );
  };
  const isNow = (date: string) => inCurrent(range, date);
  const isBefore = (date: string) => inPrevious(range, date);
  const active = enrollments.filter(({ status }) => status === 'active');
  const bookings = current(range, data.bookings);
  const outcomes = groupBy(bookings, ({ outcome }) => outcome);
  const changes = current(range, data.changes);
  const cancellations = (rows: LessonChangeRow[]) =>
    rows.filter(({ kind }) => kind === 'cancellation').length;

  return {
    metrics: [
      {
        key: 'active',
        label: 'Active enrollments',
        format: 'count',
        value: active.length,
        hint: 'A student with a tutor for a subject, today',
      },
      {
        key: 'new',
        label: 'New enrollments',
        format: 'count',
        value: started(isNow).length,
        previous: started(isBefore).length,
        better: 'up',
        hint: 'Started in this period',
      },
      {
        key: 'ended',
        label: 'Ended enrollments',
        format: 'count',
        value: ended(isNow).length,
        previous: ended(isBefore).length,
        better: 'down',
        hint: 'Withdrawn in this period',
      },
      {
        key: 'ended_share',
        label: 'Share that ended',
        format: 'percent',
        value: endedShare(range.from, isNow),
        previous: endedShare(range.previousFrom, isBefore),
        better: 'down',
        hint: 'Of enrollments open when the period began',
      },
      {
        key: 'booking_rate',
        label: 'Bookings completed',
        format: 'percent',
        value: bookingRate(bookings),
        previous: bookingRate(previous(range, data.bookings)),
        better: 'up',
        hint: 'Of bookings started and not still open',
      },
      {
        key: 'cancellations',
        label: 'Cancelled lessons',
        format: 'count',
        value: cancellations(changes),
        previous: cancellations(previous(range, data.changes)),
        better: 'down',
        hint: 'By families and tutors',
      },
    ],
    charts: [
      {
        id: 'enrollment-trend',
        kind: 'columns',
        title: 'Started and ended',
        description: 'Enrollments that began, and those withdrawn.',
        format: 'count',
        series: [
          { key: 'started', label: 'Started' },
          { key: 'ended', label: 'Ended' },
        ],
        points: trend(
          range,
          ['started', 'ended'],
          enrollments.flatMap(({ created, ended: date }) => [
            { date: created, series: 'started', amount: 1 },
            ...(date ? [{ date, series: 'ended', amount: 1 }] : []),
          ]),
        ),
      },
      {
        id: 'booking-outcomes',
        kind: 'bars',
        title: 'What happened to bookings',
        description: 'Bookings started in this period.',
        format: 'count',
        series: [{ key: 'bookings', label: 'Bookings' }],
        points: bookings.length
          ? orderedBars('bookings', [
              {
                key: 'confirmed',
                label: 'Confirmed',
                value: outcomes.get('confirmed')?.length ?? 0,
              },
              {
                key: 'held',
                label: 'Still open',
                value: outcomes.get('held')?.length ?? 0,
              },
              {
                key: 'expired',
                label: 'Ran out of time',
                value: outcomes.get('expired')?.length ?? 0,
              },
              {
                key: 'released',
                label: 'Given up',
                value: outcomes.get('released')?.length ?? 0,
              },
            ])
          : [],
      },
      {
        id: 'lesson-changes',
        kind: 'bars',
        title: 'Cancelled and moved lessons',
        description: 'Changes made in this period.',
        format: 'count',
        series: [{ key: 'lessons', label: 'Lessons' }],
        points: changes.length
          ? orderedBars(
              'lessons',
              LESSON_CHANGES.map(({ key, label, matches }) => ({
                key,
                label,
                value: changes.filter(matches).length,
              })),
            )
          : [],
      },
      {
        id: 'payment-options',
        kind: 'bars',
        title: 'How families pay',
        description: 'Active enrollments by payment option today.',
        format: 'count',
        series: [{ key: 'enrollments', label: 'Enrollments' }],
        points: active.length
          ? orderedBars('enrollments', [
              {
                key: 'lesson_credit',
                label: 'Lesson credit',
                value: active.filter((row) => row.paymentOption === 'lesson_credit')
                  .length,
              },
              {
                key: 'pay_after',
                label: 'Pay after lessons',
                value: active.filter((row) => row.paymentOption === 'pay_after').length,
              },
            ])
          : [],
      },
    ],
    tables: [
      {
        id: 'subjects',
        title: 'By subject',
        columns: [
          { key: 'subject', label: 'Subject', format: 'text' },
          { key: 'active', label: 'Active now', format: 'count' },
          { key: 'paused', label: 'Paused now', format: 'count' },
          { key: 'started', label: 'Started', format: 'count' },
          { key: 'ended', label: 'Ended', format: 'count' },
        ],
        rows: [...groupBy(enrollments, ({ subjectId }) => subjectId).values()]
          .map((rows) => ({
            subject: rows[0]!.subject,
            active: rows.filter(({ status }) => status === 'active').length,
            paused: rows.filter(({ status }) => status === 'paused').length,
            started: rows.filter(({ created }) => isNow(created)).length,
            ended: rows.filter(({ ended: date }) => date !== null && isNow(date)).length,
          }))
          .filter((row) => row.active + row.paused + row.started + row.ended > 0)
          .sort((a, b) => b.active - a.active)
          .map((row) => [row.subject, row.active, row.paused, row.started, row.ended]),
      },
    ],
  };
}

// --- Learning ----------------------------------------------------------------------------

const MASTERY: Array<{ key: string; label: string }> = [
  { key: 'mastered', label: 'Mastered' },
  { key: 'proficient', label: 'Proficient' },
  { key: 'approaching', label: 'Approaching' },
  { key: 'developing', label: 'Developing' },
  { key: 'emerging', label: 'Emerging' },
];

const SCORE_BANDS = [
  { key: '0', label: '0–49%', from: 0, below: 50 },
  { key: '50', label: '50–69%', from: 50, below: 70 },
  { key: '70', label: '70–79%', from: 70, below: 80 },
  { key: '80', label: '80–89%', from: 80, below: 90 },
  { key: '90', label: '90–100%', from: 90, below: Infinity },
];

const scoresOf = (rows: AttemptRow[]) =>
  // A score still waiting for a person to grade part of it is not final.
  rows.flatMap(({ percentage, needsGrading }) =>
    percentage === null || needsGrading ? [] : [percentage],
  );

function passRate(rows: AttemptRow[]) {
  const decided = rows.filter(
    ({ passed, needsGrading }) => passed !== null && !needsGrading,
  );
  return percent(decided.filter(({ passed }) => passed).length, decided.length);
}

const finishedShare = (rows: AttemptRow[]) =>
  percent(rows.filter(({ submitted }) => submitted !== null).length, rows.length);

export function buildLearningReport(
  range: ReportRange,
  data: {
    attempts: AttemptRow[];
    skills: SkillScoreRow[];
    mastery: Array<{ level: string; count: number }>;
  },
): ReportBody {
  const submitted = data.attempts.filter((row) => inCurrent(range, row.submitted));
  const submittedBefore = data.attempts.filter((row) => inPrevious(range, row.submitted));
  const started = data.attempts.filter((row) => inCurrent(range, row.started));
  const startedBefore = data.attempts.filter((row) => inPrevious(range, row.started));
  const scores = scoresOf(submitted);
  const touched = data.attempts.filter(
    (row) => inCurrent(range, row.started) || inCurrent(range, row.submitted),
  );
  const levels = new Map(data.mastery.map(({ level, count }) => [level, count]));

  return {
    metrics: [
      {
        key: 'submitted',
        label: 'Tests submitted',
        format: 'count',
        value: submitted.length,
        previous: submittedBefore.length,
        better: 'up',
        hint: 'In this period',
      },
      {
        key: 'finished',
        label: 'Finished',
        format: 'percent',
        value: finishedShare(started),
        previous: finishedShare(startedBefore),
        better: 'up',
        hint: 'Of tests started in this period',
      },
      {
        key: 'score',
        label: 'Average score',
        format: 'percent',
        value: average(scores),
        previous: average(scoresOf(submittedBefore)),
        better: 'up',
        hint: 'Fully graded tests',
      },
      {
        key: 'passed',
        label: 'Passed',
        format: 'percent',
        value: passRate(submitted),
        previous: passRate(submittedBefore),
        better: 'up',
        hint: 'Of graded tests with a pass mark',
      },
      {
        key: 'ungraded',
        label: 'Waiting for grading',
        format: 'count',
        value: submitted.filter(({ needsGrading }) => needsGrading).length,
        better: 'down',
        hint: 'Submitted in this period',
      },
    ],
    charts: [
      {
        id: 'submissions',
        kind: 'columns',
        title: 'Tests submitted over time',
        description: 'By the day they were handed in.',
        format: 'count',
        series: [{ key: 'tests', label: 'Tests' }],
        points: trend(
          range,
          ['tests'],
          submitted.map((row) => ({ date: row.submitted!, series: 'tests', amount: 1 })),
        ),
      },
      {
        id: 'scores',
        kind: 'bars',
        title: 'Scores',
        description: 'Fully graded tests by score.',
        format: 'count',
        series: [{ key: 'tests', label: 'Tests' }],
        points: scores.length
          ? orderedBars(
              'tests',
              SCORE_BANDS.map(({ key, label, from, below }) => ({
                key,
                label,
                value: scores.filter((score) => score >= from && score < below).length,
              })),
            )
          : [],
      },
      {
        id: 'subjects',
        kind: 'bars',
        title: 'Average score by subject',
        description: 'From the skills each test covered.',
        format: 'percent',
        series: [{ key: 'score', label: 'Average score' }],
        points: orderedBars(
          'score',
          [...groupBy(data.skills, ({ subject }) => subject ?? '')]
            .map(([subject, rows]) => ({
              key: subject || 'none',
              label: subject || 'No subject',
              value: average(rows.map(({ percentage }) => percentage)) ?? 0,
            }))
            .sort((a, b) => b.value - a.value),
        ),
      },
      {
        id: 'mastery',
        kind: 'bars',
        title: 'Skill mastery',
        description: 'Every skill students have been assessed on, at today’s level.',
        format: 'count',
        series: [{ key: 'skills', label: 'Student skills' }],
        points: data.mastery.length
          ? orderedBars(
              'skills',
              MASTERY.map(({ key, label }) => ({
                key,
                label,
                value: levels.get(key) ?? 0,
              })),
            )
          : [],
      },
    ],
    tables: [
      {
        id: 'skills',
        title: 'Skills students find hardest',
        description: 'Lowest average score first.',
        columns: [
          { key: 'skill', label: 'Skill', format: 'text' },
          { key: 'subject', label: 'Subject', format: 'text' },
          { key: 'students', label: 'Students', format: 'count' },
          { key: 'attempts', label: 'Times assessed', format: 'count' },
          { key: 'score', label: 'Average score', format: 'percent' },
        ],
        rows: [...groupBy(data.skills, ({ skillId, skill }) => skillId ?? skill).values()]
          .map((rows) => ({
            rows,
            score: average(rows.map(({ percentage }) => percentage))!,
          }))
          .sort((a, b) => a.score - b.score)
          .map(({ rows, score }) => [
            rows[0]!.skill,
            rows[0]!.subject,
            new Set(rows.flatMap(({ learnerId }) => (learnerId ? [learnerId] : []))).size,
            rows.length,
            score,
          ]),
      },
      {
        id: 'tests',
        title: 'By test',
        columns: [
          { key: 'test', label: 'Test', format: 'text' },
          { key: 'started', label: 'Started', format: 'count' },
          { key: 'submitted', label: 'Submitted', format: 'count' },
          { key: 'score', label: 'Average score', format: 'percent' },
          { key: 'passed', label: 'Passed', format: 'percent' },
          { key: 'ungraded', label: 'Waiting for grading', format: 'count' },
        ],
        rows: [...groupBy(touched, ({ testId }) => testId).values()]
          .sort((a, b) => b.length - a.length)
          .map((rows) => {
            const done = rows.filter((row) => inCurrent(range, row.submitted));
            return [
              rows[0]!.test,
              rows.filter((row) => inCurrent(range, row.started)).length,
              done.length,
              average(scoresOf(done)),
              passRate(done),
              done.filter(({ needsGrading }) => needsGrading).length,
            ];
          }),
      },
    ],
  };
}

// --- Finance ------------------------------------------------------------------------------

const METHOD_LABELS: Record<PaymentRow['method'], string> = {
  booking: 'Paid when booking',
  online: 'Online checkout',
  saved_card: 'Saved card',
  recorded: 'Cash or transfer, recorded',
};

const AGES = [
  { key: 'not_due', label: 'Not due yet', upTo: 0 },
  { key: '30', label: '1–30 days late', upTo: 30 },
  { key: '60', label: '31–60 days late', upTo: 60 },
  { key: '90', label: '61–90 days late', upTo: 90 },
  { key: 'older', label: 'Over 90 days late', upTo: Infinity },
];

const amounts = (rows: Array<{ amount: number }>) =>
  sum(rows.map(({ amount }) => amount));
const revenue = (rows: ChargeRow[]) => sum(rows.map(({ price }) => price));
const cost = (rows: ChargeRow[]) => sum(rows.map(({ tutorPay }) => tutorPay));
const marginShare = (rows: ChargeRow[]) =>
  percent(revenue(rows) - cost(rows), revenue(rows));

type Finance = { payments: PaymentRow[]; refunds: MoneyRow[]; charges: ChargeRow[] };

function moneyInTrend(range: ReportRange, data: Finance): ReportChartVM {
  return {
    id: 'money-in',
    kind: 'columns',
    title: 'Collected and refunded',
    description: 'Payments received from families, and refunds sent back.',
    format: 'money',
    series: [
      { key: 'collected', label: 'Collected' },
      { key: 'refunded', label: 'Refunded' },
    ],
    points: trend(
      range,
      ['collected', 'refunded'],
      [
        ...data.payments.map((row) => ({ ...row, series: 'collected' })),
        ...data.refunds.map((row) => ({ ...row, series: 'refunded' })),
      ],
    ),
  };
}

function moneyMetrics(range: ReportRange, data: Finance): ReportMetricVM[] {
  return [
    {
      key: 'collected',
      label: 'Collected',
      format: 'money',
      value: amounts(current(range, data.payments)),
      previous: amounts(previous(range, data.payments)),
      better: 'up',
      hint: 'Payments received, tax included',
    },
    {
      key: 'revenue',
      label: 'Lesson revenue',
      format: 'money',
      value: revenue(current(range, data.charges)),
      previous: revenue(previous(range, data.charges)),
      better: 'up',
      hint: 'Price of lessons taught, before tax',
    },
  ];
}

/** Money for the overview, for someone who may also open the finance report. */
export function buildFinanceHighlights(
  range: ReportRange,
  data: Finance,
): Pick<ReportBody, 'metrics' | 'charts'> {
  return { metrics: moneyMetrics(range, data), charts: [moneyInTrend(range, data)] };
}

export function buildFinanceReport(
  range: ReportRange,
  today: string,
  data: Finance & {
    unpaid: Array<{ dueDate: string; amount: number }>;
    unusedCredit: number;
  },
): ReportBody {
  const payments = current(range, data.payments);
  const refunds = current(range, data.refunds);
  const charges = current(range, data.charges);
  const chargesBefore = previous(range, data.charges);
  const lateBy = (dueDate: string) => daysBetween(dueDate, today);
  const late = data.unpaid.filter(({ dueDate }) => lateBy(dueDate) > 0);
  const unpaidTotal = amounts(data.unpaid);
  const byRevenue = (rows: ChargeRow[][]) =>
    [...rows].sort((a, b) => revenue(b) - revenue(a));

  return {
    metrics: [
      ...moneyMetrics(range, data),
      {
        key: 'tutor_cost',
        label: 'Tutor cost',
        format: 'money',
        value: cost(charges),
        previous: cost(chargesBefore),
        hint: 'Pay earned for those lessons',
      },
      {
        key: 'margin',
        label: 'Margin',
        format: 'money',
        value: revenue(charges) - cost(charges),
        previous: revenue(chargesBefore) - cost(chargesBefore),
        better: 'up',
        hint: 'Lesson revenue less tutor cost',
      },
      {
        key: 'margin_share',
        label: 'Margin share',
        format: 'percent',
        value: marginShare(charges),
        previous: marginShare(chargesBefore),
        better: 'up',
        hint: 'Margin as part of lesson revenue',
      },
      {
        key: 'refunded',
        label: 'Refunded',
        format: 'money',
        value: amounts(refunds),
        previous: amounts(previous(range, data.refunds)),
        better: 'down',
        hint: 'Refunds finished in this period',
      },
      {
        key: 'overdue',
        label: 'Overdue',
        format: 'money',
        value: amounts(late),
        better: 'down',
        hint: 'Unpaid and past its due date, today',
      },
      {
        key: 'unused_credit',
        label: 'Unused family credit',
        format: 'money',
        value: data.unusedCredit,
        hint: 'Not yet set aside for lessons, today',
      },
    ],
    charts: [
      moneyInTrend(range, data),
      {
        id: 'revenue-split',
        kind: 'columns',
        title: 'Lesson revenue and tutor cost',
        description: 'The gap between the two is the margin.',
        format: 'money',
        series: [
          { key: 'revenue', label: 'Lesson revenue' },
          { key: 'cost', label: 'Tutor cost' },
        ],
        points: trend(
          range,
          ['revenue', 'cost'],
          charges.flatMap(({ date, price, tutorPay }) => [
            { date, series: 'revenue', amount: price },
            { date, series: 'cost', amount: tutorPay },
          ]),
        ),
      },
      {
        id: 'revenue-by-subject',
        kind: 'bars',
        title: 'Revenue by subject',
        description: 'Price of lessons taught, before tax.',
        format: 'money',
        series: [{ key: 'revenue', label: 'Revenue' }],
        points: topBars(
          'revenue',
          [...groupBy(charges, ({ subjectId }) => subjectId ?? '')].map(([id, rows]) => ({
            key: id || 'none',
            label: rows[0]!.subject ?? 'No subject',
            value: revenue(rows),
          })),
        ),
      },
      {
        id: 'payment-methods',
        kind: 'bars',
        title: 'How families paid',
        description: 'Payments received in this period.',
        format: 'money',
        series: [{ key: 'collected', label: 'Collected' }],
        points: topBars(
          'collected',
          [...groupBy(payments, ({ method }) => method)].map(([method, rows]) => ({
            key: method,
            label: METHOD_LABELS[method as PaymentRow['method']],
            value: amounts(rows),
          })),
        ),
      },
      {
        id: 'unpaid',
        kind: 'bars',
        title: 'Unpaid balances by age',
        description: 'Bills and owed lessons today, by how late they are.',
        format: 'money',
        series: [{ key: 'unpaid', label: 'Unpaid' }],
        points:
          unpaidTotal > 0
            ? orderedBars(
                'unpaid',
                AGES.map(({ key, label, upTo }, index) => ({
                  key,
                  label,
                  value: amounts(
                    data.unpaid.filter(({ dueDate }) => {
                      const days = lateBy(dueDate);
                      return (
                        days <= upTo && (index === 0 || days > AGES[index - 1]!.upTo)
                      );
                    }),
                  ),
                })),
              )
            : [],
      },
    ],
    tables: [
      {
        id: 'subjects',
        title: 'By subject',
        columns: moneyColumns('Subject'),
        rows: byRevenue([...groupBy(charges, (row) => row.subjectId ?? '').values()]).map(
          (rows) => moneyRow(rows[0]!.subject ?? 'No subject', rows),
        ),
      },
      {
        id: 'families',
        title: 'By family',
        columns: moneyColumns('Family'),
        rows: byRevenue([...groupBy(charges, (row) => row.familyId ?? '').values()]).map(
          (rows) => moneyRow(rows[0]!.family, rows),
        ),
      },
    ],
  };
}

const moneyColumns = (label: string) => [
  { key: 'name', label, format: 'text' as const },
  { key: 'hours', label: 'Hours', format: 'hours' as const },
  { key: 'revenue', label: 'Revenue', format: 'money' as const },
  { key: 'cost', label: 'Tutor cost', format: 'money' as const },
  { key: 'margin', label: 'Margin', format: 'money' as const },
  { key: 'margin_share', label: 'Margin share', format: 'percent' as const },
];

const moneyRow = (name: string | null, rows: ChargeRow[]) => [
  name,
  sum(rows.map(({ minutes }) => minutes)) / 60,
  revenue(rows),
  cost(rows),
  revenue(rows) - cost(rows),
  marginShare(rows),
];
