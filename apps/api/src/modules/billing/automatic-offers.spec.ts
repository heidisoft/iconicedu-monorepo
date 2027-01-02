import {
  countsOn,
  governingOfferRule,
  nextWeeklyPlanOffer,
  offerCountsOn,
  resolveOffers,
  type CountedEnrollment,
  type OfferRuleRow,
} from './automatic-offers';
import {
  buildEffectiveLessonQuote,
  withCurrentAdjustments,
} from './effective-lesson-quote';

const SUBJECT = 'subject-math';
const TUTOR = 'tutor-ann';
const LESSON = { subjectId: SUBJECT, tutorProfileId: TUTOR, classroomId: 'room-1' };

function rule(overrides: Partial<OfferRuleRow>): OfferRuleRow {
  return {
    id:
      overrides.id ??
      `${overrides.offerType ?? 'weekly_plan'}-${overrides.scope ?? 'organization'}`,
    offerType: 'weekly_plan',
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    classroomId: null,
    enabled: true,
    minCount: 2,
    basisPoints: 1000,
    label: 'Weekly plan saving',
    effectiveFrom: '2027-01-01',
    ...overrides,
  };
}

function enrollment(overrides: Partial<CountedEnrollment>): CountedEnrollment {
  return {
    learnerProfileId: 'kid-a',
    billingFamilyId: 'family-1',
    billingStartDate: '2027-01-01',
    withdrawnFrom: null,
    ...overrides,
  };
}

describe('governingOfferRule', () => {
  it('lets the most specific scope win: classroom, tutor in subject, tutor, subject, academy', () => {
    const rows = [
      rule({ scope: 'organization', basisPoints: 500 }),
      rule({ scope: 'subject', subjectId: SUBJECT, basisPoints: 600 }),
      rule({ scope: 'tutor', tutorProfileId: TUTOR, basisPoints: 700 }),
      rule({
        scope: 'tutor_subject',
        tutorProfileId: TUTOR,
        subjectId: SUBJECT,
        basisPoints: 800,
      }),
      rule({ scope: 'classroom', classroomId: 'room-1', basisPoints: 900 }),
    ];
    const order = [900, 800, 700, 600, 500];
    for (const [index, expected] of order.entries()) {
      const remaining = rows.slice(0, rows.length - index);
      expect(
        governingOfferRule(remaining, 'weekly_plan', LESSON, '2027-02-01')?.basisPoints,
      ).toBe(expected);
    }
  });

  it('ignores rules for other subjects, tutors and classrooms', () => {
    const rows = [
      rule({ scope: 'subject', subjectId: 'subject-art' }),
      rule({ scope: 'tutor', tutorProfileId: 'tutor-bo' }),
      rule({ scope: 'classroom', classroomId: 'room-2' }),
    ];
    expect(governingOfferRule(rows, 'weekly_plan', LESSON, '2027-02-01')).toBeNull();
  });

  it('uses the latest rule in effect on the date, so a switched-off scope wins over a wider one', () => {
    const rows = [
      rule({ scope: 'organization' }),
      rule({
        id: 'on',
        scope: 'subject',
        subjectId: SUBJECT,
        effectiveFrom: '2027-01-01',
      }),
      rule({
        id: 'off',
        scope: 'subject',
        subjectId: SUBJECT,
        enabled: false,
        effectiveFrom: '2027-03-01',
      }),
    ];
    expect(governingOfferRule(rows, 'weekly_plan', LESSON, '2027-02-15')?.id).toBe('on');
    expect(governingOfferRule(rows, 'weekly_plan', LESSON, '2027-03-01')?.id).toBe('off');
    expect(governingOfferRule(rows, 'weekly_plan', LESSON, '2026-12-31')).toBeNull();
  });
});

describe('countsOn', () => {
  it('counts a class from its billing start until it ends, plus the notice period', () => {
    const ended = enrollment({ withdrawnFrom: '2027-03-01' });
    expect(countsOn(ended, '2026-12-31', 14)).toBe(false);
    expect(countsOn(ended, '2027-02-28', 0)).toBe(true);
    expect(countsOn(ended, '2027-03-01', 0)).toBe(false);
    expect(countsOn(ended, '2027-03-14', 14)).toBe(true);
    expect(countsOn(ended, '2027-03-15', 14)).toBe(false);
  });

  it('never counts a class withdrawn without a dated end', () => {
    expect(countsOn(enrollment({ withdrawnWithoutDate: true }), '2027-02-01', 30)).toBe(
      false,
    );
  });
});

