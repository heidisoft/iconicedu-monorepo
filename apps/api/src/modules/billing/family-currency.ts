import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { currencyMinorDigits } from '@iconicedu/utils';
import {
  defaultFamilyRoundingStepMinor,
  platformFeatureFlagKeys,
} from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';
import { readAcademyFx, type FxLookup, type PayFx } from './tutor-pay-fx';

/**
 * ADR-035 phase 3: families billed in their own currency.
 *
 * Staff enable the currencies families may pay in; the academy currency is
 * always enabled. A family's billing currency is its newest
 * `family_billing_currencies` row, or the academy currency without one. While
 * `enable-family-currencies` is off every family is billed in the academy
 * currency, whatever is stored.
 */

type Db = Pick<
  Prisma.TransactionClient,
  'familyCurrencySetting' | 'familyBillingCurrency'
>;

/** Whether `enable-family-currencies` is on for an organization (default off). */
export function familyCurrenciesFlagOn(orgId: string) {
  return evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableFamilyCurrencies,
    distinctId: `org:${orgId}`,
    personProperties: { org_id: orgId },
  });
}

export interface FamilyCurrencySettingState {
  currency: string;
  enabled: boolean;
  roundingStepMinor: number;
  roundingStepIsDefault: boolean;
}

/** The built-in rounding step for a currency, in its minor units. */
export function defaultRoundingStepMinor(currency: string) {
  return defaultFamilyRoundingStepMinor(currency, currencyMinorDigits(currency));
}

/** The newest setting for each currency staff have touched, plus the academy currency. */
export async function readFamilyCurrencySettings(
  db: Pick<Db, 'familyCurrencySetting'>,
  orgId: string,
  academyCurrency: string,
): Promise<Map<string, FamilyCurrencySettingState>> {
  const rows = await db.familyCurrencySetting.findMany({
    where: { orgId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { currency: true, enabled: true, roundingStepMinor: true },
  });
  const states = new Map<string, FamilyCurrencySettingState>();
  for (const row of rows) {
    if (states.has(row.currency) || row.currency === academyCurrency) continue;
    const step = row.roundingStepMinor === null ? null : Number(row.roundingStepMinor);
    states.set(row.currency, {
      currency: row.currency,
      enabled: row.enabled,
      roundingStepMinor: step ?? defaultRoundingStepMinor(row.currency),
      roundingStepIsDefault: step === null,
    });
  }
  return new Map([
    [
      academyCurrency,
      {
        currency: academyCurrency,
        enabled: true,
        roundingStepMinor: defaultRoundingStepMinor(academyCurrency),
        roundingStepIsDefault: true,
      },
    ],
    ...[...states.entries()].sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

/** The currency stored for a family, ignoring the flag: null without a row. */
export async function storedFamilyCurrency(
  db: Pick<Db, 'familyBillingCurrency'>,
  orgId: string,
  familyId: string,
) {
  const row = await db.familyBillingCurrency.findFirst({
    where: { orgId, familyId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { currency: true },
  });
  return row?.currency ?? null;
}

/**
 * The currency a family is quoted and billed in. `flagOn` comes from
 * `familyCurrenciesFlagOn`, asked before any transaction (it may ask PostHog).
 */
export async function familyBillingCurrency(
  db: Pick<Db, 'familyBillingCurrency'>,
  input: {
    orgId: string;
    familyId: string | null;
    academyCurrency: string;
    flagOn: boolean;
  },
) {
  if (!input.flagOn || !input.familyId) return input.academyCurrency;
  return (
    (await storedFamilyCurrency(db, input.orgId, input.familyId)) ?? input.academyCurrency
  );
}

/** What `readEffectiveLessonQuotes` needs to price lessons in a family currency. */
export interface FamilyPricing {
  currency: string;
  academy?: { currency: string; fx: ReadonlyMap<string, PayFx | null> };
  roundingStepMinor?: number;
}

/**
 * The pricing context for lessons a family pays for in `currency`: nothing
 * extra in the academy currency; otherwise the month rates from the academy
 * currency and the currency's rounding step. `lock` locks a started month's
 * rate, as charges do.
 */
export async function familyPricingFor(
  db: Pick<
    Prisma.TransactionClient,
    'familyCurrencySetting' | 'tutorPayFxRate' | 'fxRate' | 'orgFxRate'
  >,
  input: {
    orgId: string;
    currency: string;
    academyCurrency: string;
    lessonDates: readonly string[];
    now: Date;
    lock?: boolean;
    lookup?: FxLookup;
  },
): Promise<FamilyPricing> {
  if (input.currency === input.academyCurrency) return { currency: input.currency };
  const [settings, fx] = await Promise.all([
    readFamilyCurrencySettings(db, input.orgId, input.academyCurrency),
    readAcademyFx(db, {
      orgId: input.orgId,
      familyCurrency: input.currency,
      academyCurrency: input.academyCurrency,
      lessonDates: input.lessonDates,
      now: input.now,
      lock: input.lock,
      lookup: input.lookup,
    }),
  ]);
  return {
    currency: input.currency,
    academy: { currency: input.academyCurrency, fx },
    roundingStepMinor:
      settings.get(input.currency)?.roundingStepMinor ??
      defaultRoundingStepMinor(input.currency),
  };
}

/** The academy currency: the organization's billing currency in force on `at`. */
export async function academyCurrencyOf(
  db: Pick<Prisma.TransactionClient, 'orgBillingSetting'>,
  orgId: string,
  at: Date,
) {
  const setting = await db.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: at } },
    orderBy: { effectiveFrom: 'desc' },
    select: { currency: true },
  });
  return setting?.currency ?? null;
}

/**
 * `familyPricingFor` for lessons already booked in `currency` (the hold's):
 * reads the academy currency itself. Nothing extra when it is the academy's.
 */
export async function familyPricingForBooked(
  db: Pick<
    Prisma.TransactionClient,
    | 'orgBillingSetting'
    | 'familyCurrencySetting'
    | 'tutorPayFxRate'
    | 'fxRate'
    | 'orgFxRate'
  >,
  input: Omit<Parameters<typeof familyPricingFor>[1], 'academyCurrency'>,
): Promise<FamilyPricing> {
  const academyCurrency = await academyCurrencyOf(db, input.orgId, input.now);
  if (!academyCurrency || academyCurrency === input.currency)
    return { currency: input.currency };
  return familyPricingFor(db, { ...input, academyCurrency });
}

/**
 * ADR-035 phase 3b: a family price or margin is set in the academy currency,
 * or in a currency enabled for families while family currencies are on. It
 * then wins over the academy amount, converted, for families in that currency.
 */
export async function assertFamilyPricingCurrency(
  db: Pick<Prisma.TransactionClient, 'orgBillingSetting' | 'familyCurrencySetting'>,
  orgId: string,
  currency: string,
  now: Date,
  options: { academyOnly?: boolean } = {},
) {
  const academyCurrency = await academyCurrencyOf(db, orgId, now);
  if (!academyCurrency || currency === academyCurrency) return;
  // Tutor-level overrides are still read in the academy currency only.
  if (options.academyOnly)
    throw new BadRequestException(`Set tutor pricing in ${academyCurrency}.`);
  const enabled =
    (await familyCurrenciesFlagOn(orgId)) &&
    (await readFamilyCurrencySettings(db, orgId, academyCurrency)).get(currency)?.enabled;
  if (!enabled)
    throw new BadRequestException(
      `Set family pricing in ${academyCurrency}, or enable ${currency} for families first.`,
    );
}
