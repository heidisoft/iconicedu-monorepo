import {
  buildTutorEarningsPeriods,
  coverUpAmounts,
  coverUpsOwedBy,
  coveringPayOf,
  payrollCsv,
  type EarningChargeFact,
  type EarningCoverUpFact,
  type EarningFacts,
} from './tutor-earnings-plan';

const TUTOR = 'tutor-a';
const OTHER = 'tutor-b';
const names = { learnerName: 'Ada', subjectName: 'Maths', classroomTitle: 'Ada · Maths' };

function charge(overrides: Partial<EarningChargeFact> = {}): EarningChargeFact {
  return {
    chargeId: `charge-${overrides.occurrenceKey ?? '2026-12-02T17:00:00.000Z'}`,
    enrollmentId: 'enrollment-1',
    occurrenceKey: '2026-12-02T17:00:00.000Z',
    billingDate: '2026-12-02',
    outcome: 'billable',
    tutorProfileId: TUTOR,
    currency: 'USD',
    scheduledMinutes: 60,
    chargeMinutes: 60,
    coverUpMinutes: 0,
    tutorPayMinor: 4000,
    familyPriceMinor: 4500,
    payTiming: 'on_delivery',
    familyPaid: false,
    notPaidReason: null,
    ...names,
    ...overrides,
  };
}

const facts = (overrides: Partial<EarningFacts>): EarningFacts => ({
  charges: [],
  coverUps: [],
  locks: [],
  occurrences: [],
  lateCancels: [],
  ...overrides,
});

const build = (input: Partial<EarningFacts>, showFamilyPrice = false, tutor = TUTOR) =>
  buildTutorEarningsPeriods({
    tutorProfileId: tutor,
    month: '2026-12',
    facts: facts(input),
    showFamilyPrice,
    today: '2026-12-20',
  });

