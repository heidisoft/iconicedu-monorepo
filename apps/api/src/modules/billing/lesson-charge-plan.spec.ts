import {
  chargeFingerprint,
  chargeTargetOf,
  lessonChargeKey,
  planCreditSettlement,
  priceLessonCharge,
  type LessonPriceSnapshot,
} from './lesson-charge-plan';

const snapshot: LessonPriceSnapshot = {
  baseMinutes: 60,
  lessonMinutes: 60,
  tutorRateMinor: 4000,
  margin: { kind: 'fixed', minorUnits: 500 },
  tutorPayMinor: 4000,
  marginMinor: 500,
  discountMinor: 0,
  familySubtotalMinor: 4500,
};

describe('priceLessonCharge', () => {
  it('keeps the quoted amounts for a full lesson', () => {
    expect(priceLessonCharge(snapshot, 60)).toEqual({
      familyPriceMinor: 4500,
      tutorPayMinor: 4000,
      marginMinor: 500,
      discountMinor: 0,
    });
  });

  it('reprices a prorated lesson from the same rate and margin', () => {
    expect(priceLessonCharge(snapshot, 45)).toEqual({
      familyPriceMinor: 3500,
      tutorPayMinor: 3000,
      marginMinor: 500,
      discountMinor: 0,
    });
    expect(
      priceLessonCharge(
        { ...snapshot, margin: { kind: 'percentage', basisPoints: 1500 } },
        45,
      ),
    ).toMatchObject({ tutorPayMinor: 3000, marginMinor: 450, familyPriceMinor: 3450 });
  });

  it('reprices a shortened lesson from its family price per hour (ADR-026)', () => {
    const familyPriced = {
      ...snapshot,
      margin: { kind: 'family_price' as const, hourlyMinor: 3600 },
      marginMinor: -400,
      familySubtotalMinor: 3600,
    };
    // 45 minutes of 36.00 an hour is 27.00; the tutor is still paid 30.00.
    expect(priceLessonCharge(familyPriced, 45)).toEqual({
      familyPriceMinor: 2700,
      tutorPayMinor: 3000,
      marginMinor: -300,
      discountMinor: 0,
    });
  });

  it('rounds a shortened lesson up to the step its quote was rounded to (ADR-035)', () => {
    const rounded = {
      ...snapshot,
      margin: { kind: 'family_price' as const, hourlyMinor: 5000 },
      marginMinor: 1000,
      familySubtotalMinor: 5000,
      roundingStepMinor: 100,
    };
    // 50 minutes of 50.00 an hour is 41.67, so 42.00; the tutor is paid 33.33.
    expect(priceLessonCharge(rounded, 50)).toEqual({
      familyPriceMinor: 4200,
      tutorPayMinor: 3333,
      marginMinor: 867,
      discountMinor: 0,
    });
    // A quote from before the step was kept is repriced exactly, as it was booked.
    const older = { ...rounded, roundingStepMinor: undefined };
    expect(priceLessonCharge(older, 50)).toMatchObject({ familyPriceMinor: 4167 });
  });

  it('rounds a shortened lesson for a tutor paid in another currency up to the default step (ADR-027)', () => {
    const payFx = {
      payCurrency: 'LKR',
      billingCurrency: 'USD',
      rate: '320',
      rateId: 'jan',
    };
    const lkr = {
      ...snapshot,
      tutorRateMinor: 200_000,
      payFx,
      tutorPayLocalMinor: 200_000,
      tutorPayMinor: 625,
      marginMinor: 525,
      familySubtotalMinor: 1150,
    };
    expect(priceLessonCharge(lkr, 60)).toMatchObject({ familyPriceMinor: 1150 });
    // 45 minutes is LKR 1,500, or $4.69 at 320; with the $5 margin $9.69, so $10.00.
    expect(priceLessonCharge(lkr, 45)).toEqual({
      familyPriceMinor: 1000,
      tutorPayMinor: 469,
      marginMinor: 531,
      discountMinor: 0,
      tutorPayLocalMinor: 150_000,
      payCurrency: 'LKR',
      payFxRateId: 'jan',
    });
  });

  it('scales a booked discount, such as a free first lesson, with the minutes charged', () => {
    const freeLesson = { ...snapshot, discountMinor: 4500, familySubtotalMinor: 0 };
    expect(priceLessonCharge(freeLesson, 60)).toMatchObject({ familyPriceMinor: 0 });
    expect(priceLessonCharge(freeLesson, 45)).toEqual({
      familyPriceMinor: 0,
      tutorPayMinor: 3000,
      marginMinor: 500,
      discountMinor: 3500,
    });
    const halfPrice = { ...snapshot, discountMinor: 2250, familySubtotalMinor: 2250 };
    expect(priceLessonCharge(halfPrice, 30)).toEqual({
      familyPriceMinor: 1250,
      tutorPayMinor: 2000,
      marginMinor: 500,
      discountMinor: 1250,
    });
  });
});

