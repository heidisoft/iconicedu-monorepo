import { buildEffectiveLessonQuote, type QuoteInput } from './effective-lesson-quote';

const quotedAt = new Date('2026-12-05T12:00:00Z');
const input = {
  lessonDate: '2026-12-12',
  quotedAt,
  baseMinutes: 60,
  lessonMinutes: 60,
  curriculum: {
    subjectRates: [
      { id: 'future', effectiveFrom: '2027-01-01', value: 6000 },
      { id: 'subject', effectiveFrom: '2026-12-01', value: 4000 },
    ],
    tutorRates: [
      { id: 'pending', effectiveFrom: '2026-12-12', value: 9000, approvedAt: null },
      {
        id: 'approved-later',
        effectiveFrom: '2026-12-11',
        value: 8000,
        approvedAt: new Date('2026-12-06T00:00:00Z'),
      },
      { id: 'approved', effectiveFrom: '2026-12-10', value: 4500, approvedAt: quotedAt },
    ],
    classroomRates: [],
    organizationMargins: [
      {
        id: 'margin',
        effectiveFrom: '2026-12-01',
        value: { kind: 'fixed' as const, minorUnits: 500 },
      },
    ],
    subjectMargins: [],
    classroomMargins: [],
  },
};

describe('buildEffectiveLessonQuote', () => {
  it('uses approved settings applicable to the occurrence date', () => {
    expect(buildEffectiveLessonQuote(input)?.snapshot).toMatchObject({
      tutorRateSettingId: 'approved',
      marginSettingId: 'margin',
      familySubtotalMinor: 5000,
    });
  });

  it('uses a rate beginning on the occurrence date', () => {
    expect(
      buildEffectiveLessonQuote({
        ...input,
        lessonDate: '2027-01-01',
        curriculum: { ...input.curriculum, tutorRates: [] },
      })?.snapshot,
    ).toMatchObject({ tutorRateSettingId: 'future', familySubtotalMinor: 6500 });
  });

  it('returns no quote if the effective baseline is missing', () => {
    expect(buildEffectiveLessonQuote({ ...input, lessonDate: '2026-11-30' })).toBeNull();
  });

  it('changes the version when the winning setting changes at the same price', () => {
    const previous = buildEffectiveLessonQuote(input);
    expect(
      buildEffectiveLessonQuote({ ...input, quotedAt: new Date('2026-12-05T13:00:00Z') }),
    ).toEqual(previous);
    const updated = buildEffectiveLessonQuote({
      ...input,
      curriculum: {
        ...input.curriculum,
        classroomRates: [
          { id: 'override', effectiveFrom: input.lessonDate, value: 4500 },
        ],
      },
    });
    expect(updated?.snapshot.familySubtotalMinor).toBe(
      previous?.snapshot.familySubtotalMinor,
    );
    expect(updated?.version).not.toBe(previous?.version);
  });

  describe('tutor classroom rates', () => {
    const approvedAt = new Date('2026-12-01T00:00:00Z');
    const withRates = (
      classroomRates: QuoteInput['curriculum']['classroomRates'],
      tutorClassroomRates: QuoteInput['curriculum']['tutorClassroomRates'],
    ) =>
      buildEffectiveLessonQuote({
        ...input,
        curriculum: { ...input.curriculum, classroomRates, tutorClassroomRates },
      });

    it('overrides the tutor subject rate once approved', () => {
      const quote = withRates(
        [],
        [{ id: 'tutor-class', effectiveFrom: '2026-12-01', value: 5200, approvedAt }],
      );
      expect(quote?.snapshot).toMatchObject({
        tutorRateSettingId: 'tutor-class',
        tutorRateMinor: 5200,
        tutorRateSource: 'classroom',
      });
    });

    it('is ignored while it waits for approval', () => {
      const quote = withRates(
        [],
        [{ id: 'pending', effectiveFrom: '2026-12-01', value: 5200, approvedAt: null }],
      );
      expect(quote?.snapshot.tutorRateSettingId).not.toBe('pending');
    });

    it('competes with the staff classroom agreement: the newer one wins, staff on a tie', () => {
      const staff = { id: 'staff', effectiveFrom: '2026-12-01', value: 4800 };
      const tutorNewer = {
        id: 'tutor-class',
        effectiveFrom: '2026-12-03',
        value: 5200,
        approvedAt,
      };
      expect(withRates([staff], [tutorNewer])?.snapshot.tutorRateSettingId).toBe(
        'tutor-class',
      );
      expect(
        withRates([{ ...staff, effectiveFrom: '2026-12-04' }], [tutorNewer])?.snapshot
          .tutorRateSettingId,
      ).toBe('staff');
      expect(
        withRates([staff], [{ ...tutorNewer, effectiveFrom: '2026-12-01' }])?.snapshot
          .tutorRateSettingId,
      ).toBe('staff');
    });
  });
});