describe('tutor earnings plan (TEST-023)', () => {
  it('splits earned lessons into payable and waiting for family payment by pay timing', () => {
    const [period] = build({
      charges: [
        charge({ occurrenceKey: '2026-12-02T17:00:00.000Z' }),
        charge({
          occurrenceKey: '2026-12-09T17:00:00.000Z',
          billingDate: '2026-12-09',
          payTiming: 'on_collection',
          familyPaid: false,
        }),
        charge({
          occurrenceKey: '2026-12-16T17:00:00.000Z',
          billingDate: '2026-12-16',
          payTiming: 'on_collection',
          familyPaid: true,
        }),
      ],
    });
    expect(period!.totals).toMatchObject({
      earnedMinor: 12000,
      payableMinor: 8000,
      waitingMinor: 4000,
    });
    expect(period!.payable).toHaveLength(2);
    expect(period!.waitingForFamilyPayment[0]).toMatchObject({
      familyPayment: 'pending',
      payable: false,
    });
    expect(
      period!.payable.find((row) => row.payTiming === 'on_collection'),
    ).toMatchObject({
      familyPayment: 'received',
    });
  });

  it('never shows the family price unless the organization allows it, and never the margin', () => {
    const [hidden] = build({ charges: [charge()] });
    expect(hidden!.payable[0]!.familyPriceMinor).toBeNull();
    expect(JSON.stringify(hidden)).not.toMatch(/margin/i);
    const [shown] = build({ charges: [charge()] }, true);
    expect(shown!.payable[0]!.familyPriceMinor).toBe(4500);
  });

  it('pays the verified minutes of a short lesson now and the rest once the cover-up is confirmed', () => {
    const short = charge({ coverUpMinutes: 15 });
    const owed: EarningCoverUpFact = {
      id: 'cover-1',
      enrollmentId: short.enrollmentId,
      occurrenceKey: short.occurrenceKey,
      lessonDate: '2026-12-02',
      originalTutorProfileId: TUTOR,
      coveringTutorProfileId: TUTOR,
      currency: 'USD',
      missingMinutes: 15,
      owedPayMinor: 1000,
      coveringPayMinor: null,
      status: 'owed',
      deadline: '2027-01-01',
      scheduledFor: null,
      confirmedOn: null,
      payTiming: 'on_delivery',
      familyPaid: true,
      ...names,
    };
    const [before] = build({ charges: [short], coverUps: [owed] });
    expect(before!.totals.earnedMinor).toBe(3000);
    expect(before!.totals.pendingMinor).toBe(1000);
    expect(before!.payable[0]!.minutes).toBe(45);

    const confirmed = {
      ...owed,
      status: 'confirmed' as const,
      coveringPayMinor: 1000,
      confirmedOn: '2026-12-10',
    };
    const [after] = build({ charges: [short], coverUps: [confirmed] });
    expect(after!.totals.earnedMinor).toBe(4000);
    expect(after!.totals.pendingMinor).toBe(0);
    expect(after!.payable.map((row) => row.kind)).toEqual(['lesson', 'cover_up']);
  });

  it('pays another covering tutor at their own rate and not the original tutor', () => {
    const short = charge({ coverUpMinutes: 15 });
    const cover: EarningCoverUpFact = {
      id: 'cover-1',
      enrollmentId: short.enrollmentId,
      occurrenceKey: short.occurrenceKey,
      lessonDate: '2026-12-02',
      originalTutorProfileId: TUTOR,
      coveringTutorProfileId: OTHER,
      currency: 'USD',
      missingMinutes: 15,
      owedPayMinor: 1000,
      coveringPayMinor: coveringPayOf(5000, 60, 15),
      status: 'confirmed',
      deadline: '2027-01-01',
      scheduledFor: null,
      confirmedOn: '2026-12-12',
      payTiming: 'on_delivery',
      familyPaid: true,
      ...names,
    };
    const [original] = build({ charges: [short], coverUps: [cover] });
    expect(original!.totals.earnedMinor).toBe(3000);
    const [other] = build({ charges: [short], coverUps: [cover] }, false, OTHER);
    expect(other!.totals.earnedMinor).toBe(1250);
    expect(other!.payable[0]).toMatchObject({
      kind: 'cover_up',
      statusReason: 'Covered for another tutor',
    });
  });

  it('lists pending, scheduled and not-paid lessons outside the payable groups', () => {
    const [period] = build({
      charges: [
        charge({
          occurrenceKey: '2026-12-03T17:00:00.000Z',
          outcome: 'not_billable',
          tutorPayMinor: 0,
          notPaidReason: 'Marked teacher absent',
        }),
      ],
      occurrences: [
        {
          enrollmentId: 'enrollment-1',
          occurrenceKey: '2026-12-10T17:00:00.000Z',
          startAt: '2026-12-10T17:00:00.000Z',
          billingDate: '2026-12-10',
          tutorProfileId: TUTOR,
          currency: 'USD',
          minutes: 60,
          estimatedPayMinor: 4000,
          estimatedFamilyPriceMinor: 4500,
          past: true,
          onHold: true,
          payTiming: 'on_delivery',
          ...names,
        },
        {
          enrollmentId: 'enrollment-1',
          occurrenceKey: '2026-12-24T17:00:00.000Z',
          startAt: '2026-12-24T17:00:00.000Z',
          billingDate: '2026-12-24',
          tutorProfileId: TUTOR,
          currency: 'USD',
          minutes: 60,
          estimatedPayMinor: 4000,
          estimatedFamilyPriceMinor: 4500,
          past: false,
          onHold: false,
          payTiming: 'on_delivery',
          ...names,
        },
      ],
    });
    expect(period!.totals).toMatchObject({
      earnedMinor: 0,
      pendingMinor: 4000,
      scheduledMinor: 4000,
      payableMinor: 0,
      notPaidCount: 1,
    });
    expect(period!.other.map((row) => row.statusReason)).toEqual([
      'Marked teacher absent',
      'On hold until staff resolve it',
      null,
    ]);
  });

  it('keeps an approved month fixed and shows a later change as an adjustment in the month it happened', () => {
    const lessonKey = {
      enrollmentId: 'enrollment-1',
      occurrenceKey: '2026-11-25T17:00:00.000Z',
    };
    const lock = {
      tutorProfileId: TUTOR,
      currency: 'USD',
      learnerName: 'Ada',
      ...lessonKey,
      lockedChargeId: 'v1',
      lockedPayMinor: 4000,
      periodMonth: '2026-11',
      currentChargeId: 'v2',
      currentPayMinor: 0,
      currentWrittenOn: '2026-12-05',
    };
    const november = buildTutorEarningsPeriods({
      tutorProfileId: TUTOR,
      month: '2026-11',
      facts: facts({
        charges: [
          charge({
            ...lessonKey,
            chargeId: 'v2',
            billingDate: '2026-11-25',
            outcome: 'not_billable',
            tutorPayMinor: 0,
          }),
        ],
        locks: [lock],
      }),
      showFamilyPrice: false,
      today: '2026-12-20',
    });
    expect(november[0]!.totals.earnedMinor).toBe(4000);
    expect(november[0]!.payable[0]!.locked).toBe(true);
    const [december] = build({ locks: [lock] });
    expect(december!.adjustments).toEqual([
      expect.objectContaining({ forMonth: '2026-11', deltaMinor: -4000 }),
    ]);
    expect(december!.totals.payableMinor).toBe(-4000);
  });

  it('never includes another tutor’s lessons', () => {
    expect(build({ charges: [charge({ tutorProfileId: OTHER })] })).toEqual([]);
  });

  it('splits cover-up pay without losing a minor unit and rounds the family share down', () => {
    expect(
      coverUpAmounts({
        tutorPayMinor: 4001,
        familyPriceMinor: 4501,
        chargeMinutes: 60,
        missingMinutes: 20,
      }),
    ).toEqual({ owedPayMinor: 1334, verifiedPayMinor: 2667, familyShareMinor: 1500 });
    expect(() =>
      coverUpAmounts({
        tutorPayMinor: 1,
        familyPriceMinor: 1,
        chargeMinutes: 30,
        missingMinutes: 40,
      }),
    ).toThrow(RangeError);
  });

  it('lists the cover-ups a tutor owes with overdue deadlines first', () => {
    const base = {
      enrollmentId: 'e',
      lessonDate: '2026-11-01',
      originalTutorProfileId: TUTOR,
      coveringTutorProfileId: TUTOR,
      currency: 'USD',
      missingMinutes: 10,
      owedPayMinor: 500,
      coveringPayMinor: null,
      scheduledFor: null,
      confirmedOn: null,
      payTiming: null,
      familyPaid: true,
      ...names,
    };
    const owed = coverUpsOwedBy(
      TUTOR,
      [
        {
          ...base,
          id: 'b',
          occurrenceKey: '2026-12-01T00:00:00Z',
          status: 'owed',
          deadline: '2026-12-31',
        },
        {
          ...base,
          id: 'a',
          occurrenceKey: '2026-11-01T00:00:00Z',
          status: 'scheduled',
          deadline: '2026-12-01',
        },
        {
          ...base,
          id: 'c',
          occurrenceKey: '2026-11-01T00:00:00Z',
          status: 'confirmed',
          deadline: '2026-12-01',
        },
      ],
      '2026-12-20',
    );
    expect(owed.map((row) => [row.id, row.overdue])).toEqual([
      ['a', true],
      ['b', false],
    ]);
  });

  it('puts only payable items in the payroll CSV, so its total equals the tutors’ payable totals', () => {
    const periods = build({
      charges: [
        charge(),
        charge({
          occurrenceKey: '2026-12-09T17:00:00.000Z',
          billingDate: '2026-12-09',
          payTiming: 'on_collection',
        }),
      ],
    });
    const csv = payrollCsv([{ tutorProfileId: TUTOR, tutorName: '=Ada, "A"', periods }]);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=Ada, ""A"""`);
    const total = lines
      .slice(1)
      .reduce((sum, line) => sum + Number(line.split(',').at(-5)), 0);
    expect(total).toBe(periods[0]!.totals.payableMinor);
    // Paid in the billing currency: the billing columns repeat the pay.
    expect(lines[1]!.endsWith(',4000,40.00,USD,4000,40.00')).toBe(true);
  });
});

describe('late-cancel share (#370)', () => {
  it('is payable in the month of the cancellation and reaches the payroll CSV', () => {
    const [period] = build({
      lateCancels: [
        {
          changeId: 'change-1',
          enrollmentId: 'enrollment-1',
          occurrenceKey: '2027-01-02T15:00:00.000Z',
          tutorProfileId: TUTOR,
          currency: 'USD',
          payMinor: 2000,
          earnedOn: '2026-12-31',
          learnerName: 'Maya',
          subjectName: 'Math',
          classroomTitle: 'Algebra',
        },
      ],
    });
    expect(period!.totals).toMatchObject({ earnedMinor: 2000, payableMinor: 2000 });
    expect(period!.payable).toEqual([
      expect.objectContaining({
        kind: 'late_cancel',
        payMinor: 2000,
        date: '2026-12-31',
      }),
    ]);
    expect(
      payrollCsv([{ tutorProfileId: TUTOR, tutorName: 'Sam', periods: [period!] }]),
    ).toContain('late_cancel,2026-12-31,Maya,Math,0,2000,20.00');
  });
});

describe('a tutor paid in another currency (ADR-026 step 2b)', () => {
  // LKR 2,000 an hour at 300 LKR per USD: USD 6.67 of a USD 15 family price.
  const lkrCharge = (overrides: Partial<EarningChargeFact> = {}) =>
    charge({
      currency: 'LKR',
      tutorPayMinor: 200000,
      billingCurrency: 'USD',
      tutorPayBillingMinor: 667,
      familyPriceMinor: 1500,
      ...overrides,
    });
  const staffBuild = (input: Partial<EarningFacts>, tutor = TUTOR) =>
    buildTutorEarningsPeriods({
      tutorProfileId: tutor,
      month: '2026-12',
      facts: facts(input),
      showFamilyPrice: true,
      today: '2026-12-20',
      showBillingEquivalent: true,
    });

  it('shows the tutor their pay in their own currency, never the USD equivalent', () => {
    const [period] = build({ charges: [lkrCharge()] }, true);
    expect(period).toMatchObject({ currency: 'LKR', totals: { earnedMinor: 200000 } });
    expect(period!.billingCurrency).toBeUndefined();
    expect(period!.billingTotals).toBeUndefined();
    expect(period!.payable[0]).toMatchObject({
      payMinor: 200000,
      familyPriceMinor: 1500,
      familyPriceCurrency: 'USD',
    });
    expect(period!.payable[0]).not.toHaveProperty('billingEquivalentMinor');
  });

  it('gives staff the USD equivalent beside the pay, per lesson and in total', () => {
    const [period] = staffBuild({
      charges: [
        lkrCharge(),
        lkrCharge({
          occurrenceKey: '2026-12-09T17:00:00.000Z',
          billingDate: '2026-12-09',
          tutorPayMinor: 100000,
          tutorPayBillingMinor: 333,
        }),
      ],
    });
    expect(period).toMatchObject({
      currency: 'LKR',
      totals: { earnedMinor: 300000, payableMinor: 300000 },
      billingCurrency: 'USD',
      billingTotals: { earnedMinor: 1000, payableMinor: 1000 },
    });
    expect(period!.payable.map((row) => row.billingEquivalentMinor)).toEqual([667, 333]);
  });

  it('splits a short lesson in both currencies', () => {
    const short = lkrCharge({ coverUpMinutes: 15 });
    const [period] = staffBuild({ charges: [short] });
    expect(period!.totals).toMatchObject({ earnedMinor: 150000 });
    expect(period!.billingTotals).toMatchObject({ earnedMinor: 500 });
  });

  it('puts an LKR adjustment and its USD equivalent on the approved month correction', () => {
    const [december] = staffBuild({
      locks: [
        {
          tutorProfileId: TUTOR,
          currency: 'LKR',
          billingCurrency: 'USD',
          learnerName: 'Ada',
          enrollmentId: 'enrollment-1',
          occurrenceKey: '2026-11-25T17:00:00.000Z',
          lockedChargeId: 'v1',
          lockedPayMinor: 200000,
          lockedPayBillingMinor: 667,
          periodMonth: '2026-11',
          currentChargeId: 'v2',
          currentPayMinor: 0,
          currentPayBillingMinor: 0,
          currentWrittenOn: '2026-12-05',
        },
      ],
    });
    expect(december!.adjustments[0]).toMatchObject({
      deltaMinor: -200000,
      billingEquivalentMinor: -667,
    });
    expect(december!.billingTotals!.payableMinor).toBe(-667);
  });

  it('pays a USD covering tutor in USD for an LKR tutor’s lesson', () => {
    const short = lkrCharge({ coverUpMinutes: 15 });
    const cover: EarningCoverUpFact = {
      id: 'cover-1',
      enrollmentId: short.enrollmentId,
      occurrenceKey: short.occurrenceKey,
      lessonDate: '2026-12-02',
      originalTutorProfileId: TUTOR,
      coveringTutorProfileId: OTHER,
      currency: 'LKR',
      billingCurrency: 'USD',
      missingMinutes: 15,
      owedPayMinor: 50000,
      owedPayBillingMinor: 167,
      coveringCurrency: 'USD',
      coveringPayMinor: 1250,
      coveringPayBillingMinor: 1250,
      status: 'confirmed',
      deadline: '2027-01-01',
      scheduledFor: null,
      confirmedOn: '2026-12-12',
      payTiming: 'on_delivery',
      familyPaid: true,
      ...names,
    };
    const original = staffBuild({ charges: [short], coverUps: [cover] });
    expect(original.map((period) => period.currency)).toEqual(['LKR']);
    expect(original[0]!.totals.earnedMinor).toBe(150000);
    const other = staffBuild({ charges: [short], coverUps: [cover] }, OTHER);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ currency: 'USD', totals: { earnedMinor: 1250 } });
    expect(other[0]!.billingCurrency).toBeUndefined();
  });

  it('adds the USD equivalent to the payroll CSV, so payroll can total it in one currency', () => {
    const periods = staffBuild({ charges: [lkrCharge()] });
    const csv = payrollCsv([{ tutorProfileId: TUTOR, tutorName: 'Nimal', periods }]);
    const [header, line] = csv.trim().split('\n');
    expect(
      header!.endsWith(
        'pay_minor,pay,billing_currency,billing_equivalent_minor,billing_equivalent',
      ),
    ).toBe(true);
    expect(line).toContain(',LKR,lesson,');
    expect(line!.endsWith(',200000,2000.00,USD,667,6.67')).toBe(true);
  });
});
