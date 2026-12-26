import type { ReportChartVM } from '@iconicedu/shared-types';
import {
  buildOverview,
  buildPeopleReport,
  buildSessionsReport,
  buildTutorsReport,
  type ReportBody,
} from './activity-reports';
import {
  buildEnrollmentsReport,
  buildFinanceReport,
  buildLearningReport,
} from './business-reports';
import type {
  AttemptRow,
  ChargeRow,
  EnrollmentRow,
  FamilyLeadRow,
  LessonChangeRow,
  PersonRow,
  SessionRow,
  StaffLoadRow,
  SupportResponseRow,
} from './report-data';
import { median, topBars } from './report-math';
import { buildStaffReport } from './staff-reports';
import type { ReportRange } from './report-range';

const RANGE: ReportRange = {
  from: '2026-12-08',
  to: '2026-12-14',
  previousFrom: '2026-12-01',
  previousTo: '2026-12-07',
  bucket: 'day',
};

const session = (over: Partial<SessionRow> = {}): SessionRow => ({
  date: '2026-12-09',
  weekday: 2,
  hour: 16,
  outcome: 'completed',
  disputeCategory: null,
  minutes: 60,
  rating: null,
  classroomId: 'room-1',
  classroom: 'Algebra',
  subject: 'Math',
  tutorIds: ['tutor-1'],
  learnerIds: ['child-1'],
  ...over,
});

const person = (over: Partial<PersonRow> = {}): PersonRow => ({
  profileId: 'child-1',
  kind: 'child',
  name: 'Ada',
  status: 'active',
  joined: '2026-01-01',
  country: null,
  family: 'Lovelace family',
  grade: null,
  ...over,
});

const metric = (body: ReportBody, key: string) =>
  body.metrics.find((entry) => entry.key === key)!;

const bars = (body: ReportBody, id: string) => {
  const chart = body.charts.find((entry) => entry.id === id) as Extract<
    ReportChartVM,
    { points: unknown }
  >;
  return Object.fromEntries(
    chart.points.map(({ label, values }) => [label, Object.values(values)[0]]),
  );
};

describe('sessions report', () => {
  const body = buildSessionsReport(RANGE, {
    sessions: [
      session({ rating: 5 }),
      session({ date: '2026-12-10', minutes: 30, rating: 4 }),
      session({ outcome: 'awaiting', minutes: 600 }),
      session({ outcome: 'disputed', disputeCategory: 'teacher_absent' }),
      session({ date: '2026-12-02' }),
    ],
    attendance: [
      { date: '2026-12-09', status: 'full' },
      { date: '2026-12-09', status: 'partial' },
      { date: '2026-12-09', status: 'no_show' },
      { date: '2026-12-09', status: 'excused' },
    ],
  });

  it('counts hours only from completed sessions and compares with the period before', () => {
    expect(metric(body, 'completed')).toMatchObject({ value: 2, previous: 1 });
    expect(metric(body, 'hours')).toMatchObject({ value: 1.5, previous: 1 });
    expect(metric(body, 'confirmation_rate').value).toBe(50);
    expect(metric(body, 'rating')).toMatchObject({ value: 4.5, previous: null });
  });

  it('leaves excused students out of the attendance rate', () => {
    expect(metric(body, 'attendance_rate').value).toBeCloseTo(66.67, 1);
    expect(metric(body, 'attendance_rate').previous).toBeNull();
  });

  it('shows quiet days as zero and names dispute reasons', () => {
    const trend = body.charts.find(({ id }) => id === 'sessions-trend') as Extract<
      ReportChartVM,
      { points: unknown }
    >;
    expect(trend.points).toHaveLength(7);
    expect(trend.points[0]!.values).toEqual({ completed: 0, awaiting: 0, disputed: 0 });
    expect(trend.points[1]!.values).toEqual({ completed: 1, awaiting: 1, disputed: 1 });
    expect(bars(body, 'dispute-reasons')).toEqual({ 'Tutor absent': 1 });
  });

  it('lists each classroom once', () => {
    expect(body.tables[0]!.rows).toEqual([
      ['Algebra', 'Math', 2, 1, 1, 1.5, 4.5, '2026-12-10'],
    ]);
  });
});

