import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';

type Scope = Parameters<typeof readEffectiveLessonQuotes>[1];

/** One date through the batch reader the API uses. */
async function readEffectiveLessonQuote(
  reader: Parameters<typeof readEffectiveLessonQuotes>[0],
  { lessonDate, ...scope }: Scope & { lessonDate: string },
) {
  const quotes = await readEffectiveLessonQuotes(reader, scope, [lessonDate]);
  return quotes.get(lessonDate) ?? null;
}

const request = {
  orgId: 'org-a',
  subjectId: 'math',
  currency: 'USD',
  lessonDate: '2026-12-12',
  quotedAt: new Date('2026-12-05T12:00:00Z'),
  baseMinutes: 60,
  lessonMinutes: 60,
  gradeId: null,
};

describe('readEffectiveLessonQuotes', () => {
  const effectiveFrom = new Date('2026-12-01T00:00:00Z');

  it('loads scoped rows and passes persisted values through the shared pricing rules', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'rate', kind: 'subject_rate', amount: 4000, effectiveFrom, currency: 'USD' },
      {
        id: 'margin',
        kind: 'organization_margin',
        amount: 1500,
        marginUnit: 'percentage',
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    const quote = await readEffectiveLessonQuote({ findMany }, request);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId: 'org-a',
          currency: 'USD',
          effectiveFrom: { lte: new Date('2026-12-12T00:00:00Z') },
          OR: [
            {
              kind: { in: ['organization_margin', 'organization_family_price'] },
              createdAt: { lte: request.quotedAt },
            },
            {
              kind: { in: ['subject_rate', 'subject_margin', 'subject_family_price'] },
              subjectId: 'math',
              gradeId: null,
              createdAt: { lte: request.quotedAt },
            },
            { kind: 'organization_rate', createdAt: { lte: request.quotedAt } },
            {
              kind: { in: ['tax_rate', 'organization_discount'] },
              createdAt: { lte: request.quotedAt },
            },
            {
              kind: 'subject_discount',
              subjectId: 'math',
              createdAt: { lte: request.quotedAt },
            },
          ],
        },
      }),
    );
    expect(quote?.snapshot).toMatchObject({
      familySubtotalMinor: 4600,
      marginSettingId: 'margin',
    });
  });

  it('limits optional overrides to the exact qualified tutor and classroom', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await expect(
      readEffectiveLessonQuote(
        { findMany },
        { ...request, qualifiedTutorProfileId: 'tutor-a', classroomId: 'class-a' },
      ),
    ).resolves.toBeNull();
    expect(findMany.mock.calls[0][0].where.OR.slice(5)).toEqual([
      {
        kind: { in: ['tutor_subject_family_price', 'tutor_subject_margin'] },
        subjectId: 'math',
        tutorProfileId: 'tutor-a',
        gradeId: null,
        createdAt: { lte: request.quotedAt },
      },
      {
        kind: 'tutor_rate',
        subjectId: 'math',
        tutorProfileId: 'tutor-a',
        gradeId: null,
        approvedAt: { lte: request.quotedAt },
        createdAt: { lte: request.quotedAt },
      },
      {
        kind: 'tutor_classroom_rate',
        classroomId: 'class-a',
        tutorProfileId: 'tutor-a',
        approvedAt: { lte: request.quotedAt },
        createdAt: { lte: request.quotedAt },
      },
      {
        kind: {
          in: [
            'classroom_rate',
            'classroom_margin',
            'classroom_discount',
            'classroom_family_price',
          ],
        },
        classroomId: 'class-a',
        learnerProfileId: null,
        createdAt: { lte: request.quotedAt },
      },
    ]);
  });

  it('reads the prices for the student’s grade beside those for every grade (ADR-043)', async () => {
    for (const saved of ['grade_6', 'Grade 6', 'grade-6']) {
      const findMany = jest.fn().mockResolvedValue([]);
      await readEffectiveLessonQuote(
        { findMany },
        { ...request, qualifiedTutorProfileId: 'tutor-a', gradeId: saved },
      );
      const scopes = findMany.mock.calls[0][0].where.OR as Array<{ AND?: unknown }>;
      expect(scopes.filter((scope) => scope.AND)).toHaveLength(3);
      expect(scopes.find((scope) => scope.AND)?.AND).toEqual([
        { OR: [{ gradeId: null }, { gradeId: 'grade_6' }] },
      ]);
    }
  });

  it("reads one student's own prices in the class only when the lesson is priced for them (ADR-042)", async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await readEffectiveLessonQuote(
      { findMany },
      { ...request, classroomId: 'class-a', learnerProfileId: 'student-a' },
    );
    expect(findMany.mock.calls[0][0].where.OR.at(-1)).toEqual({
      kind: { in: ['classroom_rate', 'classroom_family_price'] },
      classroomId: 'class-a',
      learnerProfileId: 'student-a',
      createdAt: { lte: request.quotedAt },
    });
  });

  it("reads only that tutor's classroom rate, approved by the classroom read time", async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const asOf = new Date('2027-01-10T00:00:00Z');
    await readEffectiveLessonQuote(
      { findMany },
      { ...request, classroomId: 'class-a', classroomSettingsAsOf: asOf },
    );
    expect(
      findMany.mock.calls[0][0].where.OR.some(
        (scope: { kind?: unknown }) => scope.kind === 'tutor_classroom_rate',
      ),
    ).toBe(false);

    await readEffectiveLessonQuote(
      { findMany },
      {
        ...request,
        qualifiedTutorProfileId: 'tutor-a',
        classroomId: 'class-a',
        classroomSettingsAsOf: asOf,
      },
    );
    expect(findMany.mock.calls[1][0].where.OR).toContainEqual({
      kind: 'tutor_classroom_rate',
      classroomId: 'class-a',
      tutorProfileId: 'tutor-a',
      approvedAt: { lte: asOf },
      createdAt: { lte: asOf },
    });
  });

  it('reads classroom overrides added after booking, but keeps other settings locked', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const asOf = new Date('2027-01-10T00:00:00Z');
    await readEffectiveLessonQuote(
      { findMany },
      { ...request, classroomId: 'class-a', classroomSettingsAsOf: asOf },
    );
    const scopes = findMany.mock.calls[0][0].where.OR;
    expect(scopes[0].createdAt).toEqual({ lte: request.quotedAt });
    expect(scopes.at(-1).createdAt).toEqual({ lte: asOf });
  });

  it('applies discounts and tax read as of now, and family discounts only for that family', async () => {
    const asOf = new Date('2027-01-10T00:00:00Z');
    const findMany = jest.fn().mockResolvedValue([
      { id: 'rate', kind: 'subject_rate', amount: 4000, effectiveFrom, currency: 'USD' },
      {
        id: 'margin',
        kind: 'organization_margin',
        amount: 1000,
        marginUnit: 'fixed',
        effectiveFrom,
        currency: 'USD',
      },
      {
        id: 'sibling',
        kind: 'family_discount',
        amount: 1000,
        marginUnit: 'percentage',
        billingFamilyId: 'family-a',
        label: 'Sibling discount',
        effectiveFrom,
        currency: 'USD',
      },
      {
        id: 'gst',
        kind: 'tax_rate',
        amount: 1000,
        taxInclusive: false,
        label: 'GST',
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    const quote = await readEffectiveLessonQuote(
      { findMany },
      { ...request, billingFamilyId: 'family-a', classroomSettingsAsOf: asOf },
    );
    const scopes = findMany.mock.calls[0][0].where.OR;
    expect(scopes.at(-1)).toEqual({
      kind: 'family_discount',
      billingFamilyId: 'family-a',
      createdAt: { lte: asOf },
    });
    expect(quote?.snapshot).toMatchObject({
      tutorPayMinor: 4000,
      marginMinor: 1000,
      discountMinor: 500,
      familySubtotalMinor: 4500,
      discounts: [
        {
          settingId: 'sibling',
          scope: 'family',
          label: 'Sibling discount',
          discountMinor: 500,
        },
      ],
      taxLabel: 'GST',
      taxMinor: 450,
      familyTotalMinor: 4950,
    });
  });

  it('rejects an invalid calendar date before querying the database', async () => {
    const findMany = jest.fn();
    await expect(
      readEffectiveLessonQuote({ findMany }, { ...request, lessonDate: '2026-02-29' }),
    ).rejects.toThrow(RangeError);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('readEffectiveLessonQuotes in a family currency (ADR-035 phase 3)', () => {
  const effectiveFrom = new Date('2026-12-01T00:00:00Z');
  // The academy bills in USD; this family pays in AUD at 0.65 USD per AUD.
  const fx = { payCurrency: 'USD', billingCurrency: 'AUD', rate: '0.65', rateId: 'fx-1' };
  const audRequest = {
    ...request,
    currency: 'AUD',
    pay: new Map([[request.lessonDate, fx]]),
    academy: { currency: 'USD', fx: new Map([[request.lessonDate, fx]]) },
    roundingStepMinor: 50,
  };
  const tutorRate = {
    id: 'rate',
    kind: 'subject_rate',
    amount: 2000,
    effectiveFrom,
    currency: 'USD',
  };
  const tax = {
    id: 'tax',
    kind: 'tax_rate',
    amount: 1000,
    effectiveFrom,
    currency: 'USD',
    taxInclusive: false,
    label: 'GST',
  };

  it('converts an academy fixed margin at the month rate, rounds up, and keeps the tax rate', async () => {
    const findMany = jest.fn().mockResolvedValue([
      tutorRate,
      tax,
      {
        id: 'margin',
        kind: 'organization_margin',
        amount: 500,
        marginUnit: 'fixed',
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    const quote = await readEffectiveLessonQuote({ findMany }, audRequest);
    expect(findMany.mock.calls[0][0].where.currency).toEqual({ in: ['AUD', 'USD'] });
    // Pay US$20.00 is A$30.77, the margin US$5.00 is A$7.69: A$38.46 rounds up to A$38.50.
    expect(quote?.snapshot).toMatchObject({
      tutorPayMinor: 3077,
      marginMinor: 773,
      familySubtotalMinor: 3850,
      taxMinor: 385,
      familyTotalMinor: 4235,
      academyFx: fx,
    });
  });

  it('lets a setting in the family currency win over the academy one from the same date', async () => {
    const findMany = jest.fn().mockResolvedValue([
      tutorRate,
      {
        id: 'usd-margin',
        kind: 'organization_margin',
        amount: 500,
        marginUnit: 'fixed',
        effectiveFrom,
        currency: 'USD',
      },
      {
        id: 'aud-margin',
        kind: 'organization_margin',
        amount: 1000,
        marginUnit: 'fixed',
        effectiveFrom,
        currency: 'AUD',
      },
    ]);
    const quote = await readEffectiveLessonQuote({ findMany }, audRequest);
    expect(quote?.snapshot).toMatchObject({
      marginSettingId: 'aud-margin',
      familySubtotalMinor: 4100,
    });
  });

  it('prices with a tutor override or subject rule set in the family currency (phase 3b)', async () => {
    const academyMargin = {
      id: 'usd-margin',
      kind: 'organization_margin',
      amount: 500,
      marginUnit: 'fixed',
      effectiveFrom,
      currency: 'USD',
    };
    const subject = jest.fn().mockResolvedValue([
      tutorRate,
      academyMargin,
      {
        id: 'aud-subject',
        kind: 'subject_family_price',
        amount: 4500,
        effectiveFrom,
        currency: 'AUD',
      },
    ]);
    await expect(
      readEffectiveLessonQuote({ findMany: subject }, audRequest),
    ).resolves.toMatchObject({
      snapshot: { familySubtotalMinor: 4500 },
    });

    const tutor = jest.fn().mockResolvedValue([
      tutorRate,
      academyMargin,
      {
        id: 'aud-tutor',
        kind: 'tutor_subject_family_price',
        amount: 5200,
        effectiveFrom,
        currency: 'AUD',
      },
    ]);
    await expect(
      readEffectiveLessonQuote(
        { findMany: tutor },
        { ...audRequest, qualifiedTutorProfileId: 'tutor-a' },
      ),
    ).resolves.toMatchObject({
      snapshot: { familySubtotalMinor: 5200 },
    });
  });

  it('carries a percentage margin over and rounds a converted family price up', async () => {
    const percentage = jest.fn().mockResolvedValue([
      tutorRate,
      {
        id: 'margin',
        kind: 'organization_margin',
        amount: 1500,
        marginUnit: 'percentage',
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    await expect(
      readEffectiveLessonQuote({ findMany: percentage }, audRequest),
    ).resolves.toMatchObject({ snapshot: { familySubtotalMinor: 3550 } });

    const familyPrice = jest.fn().mockResolvedValue([
      tutorRate,
      {
        id: 'price',
        kind: 'organization_family_price',
        amount: 3000,
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    // US$30.00 an hour is A$46.15, rounded up to A$46.50.
    await expect(
      readEffectiveLessonQuote({ findMany: familyPrice }, audRequest),
    ).resolves.toMatchObject({ snapshot: { familySubtotalMinor: 4650 } });
  });

  it('gives no price when a fixed academy amount needs a rate the month does not have', async () => {
    const findMany = jest.fn().mockResolvedValue([
      tutorRate,
      {
        id: 'margin',
        kind: 'organization_margin',
        amount: 500,
        marginUnit: 'fixed',
        effectiveFrom,
        currency: 'USD',
      },
    ]);
    const noRate = { ...fx, rate: null, rateId: undefined };
    await expect(
      readEffectiveLessonQuote(
        { findMany },
        {
          ...audRequest,
          academy: { currency: 'USD', fx: new Map([[request.lessonDate, noRate]]) },
        },
      ),
    ).resolves.toBeNull();
  });
});