describe('offerCountsOn', () => {
  const enrollments = [
    enrollment({ learnerProfileId: 'kid-a' }),
    enrollment({ learnerProfileId: 'kid-a', billingStartDate: '2027-02-01' }),
    enrollment({ learnerProfileId: 'kid-b' }),
    // Another family's class for the same child does not make this family bigger.
    enrollment({ learnerProfileId: 'kid-c', billingFamilyId: 'family-2' }),
  ];

  it('counts the learner’s classes across families and the family’s distinct children', () => {
    expect(
      offerCountsOn(
        enrollments,
        { learnerProfileId: 'kid-a', billingFamilyId: 'family-1' },
        '2027-02-01',
        0,
      ),
    ).toMatchObject({ familyChildren: 2, learnerWeeklyClasses: 2 });
    expect(
      offerCountsOn(
        enrollments,
        { learnerProfileId: 'kid-a', billingFamilyId: 'family-1' },
        '2027-01-15',
        0,
      ),
    ).toMatchObject({ familyChildren: 2, learnerWeeklyClasses: 1 });
  });

  it('cannot count a family without a billing family', () => {
    expect(
      offerCountsOn(enrollments, { learnerProfileId: 'kid-a' }, '2027-02-01', 0)
        .familyChildren,
    ).toBe(0);
  });
});

describe('resolveOffers', () => {
  const rows = [
    rule({
      offerType: 'family',
      minCount: 2,
      basisPoints: 1000,
      label: 'Family discount',
    }),
    rule({ offerType: 'weekly_plan', minCount: 2, basisPoints: 1500 }),
  ];

  it('applies nothing until the thresholds are met', () => {
    expect(
      resolveOffers(
        rows,
        [],
        LESSON,
        { familyChildren: 1, learnerWeeklyClasses: 1 },
        '2027-02-01',
      ),
    ).toEqual({ rules: [], applied: [] });
  });

  it('applies only the largest offer by default', () => {
    const resolved = resolveOffers(
      rows,
      [],
      LESSON,
      { familyChildren: 2, learnerWeeklyClasses: 2 },
      '2027-02-01',
    );
    expect(resolved.applied).toEqual([
      { offerType: 'weekly_plan', label: 'Weekly plan saving', basisPoints: 1500 },
    ]);
    expect(resolved.rules).toEqual([
      {
        settingId: 'weekly_plan-organization',
        scope: 'offer',
        label: 'Weekly plan saving',
        value: { kind: 'percentage', basisPoints: 1500 },
      },
    ]);
  });

  it('adds offers up to the cap when the academy chooses to', () => {
    const resolved = resolveOffers(
      rows,
      [{ id: 'c1', mode: 'add_up', capBasisPoints: 2000, effectiveFrom: '2027-01-01' }],
      LESSON,
      { familyChildren: 3, learnerWeeklyClasses: 2 },
      '2027-02-01',
    );
    expect(resolved.applied.map((offer) => [offer.offerType, offer.basisPoints])).toEqual(
      [
        ['weekly_plan', 1500],
        ['family', 500],
      ],
    );
  });

  it('skips a switched-off offer', () => {
    const resolved = resolveOffers(
      [
        ...rows,
        rule({
          offerType: 'weekly_plan',
          scope: 'subject',
          subjectId: SUBJECT,
          enabled: false,
        }),
      ],
      [],
      LESSON,
      { familyChildren: 2, learnerWeeklyClasses: 2 },
      '2027-02-01',
    );
    expect(resolved.applied.map((offer) => offer.offerType)).toEqual(['family']);
  });
});

describe('nextWeeklyPlanOffer', () => {
  it('names the saving one more class reaches, and nothing once it is reached', () => {
    const rows = [rule({ minCount: 2, basisPoints: 1000 })];
    expect(nextWeeklyPlanOffer(rows, LESSON, 1, '2027-02-01')).toEqual({
      offerType: 'weekly_plan',
      label: 'Weekly plan saving',
      basisPoints: 1000,
      classesNeeded: 1,
    });
    expect(nextWeeklyPlanOffer(rows, LESSON, 2, '2027-02-01')).toBeNull();
    expect(
      nextWeeklyPlanOffer([rule({ enabled: false })], LESSON, 1, '2027-02-01'),
    ).toBeNull();
  });
});