describe('people report', () => {
  const body = buildPeopleReport(RANGE, {
    sessions: [
      session(),
      session({ date: '2026-12-02', learnerIds: ['child-1', 'child-2'] }),
      session({ outcome: 'awaiting', learnerIds: ['child-3'] }),
    ],
    people: [
      person(),
      person({ profileId: 'child-2', name: 'Bo', joined: '2026-12-10' }),
      person({ profileId: 'child-3', name: 'Cy', status: 'invited', grade: 'Grade 5' }),
      person({ profileId: 'parent-1', kind: 'guardian', country: 'Canada' }),
    ],
    familyDates: ['2026-12-11', '2026-12-03'],
  });

  it('measures who came back from the period before', () => {
    expect(metric(body, 'active_students')).toMatchObject({ value: 1, previous: 2 });
    expect(metric(body, 'returning').value).toBe(50);
    expect(metric(body, 'new_students')).toMatchObject({ value: 1, previous: 0 });
    expect(metric(body, 'new_families')).toMatchObject({ value: 1, previous: 1 });
  });

  it('puts students without sessions first, and leaves out people not yet active', () => {
    expect(body.tables[0]!.rows.map(([name, , count]) => [name, count])).toEqual([
      ['Bo', 0],
      ['Ada', 1],
    ]);
    expect(bars(body, 'parents-by-country')).toEqual({ Canada: 1 });
    expect(bars(body, 'students-by-grade')).toEqual({ 'Not set': 2, 'Grade 5': 1 });
  });

  it('lists grades in school order, with unset ones last', () => {
    const graded = buildPeopleReport(RANGE, {
      sessions: [],
      people: [null, 'Grade 10', 'Grade 2', 'Kindergarten'].map((grade, index) =>
        person({ profileId: `kid-${index}`, grade }),
      ),
      familyDates: [],
    });
    expect(Object.keys(bars(graded, 'students-by-grade'))).toEqual([
      'Kindergarten',
      'Grade 2',
      'Grade 10',
      'Not set',
    ]);
  });
});

describe('tutors report', () => {
  const change = (over: Partial<LessonChangeRow>): LessonChangeRow => ({
    date: '2026-12-09',
    kind: 'cancellation',
    cancellation: 'tutor',
    movedBy: null,
    tutorId: 'tutor-1',
    ...over,
  });
  const body = buildTutorsReport(RANGE, {
    sessions: [
      session({ rating: 5 }),
      session({ minutes: 120, tutorIds: ['gone'], learnerIds: ['child-1', 'child-2'] }),
    ],
    people: [
      person({ profileId: 'tutor-1', kind: 'educator', name: 'Grace' }),
      person({ profileId: 'tutor-2', kind: 'educator', name: 'Idle' }),
    ],
    changes: [change({}), change({ cancellation: 'family_late' })],
  });

  it('keeps tutors who left or taught nothing, and shows no money', () => {
    expect(body.tables[0]!.rows).toEqual([
      ['Former tutor', 1, 2, 2, null, 0, 0, '2026-12-09'],
      ['Grace', 1, 1, 1, 5, 0, 1, '2026-12-09'],
      ['Idle', 0, 0, 0, null, 0, 0, null],
    ]);
    expect(metric(body, 'hours_each').value).toBe(1.5);
    expect(metric(body, 'tutor_cancellations').value).toBe(1);
    expect(JSON.stringify(body)).not.toContain('"money"');
  });
});

describe('enrollments report', () => {
  const enrollment = (over: Partial<EnrollmentRow>): EnrollmentRow => ({
    id: 'e',
    created: '2026-11-01',
    status: 'active',
    paymentOption: 'lesson_credit',
    subjectId: 'math',
    subject: 'Math',
    tutorId: 'tutor-1',
    ended: null,
    ...over,
  });
  const body = buildEnrollmentsReport(RANGE, {
    enrollments: [
      enrollment({}),
      enrollment({ status: 'withdrawn', ended: '2026-12-10' }),
      enrollment({ created: '2026-12-09', paymentOption: 'pay_after' }),
      // Began and ended in the period: not part of the share that ended.
      enrollment({ created: '2026-12-09', status: 'withdrawn', ended: '2026-12-12' }),
    ],
    bookings: [
      { date: '2026-12-09', outcome: 'confirmed' },
      { date: '2026-12-09', outcome: 'expired' },
      { date: '2026-12-09', outcome: 'held' },
    ],
    changes: [],
  });

  it('measures what ended against what was open at the start', () => {
    expect(metric(body, 'active').value).toBe(2);
    expect(metric(body, 'new').value).toBe(2);
    expect(metric(body, 'ended').value).toBe(2);
    expect(metric(body, 'ended_share').value).toBe(50);
  });

  it('leaves bookings still open out of the completion rate', () => {
    expect(metric(body, 'booking_rate').value).toBe(50);
    expect(bars(body, 'booking-outcomes')).toEqual({
      Confirmed: 1,
      'Still open': 1,
      'Ran out of time': 1,
      'Given up': 0,
    });
    expect(body.tables[0]!.rows).toEqual([['Math', 2, 0, 2, 2]]);
  });
});

