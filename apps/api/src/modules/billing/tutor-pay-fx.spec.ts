import { calculateLessonPrice } from './lesson-price';
import {
  priceLessonCharge,
  rebaseTutorPay,
  type LessonPriceSnapshot,
} from './lesson-charge-plan';
import {
  billingToPayMinor,
  payToBillingMinor,
  rateString,
  readTutorPay,
} from './tutor-pay-fx';

describe('payToBillingMinor (ADR-026 step 2)', () => {
  it('turns LKR pay into USD exactly at the month rate, rounding half up', () => {
    // LKR 2,000.00 at 300 LKR per USD is USD 6.666…, so 6.67.
    expect(payToBillingMinor(200_000, 'LKR', 'USD', '300')).toBe(667);
    expect(payToBillingMinor(200_000, 'LKR', 'USD', '299.5')).toBe(668);
    expect(payToBillingMinor(0, 'LKR', 'USD', '300')).toBe(0);
  });

  it('respects currencies without two decimals', () => {
    // JPY has no minor unit; KWD has three.
    expect(payToBillingMinor(3000, 'JPY', 'USD', '150')).toBe(2000);
    expect(payToBillingMinor(1500, 'KWD', 'USD', '0.3')).toBe(500);
    expect(payToBillingMinor(1000, 'USD', 'JPY', '0.0064')).toBe(1563);
  });

  it('refuses a rate that is not a positive decimal', () => {
    expect(() => payToBillingMinor(100, 'LKR', 'USD', '0')).toThrow(RangeError);
    expect(() => payToBillingMinor(100, 'LKR', 'USD', '-3')).toThrow(RangeError);
    expect(() => payToBillingMinor(100, 'LKR', 'USD', '1e3')).toThrow(RangeError);
  });

  it('stores rates as plain decimals with at most ten places', () => {
    expect(rateString(332.857239)).toBe('332.857239');
    expect(rateString('300.0000')).toBe('300');
    expect(() => rateString('300.12345678901')).toThrow(RangeError);
  });
});

describe('pricing a lesson for a tutor paid in another currency', () => {
  const payFx = { payCurrency: 'LKR', billingCurrency: 'USD', rate: '300' };

  it('pays the tutor in LKR and leaves the academy what is left of the family price', () => {
    // LKR 2,000 an hour, $15 an hour to families.
    expect(
      calculateLessonPrice({
        tutorRateMinor: 200_000,
        baseMinutes: 60,
        lessonMinutes: 60,
        margin: { kind: 'family_price', hourlyMinor: 1500 },
        discountMinor: 0,
        payFx,
      }),
    ).toEqual({
      tutorPayLocalMinor: 200_000,
      tutorPayMinor: 667,
      marginMinor: 833,
      discountMinor: 0,
      familySubtotalMinor: 1500,
    });
  });

  const snapshot: LessonPriceSnapshot = {
    baseMinutes: 60,
    lessonMinutes: 60,
    tutorRateMinor: 200_000,
    margin: { kind: 'family_price', hourlyMinor: 1500 },
    tutorPayMinor: 667,
    marginMinor: 833,
    discountMinor: 0,
    familySubtotalMinor: 1500,
    payFx,
    tutorPayLocalMinor: 200_000,
  };

  it('moves a booking estimate to the month rate: the family price and LKR pay stay put', () => {
    const rebased = rebaseTutorPay(snapshot, {
      ...payFx,
      rate: '320',
      rateId: 'dec-rate',
    });
    expect(rebased).toMatchObject({
      familySubtotalMinor: 1500,
      tutorPayLocalMinor: 200_000,
      tutorPayMinor: 625,
      marginMinor: 875,
      payFx: { rate: '320', rateId: 'dec-rate' },
    });
    // Already at that rate: unchanged.
    expect(rebaseTutorPay(rebased, { ...payFx, rate: '320', rateId: 'dec-rate' })).toBe(
      rebased,
    );
    expect(() => rebaseTutorPay(snapshot, { ...payFx, rate: null })).toThrow(RangeError);
  });

  it('keeps the LKR pay, rate and month rate on the charge, prorated too', () => {
    const locked = { ...snapshot, payFx: { ...payFx, rateId: 'dec-rate' } };
    expect(priceLessonCharge(locked, 60)).toMatchObject({
      tutorPayMinor: 667,
      tutorPayLocalMinor: 200_000,
      payCurrency: 'LKR',
      payFxRateId: 'dec-rate',
    });
    expect(priceLessonCharge(locked, 30)).toMatchObject({
      familyPriceMinor: 750,
      tutorPayLocalMinor: 100_000,
      tutorPayMinor: 333,
      marginMinor: 417,
      payFxRateId: 'dec-rate',
    });
  });
});

