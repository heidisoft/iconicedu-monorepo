import {
  activationBlockedMessage,
  activationBlockers,
  classroomActivationIssues,
  projectedFirstDocument,
  proposedBillingStartDate,
  weekdayOfLocalDate,
} from './classroom-activation';

const ready = {
  kind: 'one_on_one',
  learnerProfileIds: ['learner-a'],
  tutorProfileIds: ['tutor-a'],
  billingFamilyIds: ['family-a'],
  scheduleCount: 1,
  subjectId: 'subject-a',
  offered: true,
  priced: true,
};

describe('classroom activation dry run', () => {
  it('finds nothing to resolve for a one-to-one classroom with one payer and a rate', () => {
    expect(classroomActivationIssues(ready)).toEqual([]);
  });

  it('flags group classrooms, which booking billing does not cover', () => {
    expect(classroomActivationIssues({ ...ready, kind: 'small_group' })).toContain(
      'group_classroom',
    );
    expect(
      classroomActivationIssues({
        ...ready,
        learnerProfileIds: ['learner-a', 'learner-b'],
      }),
    ).toContain('group_classroom');
  });

  it('asks staff to choose a payer rather than guessing one', () => {
    expect(
      classroomActivationIssues({ ...ready, billingFamilyIds: ['family-a', 'family-b'] }),
    ).toEqual(['multiple_billing_families']);
    expect(classroomActivationIssues({ ...ready, billingFamilyIds: [] })).toEqual([
      'no_billing_family',
    ]);
  });

  it('reports the first missing piece of pricing', () => {
    expect(classroomActivationIssues({ ...ready, subjectId: null })).toEqual([
      'subject_not_in_catalog',
    ]);
    expect(classroomActivationIssues({ ...ready, offered: false })).toEqual([
      'not_offered',
    ]);
    expect(classroomActivationIssues({ ...ready, priced: false })).toEqual(['no_rate']);
  });

  it('reports missing people and schedules', () => {
    expect(
      classroomActivationIssues({
        ...ready,
        learnerProfileIds: [],
        tutorProfileIds: [],
        scheduleCount: 0,
      }),
    ).toEqual(['no_learner', 'no_tutor', 'no_schedule']);
  });

  it('proposes the next 1st of the month in the billing timezone', () => {
    // 31 Jan 20:00 UTC is already 1 Feb in Colombo.
    const now = new Date('2027-01-31T20:00:00.000Z');
    expect(proposedBillingStartDate(now, 'UTC')).toBe('2027-02-01');
    expect(proposedBillingStartDate(now, 'Asia/Colombo')).toBe('2027-03-01');
    expect(proposedBillingStartDate(new Date('2027-12-15T00:00:00Z'), 'UTC')).toBe(
      '2028-01-01',
    );
  });
});

describe('activation choices', () => {
  it('lets staff resolve several billing families by naming the payer, and nothing else', () => {
    expect(
      activationBlockers(['multiple_billing_families'], {
        billingFamilyId: 'a',
        billingFamilyIds: ['a', 'b'],
      }),
    ).toEqual([]);
    expect(
      activationBlockers(['multiple_billing_families'], {
        billingFamilyId: 'c',
        billingFamilyIds: ['a', 'b'],
      }),
    ).toEqual(['no_billing_family']);
    expect(
      activationBlockers(['no_rate'], { billingFamilyId: 'a', billingFamilyIds: ['a'] }),
    ).toEqual(['no_rate']);
  });

  it('finds the weekday of a local date', () => {
    expect(weekdayOfLocalDate('2027-01-05')).toBe('TU');
    expect(weekdayOfLocalDate('2027-01-10')).toBe('SU');
  });

  it('projects when the first top-up or bill is sent and due', () => {
    const settings = { noticeWindowDays: 5, completionCutoffDays: 3, dueWindowDays: 10 };
    expect(projectedFirstDocument('2027-01-01', 'lesson_credit', settings)).toEqual({
      kind: 'credit_top_up',
      issueDate: '2026-12-27',
      dueDate: '2027-01-01',
    });
    expect(projectedFirstDocument('2027-01-01', 'pay_after', settings)).toEqual({
      kind: 'lessons_bill',
      issueDate: '2027-02-04',
      dueDate: '2027-02-14',
    });
  });
});

describe('activationBlockedMessage', () => {
  it('names each reason once', () => {
    expect(
      activationBlockedMessage(['no_billing_family', 'no_rate', 'no_billing_family']),
    ).toBe(
      'This classroom can’t be activated yet: No family with a billing guardian; No rate in effect.',
    );
  });
});