describe('learning report', () => {
  const attempt = (over: Partial<AttemptRow>): AttemptRow => ({
    testId: 't',
    test: 'Placement',
    started: '2026-12-09',
    submitted: '2026-12-09',
    percentage: 80,
    passed: true,
    needsGrading: false,
    ...over,
  });
  const body = buildLearningReport(RANGE, {
    attempts: [
      attempt({}),
      attempt({ percentage: 100 }),
      attempt({ percentage: 10, passed: false, needsGrading: true }),
      attempt({ submitted: null, percentage: null, passed: null, needsGrading: null }),
    ],
    skills: [
      { skillId: 'a', skill: 'Adding', subject: 'Math', learnerId: 'c1', percentage: 90 },
      {
        skillId: 'b',
        skill: 'Fractions',
        subject: 'Math',
        learnerId: 'c1',
        percentage: 40,
      },
      {
        skillId: 'b',
        skill: 'Fractions',
        subject: 'Math',
        learnerId: 'c1',
        percentage: 60,
      },
    ],
    mastery: [{ level: 'mastered', count: 3 }],
  });

  it('holds back scores that still need a person to grade them', () => {
    expect(metric(body, 'submitted').value).toBe(3);
    expect(metric(body, 'finished').value).toBe(75);
    expect(metric(body, 'score').value).toBe(90);
    expect(metric(body, 'passed').value).toBe(100);
    expect(metric(body, 'ungraded').value).toBe(1);
    expect(bars(body, 'scores')).toMatchObject({ '80–89%': 1, '90–100%': 1, '0–49%': 0 });
  });

  it('lists the hardest skills first', () => {
    expect(body.tables[0]!.rows).toEqual([
      ['Fractions', 'Math', 1, 2, 50],
      ['Adding', 'Math', 1, 1, 90],
    ]);
  });
});

describe('finance report', () => {
  const charge = (over: Partial<ChargeRow>): ChargeRow => ({
    date: '2026-12-09',
    subjectId: 'math',
    subject: 'Math',
    familyId: 'f1',
    family: 'Lovelace family',
    minutes: 60,
    price: 5000,
    tutorPay: 3000,
    ...over,
  });
  const body = buildFinanceReport(RANGE, '2026-12-14', {
    payments: [
      { date: '2026-12-09', amount: 9000, method: 'online' },
      { date: '2026-12-02', amount: 4000, method: 'recorded' },
    ],
    refunds: [{ date: '2026-12-10', amount: 1000 }],
    // The second is a tutor's share of a forgiven cancellation: a cost, no price.
    charges: [charge({}), charge({ minutes: 0, price: 0, tutorPay: 500 })],
    unpaid: [
      { dueDate: '2026-12-14', amount: 100 },
      { dueDate: '2026-12-13', amount: 200 },
      { dueDate: '2026-11-14', amount: 300 },
      { dueDate: '2026-11-13', amount: 400 },
      { dueDate: '2026-01-01', amount: 500 },
    ],
    unusedCredit: 700,
  });

  it('takes shares paid for cancelled lessons out of the margin', () => {
    expect(metric(body, 'collected')).toMatchObject({ value: 9000, previous: 4000 });
    expect(metric(body, 'revenue').value).toBe(5000);
    expect(metric(body, 'tutor_cost').value).toBe(3500);
    expect(metric(body, 'margin').value).toBe(1500);
    expect(metric(body, 'margin_share').value).toBe(30);
    expect(metric(body, 'refunded').value).toBe(1000);
  });

  it('ages unpaid balances, counting those due today as not late', () => {
    expect(metric(body, 'overdue').value).toBe(1400);
    expect(bars(body, 'unpaid')).toEqual({
      'Not due yet': 100,
      '1–30 days late': 500,
      '31–60 days late': 400,
      '61–90 days late': 0,
      'Over 90 days late': 500,
    });
  });
});