describe('family prices (ADR-026)', () => {
  const price = (id: string, effectiveFrom: string, value: number) => ({
    id,
    effectiveFrom,
    value,
  });
  const noPrices = {
    organization: [],
    subject: [],
    tutor: [],
    tutorSubject: [],
    classroom: [],
  };
  const withPrices = (familyPrices: Partial<typeof noPrices>, extra = {}) =>
    buildEffectiveLessonQuote({
      ...input,
      curriculum: {
        ...input.curriculum,
        ...extra,
        familyPrices: { ...noPrices, ...familyPrices },
      },
    })?.snapshot;

  it('prices a tutor’s lessons at their family price, whatever the tutor is paid', () => {
    // Tutor paid 45.00 an hour; families pay 15.00 more than the 5.00 margin would give.
    expect(
      withPrices({ tutor: [price('tutor-price', '2026-12-01', 6000)] }),
    ).toMatchObject({
      tutorPayMinor: 4500,
      marginMinor: 1500,
      familySubtotalMinor: 6000,
      margin: { kind: 'family_price', hourlyMinor: 6000 },
      marginSource: 'tutor_family_price',
      marginSettingId: 'tutor-price',
    });
  });

  it('lets the margin go negative when the tutor costs more than the price', () => {
    expect(withPrices({ tutor: [price('cheap', '2026-12-01', 4000)] })).toMatchObject({
      tutorPayMinor: 4500,
      marginMinor: -500,
      familySubtotalMinor: 4000,
    });
  });

  it('scales the price per hour with the lesson length', () => {
    expect(
      buildEffectiveLessonQuote({
        ...input,
        lessonMinutes: 45,
        curriculum: {
          ...input.curriculum,
          familyPrices: {
            ...noPrices,
            subject: [price('subject-price', '2026-12-01', 6000)],
          },
        },
      })?.snapshot,
    ).toMatchObject({
      tutorPayMinor: 3375,
      marginMinor: 1125,
      familySubtotalMinor: 4500,
    });
  });

  it('uses the most specific level: tutor in subject, then tutor, then subject, then academy', () => {
    const all = {
      organization: [price('org', '2026-12-01', 5000)],
      subject: [price('subject', '2026-12-01', 5500)],
      tutor: [price('tutor', '2026-12-01', 6000)],
      tutorSubject: [price('tutor-subject', '2026-12-01', 6500)],
    };
    expect(withPrices(all)?.marginSettingId).toBe('tutor-subject');
    expect(withPrices({ ...all, tutorSubject: [] })?.marginSettingId).toBe('tutor');
    expect(withPrices({ ...all, tutorSubject: [], tutor: [] })?.marginSettingId).toBe(
      'subject',
    );
    // A classroom margin is more specific than any family price but the classroom's own.
    expect(
      withPrices(all, {
        classroomMargins: [
          {
            id: 'class-margin',
            effectiveFrom: '2026-12-01',
            value: { kind: 'fixed', minorUnits: 100 },
          },
        ],
      })?.marginSettingId,
    ).toBe('class-margin');
  });

  it('at one level, the newer of a margin and a family price wins', () => {
    const subjectMargin = (effectiveFrom: string) => ({
      subjectMargins: [
        {
          id: 'subject-margin',
          effectiveFrom,
          value: { kind: 'fixed' as const, minorUnits: 900 },
        },
      ],
    });
    const subject = [price('subject-price', '2026-12-05', 6000)];
    expect(withPrices({ subject }, subjectMargin('2026-12-01'))?.marginSettingId).toBe(
      'subject-price',
    );
    expect(withPrices({ subject }, subjectMargin('2026-12-08'))?.marginSettingId).toBe(
      'subject-margin',
    );
    // A tie goes to the family price.
    expect(withPrices({ subject }, subjectMargin('2026-12-05'))?.marginSettingId).toBe(
      'subject-price',
    );
  });

  it('ends a family price with a zero, falling back to the margin', () => {
    expect(
      withPrices({
        tutor: [
          price('tutor-price', '2026-12-01', 6000),
          price('ended', '2026-12-10', 0),
        ],
      }),
    ).toMatchObject({ marginSettingId: 'margin', familySubtotalMinor: 5000 });
  });

  it('prices without an academy margin when a family price applies', () => {
    expect(
      withPrices(
        { organization: [price('org-price', '2026-12-01', 6000)] },
        { organizationMargins: [] },
      ),
    ).toMatchObject({ marginSettingId: 'org-price', familySubtotalMinor: 6000 });
    expect(withPrices({}, { organizationMargins: [] })).toBeUndefined();
  });

  it('keeps the family price when discounts apply, taking them from the margin', () => {
    expect(
      withPrices(
        { tutor: [price('tutor-price', '2026-12-01', 6000)] },
        {
          discounts: [
            {
              id: 'ten-off',
              effectiveFrom: '2026-12-01',
              scope: 'organization',
              scopeId: '',
              value: { kind: 'percentage', basisPoints: 1000 },
            },
          ],
        },
      ),
    ).toMatchObject({
      tutorPayMinor: 4500,
      marginMinor: 1500,
      discountMinor: 600,
      familySubtotalMinor: 5400,
    });
  });
});

