import type { PrismaClient } from '@prisma/client';
import { currencyMinorDigits } from '@iconicedu/utils';

/**
 * ADR-026 step 2: a tutor paid in another currency (LKR) while families are
 * billed in the organization's currency (USD). Tutor rates are stored in the pay
 * currency; each pay month has one rate that turns the tutor's pay into the
 * billing currency, so the lesson's margin is the family price less that.
 */
export interface PayFx {
  payCurrency: string;
  billingCurrency: string;
  /** Units of the pay currency per one unit of the billing currency, as a decimal string. Null when no rate is known. */
  rate: string | null;
  /** The locked month rate. Absent for an estimate (a month that hasn't started). */
  rateId?: string;
}

/** A rate from the daily feed or the organization's manual rates. */
export interface QuotedFxRate {
  rate: number;
  asOf: Date;
  source: 'feed' | 'manual';
}

/** Looks up today's rate: units of `payCurrency` per one `billingCurrency`. */
export type FxLookup = (
  orgId: string,
  billingCurrency: string,
  payCurrency: string,
) => Promise<QuotedFxRate | null>;

const RATE_SCALE = 10n ** 10n;

/** A positive decimal string with at most 10 places as an integer scaled by 10^10. */
function scaledRate(rate: string) {
  const match = /^(\d+)(?:\.(\d{1,10}))?$/.exec(rate.trim());
  if (!match) throw new RangeError('Invalid exchange rate');
  const scaled =
    BigInt(match[1]!) * RATE_SCALE + BigInt((match[2] ?? '').padEnd(10, '0'));
  if (scaled <= 0n) throw new RangeError('Invalid exchange rate');
  return scaled;
}

/** A rate as the decimal string the database stores (numeric(20, 10)). */
export function rateString(rate: number | string) {
  const value = typeof rate === 'number' ? rate.toFixed(10) : rate;
  scaledRate(value);
  if (!value.includes('.')) return value;
  let end = value.length;
  while (value[end - 1] === '0') end -= 1;
  if (value[end - 1] === '.') end -= 1;
  return value.slice(0, end);
}

/**
 * Tutor pay in the pay currency's minor units as billing-currency minor units at
 * `rate` (pay units per billing unit), rounded half up. Exact: no floating point.
 */
export function payToBillingMinor(
  payMinor: number,
  payCurrency: string,
  billingCurrency: string,
  rate: string,
) {
  if (!Number.isSafeInteger(payMinor) || payMinor < 0) {
    throw new RangeError('Invalid tutor pay');
  }
  const numerator =
    BigInt(payMinor) * 10n ** BigInt(currencyMinorDigits(billingCurrency)) * RATE_SCALE;
  const denominator = 10n ** BigInt(currencyMinorDigits(payCurrency)) * scaledRate(rate);
  return Number((numerator + denominator / 2n) / denominator);
}