describe('overview', () => {
  it('names nobody', () => {
    const body = buildOverview(RANGE, { sessions: [session()], people: [person()] });
    expect(body.tables).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/Ada|Algebra|Lovelace/);
  });
});

describe('topBars', () => {
  it('folds what does not fit into one last bar', () => {
    const entries = [5, 4, 3, 2].map((value) => ({
      key: String(value),
      label: String(value),
      value,
    }));
    expect(
      topBars('n', entries, 3).map(({ label, values }) => [label, values.n]),
    ).toEqual([
      ['5', 5],
      ['4', 4],
      ['Other (2)', 5],
    ]);
    expect(topBars('n', entries, 4)).toHaveLength(4);
  });
});

describe('dedicated staff report', () => {
  const person = (over: Partial<StaffLoadRow> = {}): StaffLoadRow => ({
    profileId: 'sam',
    name: 'Sam',
    familiesLed: 0,
    familiesTeam: 0,
    classroomsLed: 0,
    classroomsTeam: 0,
    openRequests: 0,
    awayUntil: null,
    ...over,
  });
  const family = (over: Partial<FamilyLeadRow> = {}): FamilyLeadRow => ({
    familyId: 'f',
    family: 'Rivera',
    parents: 'Ana Rivera',
    added: '2026-12-01',
    hasLead: true,
    openRequests: 0,
    ...over,
  });
  const asked = (over: Partial<SupportResponseRow> = {}): SupportResponseRow => ({
    date: '2026-12-09',
    hours: 2,
    hadLead: true,
    ...over,
  });
  const report = buildStaffReport(RANGE, {
    staff: [
      person({ profileId: 'ada', name: 'Ada', classroomsLed: 2 }),
      person({
        familiesLed: 2,
        familiesTeam: 1,
        openRequests: 3,
        awayUntil: '2026-12-20',
      }),
    ],
    families: [
      family(),
      family({ familyId: 'g', family: 'Old', added: '2026-11-01' }),
      family({ familyId: 'h', family: 'Quiet', hasLead: false, added: '2026-11-02' }),
      family({ familyId: 'i', family: 'Waiting', hasLead: false, openRequests: 2 }),
    ],
    responses: [
      asked({ hours: 1 }),
      asked({ hours: 3 }),
      asked({ hadLead: false, hours: 30 }),
      asked({ hadLead: false, hours: null }),
      asked({ date: '2026-12-02', hadLead: false, hours: 50 }),
    ],
  });
  const values = Object.fromEntries(
    report.metrics.map(({ key, value, previous }) => [key, [value, previous]]),
  );

  it('compares first replies with and without a lead, counting unanswered as late', () => {
    expect(values).toMatchObject({
      families_with_lead: [2, undefined],
      needs_lead: [2, undefined],
      questions: [4, 1],
      // Two of four within a day; the unanswered one counts against it.
      answered_in_day: [50, 0],
      first_reply_lead: [2, null],
      first_reply_no_lead: [30, 50],
    });
  });

  it('lists the busiest people and the families waiting longest for a lead first', () => {
    const [people, waiting] = report.tables;
    expect(people!.rows).toEqual([
      ['Sam', 2, 1, 0, 0, 3, '2026-12-20'],
      ['Ada', 0, 0, 2, 0, 0, null],
    ]);
    expect(waiting!.rows.map((row) => row[0])).toEqual(['Waiting', 'Quiet']);
  });

  it('splits questions by whether the family had a lead when it asked', () => {
    const chart = report.charts[0] as Extract<ReportChartVM, { kind: 'stacked' }>;
    expect(chart.points.find(({ key }) => key === '2026-12-09')!.values).toEqual({
      lead: 2,
      none: 2,
    });
  });
});

describe('median', () => {
  it('takes the middle, or the mean of the two middle values', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