describe('a tutor paid in another currency (ADR-026 step 2)', () => {
  // The curriculum's rates are the tutor's, in LKR: 4500 here is LKR 45.00.
  const payFx = { payCurrency: 'LKR', billingCurrency: 'USD', rate: '3', rateId: 'dec' };
  const tutorPrice = {
    organization: [],
    subject: [],
    tutor: [{ id: 'tutor-price', effectiveFrom: '2026-12-01', value: 2000 }],
    tutorSubject: [],
    classroom: [],
  };

  it('converts the LKR pay and keeps the family price in USD', () => {
    expect(
      buildEffectiveLessonQuote({
        ...input,
        curriculum: { ...input.curriculum, familyPrices: tutorPrice },
        payFx,
      })?.snapshot,
    ).toMatchObject({
      tutorRateMinor: 4500,
      tutorPayLocalMinor: 4500,
      tutorPayMinor: 1500,
      marginMinor: 500,
      familySubtotalMinor: 2000,
      payFx,
    });
  });

  describe('with a margin (ADR-027)', () => {
    // LKR 2,000.00 an hour at 300 LKR per USD is $6.67.
    const lkrRate = {
      ...input.curriculum,
      tutorRates: [
        { id: 'lkr', effectiveFrom: '2026-12-10', value: 200_000, approvedAt: quotedAt },
      ],
    };
    const at300 = { ...payFx, rate: '300' };

    it('adds the fixed margin to the converted pay and rounds the price up to a whole dollar', () => {
      expect(
        buildEffectiveLessonQuote({ ...input, curriculum: lkrRate, payFx: at300 })
          ?.snapshot,
      ).toMatchObject({
        tutorPayLocalMinor: 200_000,
        tutorPayMinor: 667,
        marginMinor: 533,
        familySubtotalMinor: 1200,
        marginSource: 'organization',
      });
    });

    it('takes a percentage of the converted pay, then rounds up', () => {
      expect(
        buildEffectiveLessonQuote({
          ...input,
          curriculum: {
            ...lkrRate,
            organizationMargins: [
              {
                id: 'pct',
                effectiveFrom: '2026-12-01',
                value: { kind: 'percentage' as const, basisPoints: 1000 },
              },
            ],
          },
          payFx: at300,
        })?.snapshot,
      ).toMatchObject({ tutorPayMinor: 667, marginMinor: 133, familySubtotalMinor: 800 });
    });

    it('leaves a price that is already a whole dollar alone', () => {
      expect(buildEffectiveLessonQuote({ ...input, payFx })?.snapshot).toMatchObject({
        tutorPayMinor: 1500,
        marginMinor: 500,
        familySubtotalMinor: 2000,
      });
    });
  });

  it('has no price without a rate', () => {
    expect(
      buildEffectiveLessonQuote({
        ...input,
        curriculum: { ...input.curriculum, familyPrices: tutorPrice },
        payFx: { ...payFx, rate: null },
      }),
    ).toBeNull();
  });
});