describe('readTutorPay', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  function db(options: {
    currency?: string | null;
    inForce?: { id: string; rate: string } | null;
    earlier?: { rate: string } | null;
  }) {
    const create = jest.fn(async ({ data }: { data: { rate: string } }) => ({
      id: 'locked',
      rate: data.rate,
    }));
    const findFirst = jest
      .fn()
      .mockImplementation(async (args: { where: { periodMonth?: unknown } }) => {
        const where = args.where.periodMonth as { lt?: Date } | Date;
        if (where && typeof where === 'object' && 'lt' in where)
          return options.earlier ?? null;
        return create.mock.calls.length
          ? { id: 'locked', rate: create.mock.calls[0]![0].data.rate }
          : (options.inForce ?? null);
      });
    return {
      create,
      client: {
        tutorPayCurrency: {
          findFirst: jest
            .fn()
            .mockResolvedValue(options.currency ? { currency: options.currency } : null),
        },
        tutorPayFxRate: { findFirst, create },
        fxRate: {
          findUnique: jest.fn().mockResolvedValue({
            rates: { LKR: 301.5 },
            ratesAsOf: now,
          }),
        },
        orgFxRate: { findUnique: jest.fn().mockResolvedValue(null) },
      } as never,
    };
  }
  const input = {
    orgId: 'org',
    tutorProfileId: 'tutor',
    billingCurrency: 'USD',
    now,
  };

  it('is null for a tutor paid in the billing currency', async () => {
    const { client } = db({ currency: null });
    const pay = await readTutorPay(client, { ...input, lessonDates: ['2026-12-20'] });
    expect(pay.get('2026-12-20')).toBeNull();
  });

  it('pays a tutor with no pay currency in the academy currency for a family billed in another (ADR-035)', async () => {
    const { client } = db({ currency: null, inForce: { id: 'dec', rate: '0.0031' } });
    const pay = await readTutorPay(client, {
      ...input,
      billingCurrency: 'LKR',
      academyCurrency: 'USD',
      lessonDates: ['2026-12-20'],
    });
    expect(pay.get('2026-12-20')).toEqual({
      payCurrency: 'USD',
      billingCurrency: 'LKR',
      rate: '0.0031',
      rateId: 'dec',
    });
    // A tutor with their own pay currency keeps it.
    const own = db({ currency: 'LKR' });
    await expect(
      readTutorPay(own.client, {
        ...input,
        billingCurrency: 'LKR',
        academyCurrency: 'USD',
        lessonDates: ['2026-12-20'],
      }),
    ).resolves.toEqual(new Map([['2026-12-20', null]]));
  });

  it('uses the month rate in force', async () => {
    const { client } = db({ currency: 'LKR', inForce: { id: 'dec', rate: '300' } });
    const pay = await readTutorPay(client, { ...input, lessonDates: ['2026-12-20'] });
    expect(pay.get('2026-12-20')).toEqual({
      payCurrency: 'LKR',
      billingCurrency: 'USD',
      rate: '300',
      rateId: 'dec',
    });
  });

  it('locks today’s rate for a month that has started, only when charging', async () => {
    const quoting = db({ currency: 'LKR' });
    const quoted = await readTutorPay(quoting.client, {
      ...input,
      lessonDates: ['2026-12-20'],
    });
    expect(quoted.get('2026-12-20')).toEqual({
      payCurrency: 'LKR',
      billingCurrency: 'USD',
      rate: '301.5',
    });
    expect(quoting.create).not.toHaveBeenCalled();

    const charging = db({ currency: 'LKR' });
    const charged = await readTutorPay(charging.client, {
      ...input,
      lessonDates: ['2026-12-20'],
      lock: true,
    });
    expect(charging.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        rate: '301.5',
        source: 'feed',
        payCurrency: 'LKR',
      }),
    });
    expect(charged.get('2026-12-20')).toMatchObject({ rate: '301.5', rateId: 'locked' });
  });

  it('estimates a future month from the latest locked rate, and never locks it', async () => {
    const { client, create } = db({ currency: 'LKR', earlier: { rate: '298' } });
    const pay = await readTutorPay(client, {
      ...input,
      lessonDates: ['2027-01-15'],
      lock: true,
    });
    expect(pay.get('2027-01-15')).toEqual({
      payCurrency: 'LKR',
      billingCurrency: 'USD',
      rate: '298',
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('billingToPayMinor (ADR-035 phase 3)', () => {
  it('turns a family-currency margin back into the academy currency, signed', () => {
    // A$7.73 at 0.65 USD per AUD is US$5.02; a loss stays a loss.
    expect(billingToPayMinor(773, 'AUD', 'USD', '0.65')).toBe(502);
    expect(billingToPayMinor(-100, 'AUD', 'USD', '0.65')).toBe(-65);
    expect(billingToPayMinor(0, 'AUD', 'USD', '0.65')).toBe(0);
  });
});
