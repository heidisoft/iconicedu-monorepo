import {
  buildEffectiveLessonQuote,
  familyPayableMinor,
  retaxSnapshot,
  withCurrentAdjustments,
  type DiscountSetting,
} from './effective-lesson-quote';
import { calculateLessonDiscounts, calculateLineTax } from './lesson-price';
import { priceLessonCharge, chargeTotalMinor } from './lesson-charge-plan';

const percent = (basisPoints: number) => ({ kind: 'percentage' as const, basisPoints });
const fixed = (minorUnits: number) => ({ kind: 'fixed' as const, minorUnits });

describe('calculateLessonDiscounts (TASK-027, REQ-014)', () => {
  it('works each rule out on the undiscounted price and rounds half up', () => {
    expect(
      calculateLessonDiscounts(4999, [
        { settingId: 'org', scope: 'organization', value: percent(1000) },
        { settingId: 'fam', scope: 'family', value: fixed(250) },
      ]),
    ).toEqual({
      discountMinor: 750,
      discounts: [
        { settingId: 'org', scope: 'organization', discountMinor: 500 },
        { settingId: 'fam', scope: 'family', discountMinor: 250 },
      ],
    });
  });

  it('limits automatic offers to the margin, so an offer never makes a loss (ADR-026)', () => {
    // A $15 lesson with $8.75 margin: a $1 family discount comes first, then an
    // 80% welcome saving ($12) gets only the $7.75 of margin left.
    expect(
      calculateLessonDiscounts(
        1500,
        [
          { settingId: 'fam', scope: 'family', value: fixed(100) },
          { settingId: 'welcome', scope: 'offer', value: percent(8000) },
        ],
        875,
      ),
    ).toEqual({
      discountMinor: 875,
      discounts: [
        { settingId: 'fam', scope: 'family', discountMinor: 100 },
        { settingId: 'welcome', scope: 'offer', discountMinor: 775 },
      ],
    });
    // A hand-set discount (a scholarship) may still go past the margin, and
    // then leaves no room for an offer.
    expect(
      calculateLessonDiscounts(
        1500,
        [
          { settingId: 'scholarship', scope: 'classroom', value: fixed(1000) },
          { settingId: 'welcome', scope: 'offer', value: percent(1000) },
        ],
        875,
      ),
    ).toEqual({
      discountMinor: 1000,
      discounts: [{ settingId: 'scholarship', scope: 'classroom', discountMinor: 1000 }],
    });
    // A family price below the tutor's pay (no margin) gets no offer.
    expect(
      calculateLessonDiscounts(
        1500,
        [{ settingId: 'welcome', scope: 'offer', value: percent(1000) }],
        -200,
      ),
    ).toEqual({ discountMinor: 0, discounts: [] });
  });

  it('caps the total at the price so the family price is never negative', () => {
    expect(
      calculateLessonDiscounts(1000, [
        { settingId: 'a', scope: 'classroom', value: percent(8000) },
        { settingId: 'b', scope: 'family', value: fixed(900) },
      ]).discountMinor,
    ).toBe(1000);
  });
});

describe('calculateLineTax (TASK-027, REQ-017)', () => {
  it('adds exclusive tax on top, rounding half up per line', () => {
    expect(calculateLineTax(4505, { basisPoints: 1000, inclusive: false })).toEqual({
      netMinor: 4505,
      taxMinor: 451,
      totalMinor: 4956,
    });
  });

  it('takes inclusive tax out of the price', () => {
    expect(calculateLineTax(5500, { basisPoints: 1000, inclusive: true })).toEqual({
      netMinor: 5000,
      taxMinor: 500,
      totalMinor: 5500,
    });
  });

  it('leaves the amount alone with no tax', () => {
    expect(calculateLineTax(5500, null)).toEqual({
      netMinor: 5500,
      taxMinor: 0,
      totalMinor: 5500,
    });
  });
});

const curriculum = {
  subjectRates: [{ id: 'rate', effectiveFrom: '2026-12-01', value: 4000 }],
  tutorRates: [],
  classroomRates: [],
  organizationMargins: [
    { id: 'margin', effectiveFrom: '2026-12-01', value: fixed(1000) },
  ],
  subjectMargins: [],
  classroomMargins: [],
};
const quote = (lessonDate: string, extra: Partial<typeof curriculum> & object = {}) =>
  buildEffectiveLessonQuote({
    lessonDate,
    quotedAt: new Date('2026-12-05T00:00:00Z'),
    baseMinutes: 60,
    lessonMinutes: 60,
    curriculum: { ...curriculum, ...extra },
  })!;