describe('chargeTargetOf', () => {
  const price = priceLessonCharge(snapshot, 60);
  it('stands for nothing while a lesson is waiting or on hold', () => {
    expect(chargeTargetOf({ status: 'waiting' }, null)).toBeNull();
    expect(chargeTargetOf({ status: 'on_hold' }, null)).toBeNull();
    expect(chargeTargetOf({ status: 'outside_billing' }, null)).toBeNull();
  });
  it('charges a billable lesson and records a not-billable one', () => {
    expect(
      chargeTargetOf(
        { status: 'billable', chargeMinutes: 60, coverUpMinutes: 15 },
        price,
      ),
    ).toEqual({ outcome: 'billable', chargeMinutes: 60, coverUpMinutes: 15, price });
    expect(chargeTargetOf({ status: 'not_billable' }, null)).toEqual({
      outcome: 'not_billable',
    });
  });
  it('refuses to charge without a price', () => {
    expect(() =>
      chargeTargetOf({ status: 'billable', chargeMinutes: 60, coverUpMinutes: 0 }, null),
    ).toThrow(RangeError);
  });
  it('fingerprints what the charge stands for', () => {
    const target = chargeTargetOf(
      { status: 'billable', chargeMinutes: 60, coverUpMinutes: 0 },
      price,
    )!;
    expect(chargeFingerprint(target, 'lesson_credit')).toBe(
      chargeFingerprint({ ...target }, 'lesson_credit'),
    );
    expect(chargeFingerprint(target, 'lesson_credit')).not.toBe(
      chargeFingerprint(target, 'pay_after'),
    );
  });
});

describe('planCreditSettlement', () => {
  it('uses a reservation that matches the price', () => {
    expect(
      planCreditSettlement({ priceMinor: 4500, reservedMinor: 4500, availableMinor: 0 }),
    ).toEqual({
      release: false,
      reserveMinor: 0,
      use: true,
      creditUsedMinor: 4500,
      owedMinor: 0,
    });
  });

  it('reserves from available credit when nothing was reserved', () => {
    expect(
      planCreditSettlement({ priceMinor: 4500, reservedMinor: 0, availableMinor: 10000 }),
    ).toEqual({
      release: false,
      reserveMinor: 4500,
      use: true,
      creditUsedMinor: 4500,
      owedMinor: 0,
    });
  });

  it('records what credit cannot cover as owed, never negative credit', () => {
    expect(
      planCreditSettlement({ priceMinor: 4500, reservedMinor: 0, availableMinor: 1000 }),
    ).toEqual({
      release: false,
      reserveMinor: 1000,
      use: true,
      creditUsedMinor: 1000,
      owedMinor: 3500,
    });
    expect(
      planCreditSettlement({ priceMinor: 4500, reservedMinor: 0, availableMinor: 0 }),
    ).toMatchObject({ use: false, owedMinor: 4500 });
  });

  it('releases a reservation that no longer matches and reserves the new price', () => {
    expect(
      planCreditSettlement({ priceMinor: 3500, reservedMinor: 4500, availableMinor: 0 }),
    ).toEqual({
      release: true,
      reserveMinor: 3500,
      use: true,
      creditUsedMinor: 3500,
      owedMinor: 0,
    });
    expect(
      planCreditSettlement({
        priceMinor: 5000,
        reservedMinor: 4500,
        availableMinor: 200,
      }),
    ).toMatchObject({ release: true, reserveMinor: 4700, owedMinor: 300 });
  });

  it('charges nothing for a free lesson and frees its reservation', () => {
    expect(
      planCreditSettlement({ priceMinor: 0, reservedMinor: 4500, availableMinor: 0 }),
    ).toEqual({
      release: true,
      reserveMinor: 0,
      use: false,
      creditUsedMinor: 0,
      owedMinor: 0,
    });
  });

  it('keys each step by version', () => {
    expect(lessonChargeKey('e', new Date('2027-01-05T17:00:00Z'), 2, 'use')).toBe(
      'lesson-charge:e:2027-01-05T17:00:00.000Z:v2:use',
    );
  });
});
