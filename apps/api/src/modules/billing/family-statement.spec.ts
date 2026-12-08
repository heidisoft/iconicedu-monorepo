import { buildFamilyStatement, statementMonthLabel } from './family-statement';

jest.mock('./family-billing.service', () => ({ readOpenItems: jest.fn() }));

const enrollment = (
  id: string,
  learner: string,
  classroom: string,
  paymentOption: 'lesson_credit' | 'pay_after',
) => ({
  enrollmentId: id,
  classroomId: `space-${id}`,
  classroomTitle: classroom,
  learnerProfileId: `learner-${learner}`,
  learnerName: learner,
  paymentOption,
  status: 'active' as const,
});

describe('buildFamilyStatement (TASK-023)', () => {
  const statement = buildFamilyStatement({
    familyId: 'family-1',
    familyName: 'The Lees',
    currency: 'USD',
    month: '2026-12-01',
    timezone: 'America/New_York',
    gracePeriodDays: 7,
    enrollments: [
      enrollment('algebra', 'Maya', 'Algebra', 'lesson_credit'),
      enrollment('piano', 'Leo', 'Piano', 'pay_after'),
      enrollment('chem', 'Maya', 'Chemistry', 'pay_after'),
    ],
    lines: [
      {
        kind: 'lessons_bill',
        enrollmentId: 'piano',
        amountMinor: 16000,
        lessonCount: 4,
        lessons: [],
      },
      {
        kind: 'credit_top_up',
        enrollmentId: 'algebra',
        amountMinor: 12000,
        lessonCount: 3,
        // 1 Jan 17:00 UTC is noon on the 1st in New York: a lesson on the 1st.
        lessons: [
          { startAt: '2027-01-01T17:00:00.000Z' },
          { startAt: '2027-01-08T17:00:00.000Z' },
          { startAt: '2027-01-15T17:00:00.000Z' },
        ],
      },
    ],
    reservedByEnrollment: new Map([['algebra', 4000]]),
    openItems: [
      {
        kind: 'document',
        id: 'bill',
        outstandingMinor: 16000,
        dueDate: '2027-01-10',
        description: 'December 2026 lessons bill #8',
      },
      {
        kind: 'document',
        id: 'topup',
        outstandingMinor: 12000,
        dueDate: '2027-01-01',
        description: 'January 2027 top-up #7',
      },
    ],
    creditAvailableMinor: 500,
  });

  it('covers every learner and classroom on both options in one statement', () => {
    expect(statement.month).toBe('2026-12');
    expect(statement.nextMonth).toBe('2027-01');
    expect(
      statement.learners.map((learner) => [
        learner.learnerName,
        learner.classrooms.map((row) => [
          row.classroomTitle,
          row.paymentOption,
          row.billedMinor,
          row.topUpMinor,
          row.reservedCreditMinor,
        ]),
      ]),
    ).toEqual([
      [
        'Maya',
        [
          ['Algebra', 'lesson_credit', 0, 12000, 4000],
          ['Chemistry', 'pay_after', 0, 0, 0],
        ],
      ],
      ['Leo', [['Piano', 'pay_after', 16000, 0, 0]]],
    ]);
  });

  it('totals the open items for one Pay all due, earliest due date first, with grace', () => {
    expect(statement.totalDueMinor).toBe(28000);
    expect(statement.openItems.map((item) => item.id)).toEqual(['topup', 'bill']);
    expect(statement.nextDueDate).toBe('2027-01-01');
    expect(statement.graceEndsOn).toBe('2027-01-08');
  });

  it('explains what happens while unpaid, including the lesson on the 1st', () => {
    expect(statement.firstOfMonthLessons).toEqual([
      {
        learnerName: 'Maya',
        classroomTitle: 'Algebra',
        startAt: '2027-01-01T17:00:00.000Z',
        billingDate: '2027-01-01',
      },
    ]);
    expect(statement.whileUnpaid).toHaveLength(3);
    expect(statement.whileUnpaid[1]).toContain('lessons continue for 7 days');
    expect(statement.whileUnpaid[2]).toBe(
      'Maya has a lesson on Fri, Jan 1 (Algebra), the day the top-up is due. Pay before the lesson so it is covered.',
    );
  });

  it('labels the month for notices', () => {
    expect(statementMonthLabel('2026-12-01')).toBe('December 2026');
  });
});