describe('discounts and tax through the one price resolver (TEST-019, TEST-021)', () => {
  const sibling: DiscountSetting[] = [
    {
      id: 'sibling',
      scope: 'family',
      scopeId: 'family-a',
      label: 'Sibling discount',
      effectiveFrom: '2027-01-01',
      value: percent(1000),
    },
    {
      id: 'sibling-ended',
      scope: 'family',
      scopeId: 'family-a',
      effectiveFrom: '2027-03-01',
      value: percent(0),
    },
  ];

  it('applies a sibling discount only from its effective date until it ends', () => {
    expect(quote('2026-12-31', { discounts: sibling } as object).snapshot).toMatchObject({
      discountMinor: 0,
      familySubtotalMinor: 5000,
    });
    expect(quote('2027-01-01', { discounts: sibling } as object).snapshot).toMatchObject({
      tutorPayMinor: 4000,
      marginMinor: 1000,
      discountMinor: 500,
      familySubtotalMinor: 4500,
    });
    expect(quote('2027-03-01', { discounts: sibling } as object).snapshot).toMatchObject({
      discountMinor: 0,
      familySubtotalMinor: 5000,
    });
  });

  it('never reduces tutor pay, even when the discount is larger than the margin', () => {
    const big: DiscountSetting[] = [
      {
        id: 'scholarship',
        scope: 'classroom',
        scopeId: 'class-a',
        effectiveFrom: '2026-12-01',
        value: fixed(2500),
      },
    ];
    expect(quote('2026-12-12', { discounts: big } as object).snapshot).toMatchObject({
      tutorPayMinor: 4000,
      marginMinor: 1000,
      discountMinor: 2500,
      familySubtotalMinor: 2500,
    });
  });

  it('limits an automatic offer in a quote to the lesson margin (ADR-026)', () => {
    const snapshot = buildEffectiveLessonQuote({
      lessonDate: '2026-12-12',
      quotedAt: new Date('2026-12-05T00:00:00Z'),
      baseMinutes: 60,
      lessonMinutes: 60,
      curriculum,
      offerRules: [{ settingId: 'welcome', scope: 'offer', value: percent(5000) }],
    })!.snapshot;
    // Half of $50 would be $25, but the margin is $10.
    expect(snapshot).toMatchObject({
      tutorPayMinor: 4000,
      marginMinor: 1000,
      discountMinor: 1000,
      familySubtotalMinor: 4000,
    });
  });

  it('keeps the quote version unchanged when no discount or tax applies', () => {
    expect(quote('2026-12-12', { discounts: [], taxRates: [] } as object).version).toBe(
      quote('2026-12-12').version,
    );
  });

  it('adds tax after discounts, and treats a zero rate as no tax', () => {
    const taxRates = [
      {
        id: 'gst',
        effectiveFrom: '2026-12-01',
        value: { basisPoints: 1000, inclusive: false, label: 'GST' },
      },
      {
        id: 'no-tax',
        effectiveFrom: '2027-02-01',
        value: { basisPoints: 0, inclusive: false, label: 'GST' },
      },
    ];
    const taxed = quote('2027-01-05', {
      discounts: sibling,
      taxRates,
    } as object).snapshot;
    expect(taxed).toMatchObject({
      familySubtotalMinor: 4500,
      taxMinor: 450,
      familyTotalMinor: 4950,
      taxLabel: 'GST',
    });
    expect(familyPayableMinor(taxed)).toBe(4950);
    const untaxed = quote('2027-02-01', {
      discounts: sibling,
      taxRates,
    } as object).snapshot;
    expect(untaxed.taxMinor).toBeUndefined();
    expect(familyPayableMinor(untaxed)).toBe(4500);
  });

  it('re-applies current discounts and tax to a booking quote, keeping its introductory offer', () => {
    const booked = { ...quote('2027-01-05').snapshot };
    const offer = retaxSnapshot({
      ...booked,
      discountMinor: 3000,
      familySubtotalMinor: 2000,
    });
    const current = quote('2027-01-05', {
      discounts: sibling,
      taxRates: [
        {
          id: 'vat',
          effectiveFrom: '2026-12-01',
          value: { basisPoints: 2000, inclusive: true, label: 'VAT' },
        },
      ],
    } as object).snapshot;
    expect(withCurrentAdjustments(booked, {})).toBe(booked);
    expect(withCurrentAdjustments(offer, current)).toMatchObject({
      discountMinor: 3500,
      familySubtotalMinor: 1500,
      taxMinor: 250,
      familyTotalMinor: 1500,
      tutorPayMinor: 4000,
    });
  });

  it('records tax on the lesson charge and asks credit for the total', () => {
    const snapshot = quote('2027-01-05', {
      taxRates: [
        {
          id: 'gst',
          effectiveFrom: '2026-12-01',
          value: { basisPoints: 1000, inclusive: false, label: 'GST' },
        },
      ],
    } as object).snapshot;
    const full = priceLessonCharge(snapshot, 60);
    expect(full).toEqual({
      familyPriceMinor: 5000,
      tutorPayMinor: 4000,
      marginMinor: 1000,
      discountMinor: 0,
      taxMinor: 500,
    });
    expect(chargeTotalMinor(full)).toBe(familyPayableMinor(snapshot));
    const short = priceLessonCharge(snapshot, 30);
    // Half the tutor pay plus the fixed margin, taxed on that amount.
    expect(short).toMatchObject({ familyPriceMinor: 3000, taxMinor: 300 });
  });

  it('keeps an untaxed charge without a tax field, so its fingerprint is unchanged', () => {
    expect(priceLessonCharge(quote('2027-01-05').snapshot, 60)).not.toHaveProperty(
      'taxMinor',
    );
  });
});