/** The first of the month a YYYY-MM-DD date falls in, as a UTC date. */
export function monthOf(date: string) {
  return new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`);
}

/** The models how a tutor is paid is read from (ADR-026). */
export type PayModels = 'tutorPayCurrency' | 'tutorPayFxRate' | 'fxRate' | 'orgFxRate';
type PayDb = Pick<PrismaClient, PayModels>;

/** The currency a tutor is paid in for a month; the billing currency without a row. */
export async function payCurrencyFor(
  db: Pick<PrismaClient, 'tutorPayCurrency'>,
  orgId: string,
  tutorProfileId: string,
  month: Date,
  billingCurrency: string,
  /**
   * ADR-035: who has no pay currency of their own is paid in the academy
   * currency, also for a family billed in another one.
   */
  academyCurrency?: string,
) {
  const row = await db.tutorPayCurrency.findFirst({
    where: { orgId, tutorProfileId, effectiveMonth: { lte: month } },
    orderBy: { effectiveMonth: 'desc' },
    select: { currency: true },
  });
  return row?.currency ?? academyCurrency ?? billingCurrency;
}

/** The rate in force for a pay month: the newest row for it. */
export function monthRateInForce(
  db: Pick<PrismaClient, 'tutorPayFxRate'>,
  key: { orgId: string; month: Date; billingCurrency: string; payCurrency: string },
) {
  return db.tutorPayFxRate.findFirst({
    where: {
      orgId: key.orgId,
      periodMonth: key.month,
      billingCurrency: key.billingCurrency,
      payCurrency: key.payCurrency,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

/**
 * Today's rate from what the API already has cached: the feed's last rates for
 * the billing currency, then the organization's manual rate. No network call.
 */
export function cachedFxLookup(db: Pick<PrismaClient, 'fxRate' | 'orgFxRate'>): FxLookup {
  return async (orgId, billingCurrency, payCurrency) => {
    const feed = await db.fxRate.findUnique({ where: { baseCurrency: billingCurrency } });
    const fromFeed = (feed?.rates as Record<string, number> | undefined)?.[payCurrency];
    if (feed && typeof fromFeed === 'number' && fromFeed > 0) {
      return { rate: fromFeed, asOf: feed.ratesAsOf, source: 'feed' };
    }
    const manual = await db.orgFxRate.findUnique({
      where: {
        orgId_baseCurrency_quoteCurrency: {
          orgId,
          baseCurrency: billingCurrency,
          quoteCurrency: payCurrency,
        },
      },
    });
    return manual
      ? { rate: Number(manual.rate), asOf: manual.updatedAt, source: 'manual' }
      : null;
  };
}

/**
 * How a tutor is paid for each lesson date: null when in the billing currency,
 * otherwise the pay currency and the rate for the lesson's month.
 *
 * - A month with a rate in force uses it (locked).
 * - With `lock`, a month that has started and has no rate locks today's rate
 *   (feed, else the manual rate), so charges always use a locked rate.
 * - Otherwise the latest locked rate of an earlier month, else today's rate, is
 *   an estimate: quotes for future months, which never reach a charge.
 */
export async function readTutorPay(
  db: PayDb,
  input: {
    orgId: string;
    tutorProfileId: string;
    billingCurrency: string;
    /** ADR-035: set when billing in a family currency; the default pay currency. */
    academyCurrency?: string;
    lessonDates: readonly string[];
    now: Date;
    lookup?: FxLookup;
    lock?: boolean;
  },
): Promise<Map<string, PayFx | null>> {
  const lookup = input.lookup ?? cachedFxLookup(db);
  const currentMonth = monthOf(input.now.toISOString().slice(0, 10));
  const byMonth = new Map<string, Promise<PayFx | null>>();
  const forMonth = (month: Date) => {
    const key = month.toISOString().slice(0, 10);
    let found = byMonth.get(key);
    if (!found) {
      found = resolveMonth(db, input, month, month <= currentMonth, lookup);
      byMonth.set(key, found);
    }
    return found;
  };
  const result = new Map<string, PayFx | null>();
  for (const date of input.lessonDates) result.set(date, await forMonth(monthOf(date)));
  return result;
}

async function resolveMonth(
  db: PayDb,
  input: Parameters<typeof readTutorPay>[1],
  month: Date,
  started: boolean,
  lookup: FxLookup,
): Promise<PayFx | null> {
  const { orgId, billingCurrency } = input;
  const payCurrency = await payCurrencyFor(
    db,
    orgId,
    input.tutorProfileId,
    month,
    billingCurrency,
    input.academyCurrency,
  );
  if (payCurrency === billingCurrency) return null;
  return resolvePairMonth(
    db,
    { orgId, month, billingCurrency, payCurrency },
    { started, lock: input.lock, lookup },
  );
}

/**
 * The rate in force for one currency pair and month: the locked row, else
 * (when `lock` and the month has started) today's rate locked now, else the
 * latest earlier month's rate or today's as an estimate.
 */
async function resolvePairMonth(
  db: Pick<PrismaClient, 'tutorPayFxRate'>,
  key: { orgId: string; month: Date; billingCurrency: string; payCurrency: string },
  options: { started: boolean; lock?: boolean; lookup: FxLookup },
): Promise<PayFx> {
  const { orgId, month, billingCurrency, payCurrency } = key;
  const { started, lookup } = options;
  const inForce = await monthRateInForce(db, key);
  if (inForce) {
    return {
      payCurrency,
      billingCurrency,
      rate: rateString(inForce.rate.toString()),
      rateId: inForce.id,
    };
  }
  if (options.lock && started) {
    const today = await lookup(orgId, billingCurrency, payCurrency);
    if (!today) return { payCurrency, billingCurrency, rate: null };
    const locked = await db.tutorPayFxRate.create({
      data: {
        orgId,
        periodMonth: month,
        billingCurrency,
        payCurrency,
        rate: rateString(today.rate),
        source: today.source,
        rateAsOf: today.asOf,
      },
    });
    // Two sweeps can lock the same month at once; the newest row is the rate.
    const winner = (await monthRateInForce(db, key)) ?? locked;
    return {
      payCurrency,
      billingCurrency,
      rate: rateString(winner.rate.toString()),
      rateId: winner.id,
    };
  }
  const earlier = await db.tutorPayFxRate.findFirst({
    where: { orgId, billingCurrency, payCurrency, periodMonth: { lt: month } },
    orderBy: [{ periodMonth: 'desc' }, { createdAt: 'desc' }],
  });
  if (earlier)
    return { payCurrency, billingCurrency, rate: rateString(earlier.rate.toString()) };
  const today = await lookup(orgId, billingCurrency, payCurrency);
  return { payCurrency, billingCurrency, rate: today ? rateString(today.rate) : null };
}

/** `readTutorPay` for one lesson date. */
export async function payOn(
  db: PayDb,
  input: Omit<Parameters<typeof readTutorPay>[1], 'lessonDates'> & { lessonDate: string },
) {
  const { lessonDate, ...rest } = input;
  const pay = await readTutorPay(db, { ...rest, lessonDates: [lessonDate] });
  return pay.get(lessonDate) ?? null;
}

/** Rates as the FX service returns them (`FxRatesService.ratesFor`). */
interface ServiceRates {
  rates: Record<string, number>;
  ratesAsOf: string;
  /** Currencies that came from the organization's manual rates, with when they were set. */
  manual?: Record<string, string>;
}

/** Today's rate from the FX service: the live feed, refreshed when stale, then manual rates. */
export function serviceFxLookup(
  ratesFor: (base: string, now: Date, orgId: string) => Promise<ServiceRates | null>,
): FxLookup {
  return async (orgId, billingCurrency, payCurrency) => {
    const rates = await ratesFor(billingCurrency, new Date(), orgId);
    const rate = rates?.rates[payCurrency];
    if (!rates || typeof rate !== 'number' || rate <= 0) return null;
    const manualAt = rates.manual?.[payCurrency];
    return manualAt
      ? { rate, asOf: new Date(manualAt), source: 'manual' }
      : { rate, asOf: new Date(rates.ratesAsOf), source: 'feed' };
  };
}

/**
 * ADR-035 phase 3: the month rates that turn academy-currency amounts into a
 * family's currency, from the same locked table as tutor pay (the family
 * currency is the billing side, the academy currency the pay side). Null for
 * every date when the family pays in the academy currency.
 */
export async function readAcademyFx(
  db: Pick<PrismaClient, 'tutorPayFxRate' | 'fxRate' | 'orgFxRate'>,
  input: {
    orgId: string;
    familyCurrency: string;
    academyCurrency: string;
    lessonDates: readonly string[];
    now: Date;
    lookup?: FxLookup;
    lock?: boolean;
  },
): Promise<Map<string, PayFx | null>> {
  const result = new Map<string, PayFx | null>();
  if (input.familyCurrency === input.academyCurrency) {
    for (const date of input.lessonDates) result.set(date, null);
    return result;
  }
  const lookup = input.lookup ?? cachedFxLookup(db);
  const currentMonth = monthOf(input.now.toISOString().slice(0, 10));
  const byMonth = new Map<string, Promise<PayFx>>();
  for (const date of input.lessonDates) {
    const month = monthOf(date);
    const key = month.toISOString().slice(0, 10);
    let found = byMonth.get(key);
    if (!found) {
      found = resolvePairMonth(
        db,
        {
          orgId: input.orgId,
          month,
          billingCurrency: input.familyCurrency,
          payCurrency: input.academyCurrency,
        },
        { started: month <= currentMonth, lock: input.lock, lookup },
      );
      byMonth.set(key, found);
    }
    result.set(date, await found);
  }
  return result;
}

/**
 * A billing-currency amount in the pay currency's minor units at `rate` (pay
 * units per billing unit), rounded half up: the reverse of `payToBillingMinor`.
 * Signed, since a margin can be negative.
 */
export function billingToPayMinor(
  billingMinor: number,
  billingCurrency: string,
  payCurrency: string,
  rate: string,
) {
  if (!Number.isSafeInteger(billingMinor)) throw new RangeError('Invalid amount');
  const negative = billingMinor < 0;
  const numerator =
    BigInt(Math.abs(billingMinor)) *
    10n ** BigInt(currencyMinorDigits(payCurrency)) *
    scaledRate(rate);
  const denominator = 10n ** BigInt(currencyMinorDigits(billingCurrency)) * RATE_SCALE;
  const value = Number((numerator + denominator / 2n) / denominator);
  return negative ? -value : value;
}
