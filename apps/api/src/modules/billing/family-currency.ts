import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { currencyForCountry, currencyMinorDigits } from '@iconicedu/utils';
import { defaultFamilyRoundingStepMinor } from '@iconicedu/shared-types';
import { readAcademyFx, type FxLookup, type PayFx } from './tutor-pay-fx';

/**
 * ADR-035 phase 3: families billed in their own currency.
 *
 * Staff enable the currencies families may pay in; the academy currency is
 * always enabled. A family's billing currency is its newest
 * `family_billing_currencies` row; without one, see `resolveFamilyCurrency`.
 */

type Db = Pick<
  Prisma.TransactionClient,
  'familyCurrencySetting' | 'familyBillingCurrency'
>;

export interface FamilyCurrencySettingState {
  currency: string;
  enabled: boolean;
  roundingStepMinor: number;
  roundingStepIsDefault: boolean;
  /** Regional prices: guardians need a matching saved card to choose it. */
  regional: boolean;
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
    select: { currency: true, enabled: true, roundingStepMinor: true, regional: true },
  });
  const states = new Map<string, FamilyCurrencySettingState>();
  for (const row of rows) {
    if (states.has(row.currency)) continue;
    const step = row.roundingStepMinor === null ? null : Number(row.roundingStepMinor);
    states.set(row.currency, {
      currency: row.currency,
      // The academy currency is always enabled; staff may only change its step.
      enabled: row.currency === academyCurrency || row.enabled,
      roundingStepMinor: step ?? defaultRoundingStepMinor(row.currency),
      roundingStepIsDefault: step === null,
      // The academy currency's prices are the reference: never regional.
      regional: row.currency !== academyCurrency && row.regional,
    });
  }
  const academy = states.get(academyCurrency) ?? {
    currency: academyCurrency,
    enabled: true,
    roundingStepMinor: defaultRoundingStepMinor(academyCurrency),
    roundingStepIsDefault: true,
    regional: false,
  };
  states.delete(academyCurrency);
  return new Map([
    [academyCurrency, academy],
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

type ResolveDb = Pick<
  Prisma.TransactionClient,
  'familyBillingCurrency' | 'familyCurrencySetting' | '$queryRaw' | '$executeRaw'
>;

/**
 * A family's billing currency (ADR-035), in this order:
 *
 * 1. its newest stored choice (a guardian's, staff's or an earlier default);
 * 2. the currency it first had a billing account or booking hold in, so a
 *    family that has paid or booked never moves on its own;
 * 3. for a family with neither, its first guardian's preferred currency, or
 *    else their country's currency, when the academy has enabled it and it
 *    isn't regional. It is recorded once, as a `guardian` row for a preferred
 *    currency (their own choice) or a `country` row, so it stays put if staff
 *    change the currencies later;
 * 4. the academy currency.
 */
export async function resolveFamilyCurrency(
  db: ResolveDb,
  input: { orgId: string; familyId: string; academyCurrency: string },
) {
  const stored = await storedFamilyCurrency(db, input.orgId, input.familyId);
  if (stored) return stored;
  const [first] = await db.$queryRaw<Array<{ currency: string }>>`
    select currency from (
      select account.currency, account.created_at
        from public.family_billing_accounts account
       where account.org_id = ${input.orgId}::uuid and account.family_id = ${input.familyId}::uuid
      union all
      select hold.currency, hold.created_at
        from public.booking_holds hold
       where hold.org_id = ${input.orgId}::uuid and hold.billing_family_id = ${input.familyId}::uuid
    ) history
    order by created_at
    limit 1
  `;
  if (first) return first.currency;
  const [guardian] = await db.$queryRaw<
    Array<{
      accountId: string;
      preferredCurrency: string | null;
      countryCode: string | null;
    }>
  >`
    select link.guardian_account_id as "accountId",
           profile.preferred_currency as "preferredCurrency",
           profile.country_code as "countryCode"
      from public.family_links link
      join public.profiles profile on profile.org_id = link.org_id
       and profile.account_id = link.guardian_account_id
       and profile.kind = 'guardian' and profile.deleted_at is null
     where link.org_id = ${input.orgId}::uuid and link.family_id = ${input.familyId}::uuid
       and link.deleted_at is null and link.child_account_id <> link.guardian_account_id
       and (profile.preferred_currency is not null or profile.country_code is not null)
     order by link.created_at, link.id
     limit 1
  `;
  if (!guardian) return input.academyCurrency;
  const settings = await readFamilyCurrencySettings(
    db,
    input.orgId,
    input.academyCurrency,
  );
  // A self-declared currency or country never unlocks regional prices: those
  // need a card. An academy-currency preference needs no row.
  const usable = (currency: string | null | undefined) => {
    const setting = currency ? settings.get(currency) : undefined;
    return setting?.enabled && !setting.regional ? currency! : null;
  };
  const preferred = usable(guardian.preferredCurrency?.toUpperCase());
  const defaultCurrency = preferred ?? usable(currencyForCountry(guardian.countryCode));
  if (!defaultCurrency || defaultCurrency === input.academyCurrency)
    return input.academyCurrency;
  // Recorded once; a concurrent first read finds the other's row.
  await db.$executeRaw`
    insert into public.family_billing_currencies
      (org_id, family_id, currency, changed_by_kind, created_by_account_id)
    select ${input.orgId}::uuid, ${input.familyId}::uuid, ${defaultCurrency},
           ${preferred ? 'guardian' : 'country'}, ${guardian.accountId}::uuid
     where not exists (
       select 1 from public.family_billing_currencies existing
        where existing.org_id = ${input.orgId}::uuid
          and existing.family_id = ${input.familyId}::uuid
     )
  `;
  return (await storedFamilyCurrency(db, input.orgId, input.familyId)) ?? defaultCurrency;
}

/**
 * Sign-up (ADR-035): once a guardian's family exists, record its currency from
 * the guardian's country when the academy has enabled it. Does nothing when the
 * organization has no billing settings yet; `resolveFamilyCurrency` tries again
 * on the family's first read.
 */
export async function setFamilyCurrencyAtSignUp(
  db: ResolveDb & Pick<Prisma.TransactionClient, 'orgBillingSetting'>,
  input: { orgId: string; familyId: string; now: Date },
) {
  const academyCurrency = await academyCurrencyOf(db, input.orgId, input.now);
  if (!academyCurrency) return null;
  return resolveFamilyCurrency(db, {
    orgId: input.orgId,
    familyId: input.familyId,
    academyCurrency,
  });
}

/**
 * `setFamilyCurrencyAtSignUp` for the sign-up flows that create a family
 * (adding a first child, inviting one by email): best effort, so a failure is
 * logged and never stops sign-up. The family's first read tries again.
 */
export async function trySetFamilyCurrencyAtSignUp(
  db: Parameters<typeof setFamilyCurrencyAtSignUp>[0] | undefined,
  input: { orgId: string; familyId: string },
  warn: (message: string) => void,
) {
  if (!db) return;
  try {
    await setFamilyCurrencyAtSignUp(db, { ...input, now: new Date() });
  } catch (error) {
    warn(
      `Could not set the billing currency for family ${input.familyId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** The currency a family is quoted and billed in. */
export async function familyBillingCurrency(
  db: ResolveDb,
  input: {
    orgId: string;
    familyId: string | null;
    academyCurrency: string;
  },
) {
  if (!input.familyId) return input.academyCurrency;
  return resolveFamilyCurrency(db, { ...input, familyId: input.familyId });
}

/** What `readEffectiveLessonQuotes` needs to price lessons in a family currency. */
export interface FamilyPricing {
  currency: string;
  academy?: { currency: string; fx: ReadonlyMap<string, PayFx | null> };
  roundingStepMinor?: number;
}

/**
 * The pricing context for lessons a family pays for in `currency`: the
 * currency's rounding step, and outside the academy currency the month rates
 * from the academy currency. `lock` locks a started month's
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
  if (input.currency === input.academyCurrency) {
    const settings = await readFamilyCurrencySettings(
      db,
      input.orgId,
      input.academyCurrency,
    );
    return {
      currency: input.currency,
      roundingStepMinor:
        settings.get(input.currency)?.roundingStepMinor ??
        defaultRoundingStepMinor(input.currency),
    };
  }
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
  const academyCurrency =
    (await academyCurrencyOf(db, input.orgId, input.now)) ?? input.currency;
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
) {
  const academyCurrency = await academyCurrencyOf(db, orgId, now);
  if (!academyCurrency || currency === academyCurrency) return;
  const enabled = (await readFamilyCurrencySettings(db, orgId, academyCurrency)).get(
    currency,
  )?.enabled;
  if (!enabled)
    throw new BadRequestException(
      `Set family pricing in ${academyCurrency}, or enable ${currency} for families first.`,
    );
}

/**
 * ADR-035: the issuing countries of a family's saved cards, in any of its
 * billing accounts, as Stripe reported them.
 */
export async function familyCardCountries(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  orgId: string,
  familyId: string,
): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ country: string }>>`
    select distinct method.card_country as country
      from public.family_payment_methods method
      join public.family_billing_accounts account
        on account.org_id = method.org_id and account.id = method.billing_account_id
     where method.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
       and method.card_country is not null and method.status <> 'pending'
     order by 1
  `;
  return rows.map((row) => row.country);
}

/** True when one of `cardCountries` uses `currency` (LK → LKR, DE → EUR). */
export function cardMatchesCurrency(cardCountries: readonly string[], currency: string) {
  return cardCountries.some((country) => currencyForCountry(country) === currency);
}