describe('offers in the price', () => {
  const curriculum = {
    subjectRates: [{ id: 'rate', effectiveFrom: '2027-01-01', value: 4000 }],
    tutorRates: [],
    classroomRates: [],
    organizationMargins: [
      {
        id: 'margin',
        effectiveFrom: '2027-01-01',
        value: { kind: 'percentage' as const, basisPoints: 2500 },
      },
    ],
    subjectMargins: [],
    classroomMargins: [],
  };
  const quote = (
    offerRules?: Parameters<typeof buildEffectiveLessonQuote>[0]['offerRules'],
  ) =>
    buildEffectiveLessonQuote({
      lessonDate: '2027-02-01',
      quotedAt: new Date('2027-01-15T00:00:00Z'),
      baseMinutes: 60,
      lessonMinutes: 60,
      curriculum,
      offerRules,
    })!;

  it('comes out of the family price and margin, never tutor pay', () => {
    const plain = quote();
    const offered = quote(
      resolveOffers(
        [rule({ basisPoints: 1000 })],
        [],
        LESSON,
        { familyChildren: 0, learnerWeeklyClasses: 2 },
        '2027-02-01',
      ).rules,
    );
    expect(offered.snapshot.tutorPayMinor).toBe(plain.snapshot.tutorPayMinor);
    expect(offered.snapshot.familySubtotalMinor).toBe(4500);
    expect(offered.snapshot.discounts).toEqual([
      expect.objectContaining({ scope: 'offer', discountMinor: 500 }),
    ]);
  });

  it('is taken away at charge time once the family stops qualifying', () => {
    const booked = quote(
      resolveOffers(
        [rule({ basisPoints: 1000 })],
        [],
        LESSON,
        { familyChildren: 0, learnerWeeklyClasses: 2 },
        '2027-02-01',
      ).rules,
    ).snapshot;
    const now = quote().snapshot;
    expect(withCurrentAdjustments(booked, now).familySubtotalMinor).toBe(5000);
  });
});

describe('new child welcome (ADR-024)', () => {
  const welcome = rule({
    offerType: 'new_child',
    minCount: 4,
    basisPoints: 1000,
    label: 'Welcome saving',
  });
  const family = [
    enrollment({ learnerProfileId: 'kid-a', billingStartDate: '2027-01-01' }),
    enrollment({ learnerProfileId: 'kid-b', billingStartDate: '2027-03-01' }),
  ];

  it('knows a child joined while a brother or sister was in classes', () => {
    expect(
      offerCountsOn(
        family,
        { learnerProfileId: 'kid-b', billingFamilyId: 'family-1' },
        '2027-03-08',
        0,
      ),
    ).toMatchObject({ learnerFirstClassFrom: '2027-03-01', siblingAtFirstClass: true });
    // The first child had no one in classes before them.
    expect(
      offerCountsOn(
        family,
        { learnerProfileId: 'kid-a', billingFamilyId: 'family-1' },
        '2027-03-08',
        0,
      ),
    ).toMatchObject({ learnerFirstClassFrom: '2027-01-01', siblingAtFirstClass: false });
  });

  it('gives the saving for the welcome weeks from the first class, then stops', () => {
    const counts = offerCountsOn(
      family,
      { learnerProfileId: 'kid-b', billingFamilyId: 'family-1' },
      '2027-03-08',
      0,
    );
    expect(resolveOffers([welcome], [], LESSON, counts, '2027-03-01').applied).toEqual([
      { offerType: 'new_child', label: 'Welcome saving', basisPoints: 1000 },
    ]);
    expect(
      resolveOffers([welcome], [], LESSON, counts, '2027-03-28').applied,
    ).toHaveLength(1);
    expect(resolveOffers([welcome], [], LESSON, counts, '2027-03-29').applied).toEqual(
      [],
    );
  });

  it('gives nothing to a first child, or when the welcome is off here', () => {
    const first = offerCountsOn(
      family,
      { learnerProfileId: 'kid-a', billingFamilyId: 'family-1' },
      '2027-01-04',
      0,
    );
    expect(resolveOffers([welcome], [], LESSON, first, '2027-01-04').applied).toEqual([]);
    const second = offerCountsOn(
      family,
      { learnerProfileId: 'kid-b', billingFamilyId: 'family-1' },
      '2027-03-01',
      0,
    );
    const off = rule({
      ...welcome,
      id: 'off',
      scope: 'tutor',
      tutorProfileId: TUTOR,
      enabled: false,
    });
    expect(
      resolveOffers([welcome, off], [], LESSON, second, '2027-03-01').applied,
    ).toEqual([]);
  });

  it('competes with the family offer under "largest only"', () => {
    const counts = offerCountsOn(
      family,
      { learnerProfileId: 'kid-b', billingFamilyId: 'family-1' },
      '2027-03-01',
      0,
    );
    const familyOffer = rule({
      offerType: 'family',
      basisPoints: 500,
      label: 'Family discount',
    });
    expect(
      resolveOffers([welcome, familyOffer], [], LESSON, counts, '2027-03-01').applied,
    ).toEqual([{ offerType: 'new_child', label: 'Welcome saving', basisPoints: 1000 }]);
  });
});
