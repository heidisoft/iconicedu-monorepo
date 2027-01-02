import {
  applyPaymentToItems,
  monthlyRunDue,
  planCreditTopUp,
  planLessonsBill,
  quoteFamilyPayment,
  type UpcomingLesson,
  topUpLineDescription,
} from './billing-documents-plan';

const lesson = (
  startAt: string,
  overrides: Partial<UpcomingLesson> = {},
): UpcomingLesson => ({
  enrollmentId: 'algebra',
  learnerProfileId: 'maya',
  classroomId: 'room',
  startAt,
  billingDate: startAt.slice(0, 10),
  priceMinor: 4000,
  reservedMinor: 0,
  ...overrides,
});

describe('planCreditTopUp', () => {
  const january = [
    lesson('2027-01-05T17:00:00Z'),
    lesson('2027-01-12T17:00:00Z'),
    lesson('2027-01-19T17:00:00Z'),
    lesson('2027-01-26T17:00:00Z'),
  ];

  it('asks for the month’s lessons minus available credit, reserving what credit covers now', () => {
    // "January top-up: 4 lessons ($160) minus your $40 credit = $120" (§1.1).
    const plan = planCreditTopUp(january, 4000);
    expect(plan.reserveNow.map((item) => item.lesson.startAt)).toEqual([
      '2027-01-05T17:00:00Z',
    ]);
    expect(plan.lines).toEqual([
      expect.objectContaining({ enrollmentId: 'algebra', amountMinor: 12000 }),
    ]);
    expect(plan).toMatchObject({
      subtotalMinor: 12000,
      creditAppliedMinor: 0,
      totalDueMinor: 12000,
    });
  });

  it('nets leftover credit that does not cover a whole lesson', () => {
    const plan = planCreditTopUp(january, 5000);
    expect(plan).toMatchObject({
      subtotalMinor: 12000,
      creditAppliedMinor: 1000,
      totalDueMinor: 11000,
    });
  });

  it('sends no top-up when credit already covers the month', () => {
    const plan = planCreditTopUp(
      january.map((item) => ({ ...item, reservedMinor: 4000 })),
      0,
    );
    expect(plan).toMatchObject({
      lines: [],
      subtotalMinor: 0,
      totalDueMinor: 0,
      reserveNow: [],
    });
    expect(planCreditTopUp(january, 16000).lines).toEqual([]);
  });

  it('keeps one line per classroom across learners', () => {
    const plan = planCreditTopUp(
      [
        lesson('2027-01-05T17:00:00Z'),
        lesson('2027-01-06T17:00:00Z', {
          enrollmentId: 'piano',
          learnerProfileId: 'leo',
          priceMinor: 3000,
        }),
      ],
      0,
    );
    expect(plan.lines.map((line) => [line.enrollmentId, line.amountMinor])).toEqual([
      ['algebra', 4000],
      ['piano', 3000],
    ]);
  });
});

describe('planLessonsBill', () => {
  const charge = (chargeId: string, amountMinor: number) => ({
    chargeId,
    enrollmentId: 'algebra',
    learnerProfileId: 'maya',
    classroomId: 'room',
    startAt: '2026-12-08T17:00:00Z',
    amountMinor,
  });

  it('applies available credit before the amount due', () => {
    expect(
      planLessonsBill([charge('a', 4000), charge('b', 4000)], [], 1500),
    ).toMatchObject({
      kind: 'lessons_bill',
      subtotalMinor: 8000,
      creditAppliedMinor: 1500,
      totalDueMinor: 6500,
    });
  });

  it('subtracts reversed lessons and becomes a credit note when they outweigh new ones', () => {
    const adjustment = {
      adjustsLineId: 'line',
      enrollmentId: 'algebra',
      learnerProfileId: 'maya',
      classroomId: 'room',
      startAt: '2026-11-03T17:00:00Z',
      amountMinor: 4000,
    };
    expect(planLessonsBill([charge('a', 4000)], [adjustment], 0)).toMatchObject({
      kind: 'lessons_bill',
      subtotalMinor: 0,
      totalDueMinor: 0,
    });
    expect(planLessonsBill([], [adjustment], 9000)).toMatchObject({
      kind: 'credit_note',
      subtotalMinor: -4000,
      totalDueMinor: 0,
    });
  });

  it('makes nothing when nothing is billable', () => {
    expect(planLessonsBill([], [], 0)).toBeNull();
  });
});