describe('a margin for one tutor (ADR-027)', () => {
  const margin = (
    id: string,
    effectiveFrom: string,
    minorUnits: number,
    createdAt?: Date,
  ) => ({
    id,
    effectiveFrom,
    value: { kind: 'fixed' as const, minorUnits },
    ...(createdAt ? { createdAt } : {}),
  });
  const prices = (
    tutor: Array<{ id: string; effectiveFrom: string; value: number; createdAt?: Date }>,
    tutorSubject: typeof tutor = [],
  ) => ({
    organization: [],
    subject: [],
    tutor,
    tutorSubject,
    classroom: [],
  });
  const quote = (curriculum: Partial<QuoteInput['curriculum']>) =>
    buildEffectiveLessonQuote({
      ...input,
      curriculum: { ...input.curriculum, ...curriculum },
    })?.snapshot;

  it('comes before the subject and academy margins', () => {
    expect(
      quote({
        subjectMargins: [margin('subject-margin', '2026-12-01', 700)],
        tutorMargins: [margin('tutor-margin', '2026-12-01', 1000)],
      }),
    ).toMatchObject({
      marginSource: 'tutor_margin',
      marginSettingId: 'tutor-margin',
      marginMinor: 1000,
      familySubtotalMinor: 5500,
    });
  });

  it('for one subject comes before the tutor’s price for all subjects', () => {
    expect(
      quote({
        tutorSubjectMargins: [margin('tutor-subject-margin', '2026-12-01', 800)],
        familyPrices: prices([
          { id: 'tutor-price', effectiveFrom: '2026-12-05', value: 7000 },
        ]),
      }),
    ).toMatchObject({ marginSource: 'tutor_subject_margin', familySubtotalMinor: 5300 });
  });

  it('gives way to a newer family price for the tutor, and the other way round', () => {
    const tutorMargins = [margin('tutor-margin', '2026-12-01', 1000)];
    expect(
      quote({
        tutorMargins,
        familyPrices: prices([
          { id: 'tutor-price', effectiveFrom: '2026-12-05', value: 6000 },
        ]),
      }),
    ).toMatchObject({ marginSource: 'tutor_family_price', familySubtotalMinor: 6000 });
    expect(
      quote({
        tutorMargins,
        familyPrices: prices([
          { id: 'tutor-price', effectiveFrom: '2026-11-01', value: 6000 },
        ]),
      }),
    ).toMatchObject({ marginSource: 'tutor_margin', familySubtotalMinor: 5500 });
  });

  it('ends with a newer family price of 0, so the academy pricing applies again', () => {
    expect(
      quote({
        tutorMargins: [margin('tutor-margin', '2026-12-01', 1000)],
        familyPrices: prices([{ id: 'ended', effectiveFrom: '2026-12-05', value: 0 }]),
      }),
    ).toMatchObject({ marginSource: 'organization', familySubtotalMinor: 5000 });
  });

  it('on the same start date, the setting saved later wins', () => {
    const earlier = new Date('2026-12-01T09:00:00Z');
    const later = new Date('2026-12-01T10:00:00Z');
    expect(
      quote({
        tutorMargins: [margin('tutor-margin', '2026-12-01', 1000, later)],
        familyPrices: prices([
          {
            id: 'tutor-price',
            effectiveFrom: '2026-12-01',
            value: 6000,
            createdAt: earlier,
          },
        ]),
      }),
    ).toMatchObject({ marginSource: 'tutor_margin' });
    expect(
      quote({
        tutorMargins: [margin('tutor-margin', '2026-12-01', 1000, earlier)],
        familyPrices: prices([
          {
            id: 'tutor-price',
            effectiveFrom: '2026-12-01',
            value: 6000,
            createdAt: later,
          },
        ]),
      }),
    ).toMatchObject({ marginSource: 'tutor_family_price' });
  });

  it('is not rounded for a tutor paid in the billing currency', () => {
    expect(
      quote({
        tutorMargins: [
          {
            id: 'pct',
            effectiveFrom: '2026-12-01',
            value: { kind: 'percentage' as const, basisPoints: 1250 },
          },
        ],
      }),
    ).toMatchObject({ marginMinor: 563, familySubtotalMinor: 5063 });
  });
});