describe('quoteFamilyPayment', () => {
  const open = [
    {
      kind: 'document' as const,
      id: 'bill-dec',
      outstandingMinor: 8000,
      dueDate: '2027-01-10',
      description: 'December lessons',
    },
    {
      kind: 'document' as const,
      id: 'topup-jan',
      outstandingMinor: 12000,
      dueDate: '2027-01-01',
      description: 'January top-up',
    },
    {
      kind: 'owed_lesson' as const,
      id: 'owed-1',
      outstandingMinor: 4000,
      dueDate: '2026-12-15',
      description: 'Tue 15 Dec',
    },
  ];

  it('pays amounts owed first, then oldest due first, for Pay all due', () => {
    const quote = quoteFamilyPayment(open, { payAll: true });
    expect(quote.items.map((item) => item.id)).toEqual([
      'owed-1',
      'topup-jan',
      'bill-dec',
    ]);
    expect(quote.totalMinor).toBe(24000);
  });

  it('always includes amounts owed with a chosen item', () => {
    const quote = quoteFamilyPayment(open, { itemIds: ['bill-dec'] });
    expect(quote.items.map((item) => item.id)).toEqual(['owed-1', 'bill-dec']);
  });

  it('changes version when any amount changes', () => {
    const before = quoteFamilyPayment(open, { payAll: true }).version;
    const after = quoteFamilyPayment(
      open.map((item) =>
        item.id === 'bill-dec' ? { ...item, outstandingMinor: 7000 } : item,
      ),
      { payAll: true },
    ).version;
    expect(before).not.toBe(after);
    expect(quoteFamilyPayment(open, { payAll: true }).version).toBe(before);
  });
});

describe('applyPaymentToItems', () => {
  it('applies in quote order up to what is still outstanding and keeps the rest as credit', () => {
    expect(
      applyPaymentToItems(12000, [
        { position: 0, quotedMinor: 4000, outstandingMinor: 4000 },
        { position: 1, quotedMinor: 8000, outstandingMinor: 0 },
      ]),
    ).toEqual({
      applied: [
        { position: 0, appliedMinor: 4000 },
        { position: 1, appliedMinor: 0 },
      ],
      unappliedMinor: 8000,
    });
  });
});

describe('monthlyRunDue', () => {
  const settings = { noticeWindowDays: 5, completionCutoffDays: 3 };
  it('issues next month’s top-ups in the notice window and last month’s bills after the cutoff', () => {
    expect(monthlyRunDue('2026-12-26', settings)).toEqual({
      topUpMonth: null,
      billMonth: '2026-11-01',
    });
    expect(monthlyRunDue('2026-12-27', settings)).toEqual({
      topUpMonth: '2027-01-01',
      billMonth: '2026-11-01',
    });
    expect(monthlyRunDue('2027-01-02', settings)).toEqual({
      topUpMonth: null,
      billMonth: null,
    });
    expect(monthlyRunDue('2027-01-04', settings)).toEqual({
      topUpMonth: null,
      billMonth: '2026-12-01',
    });
  });
});

describe('topUpLineDescription', () => {
  it('says the monthly top-up keeps next month’s scheduled lessons paid ahead', () => {
    expect(
      topUpLineDescription({
        learnerName: 'Ana',
        kind: 'credit_top_up',
        month: '2027-01-01',
        lessonCount: 4,
      }),
    ).toBe('Ana: 4 lessons scheduled in January 2027, paid a month ahead');
  });

  it('says a catch-up pays for lessons this month that credit does not cover', () => {
    expect(
      topUpLineDescription({
        learnerName: 'Ana',
        kind: 'catch_up_top_up',
        month: '2026-12-01',
        lessonCount: 1,
      }),
    ).toBe('Ana: 1 lesson in December 2026 not yet covered by your credit');
  });
});
