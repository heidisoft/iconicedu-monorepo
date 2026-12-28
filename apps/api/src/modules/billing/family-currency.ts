import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { currencyForCountry, currencyMinorDigits } from '@iconicedu/utils';
import {
  defaultFamilyRoundingStepMinor,
  unavailableCurrencyMessage,
  type UnavailableFamilyCurrencyVM,
} from '@iconicedu/shared-types';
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

interface FamilyCurrencyState {
  currency: string;
  /** Not stored yet: write it once, so it stays put if staff change the currencies later. */
  record: { kind: 'guardian' | 'country'; accountId: string } | null;
  /** ADR-043 §3: what the family asked for and can't use yet. */
  waitingFor: UnavailableFamilyCurrencyVM | null;
}

type StateInput = { orgId: string; familyId: string; academyCurrency: string };

/**
 * A family's billing currency (ADR-035, ADR-043 §3), in this order:
 *
 * 1. its newest stored choice (a guardian's, staff's or an earlier default);
 * 2. the currency it first had a billing account or booking hold in, so a
 *    family that has paid or booked never moves on its own;
 * 3. for a family that has done neither, its first guardian's preferred
 *    currency. When the academy doesn't offer it, or it is regional and the
 *    family has no matching card, the family waits: nothing is stored, and
 *    booking is by class request until it can be used or another is chosen;
 * 4. with no preference, their country's currency when the academy has
 *    enabled it and it isn't regional;
 * 5. the academy currency.
 */
async function readFamilyCurrencyState(
  db: ResolveDb,
  input: StateInput,
): Promise<FamilyCurrencyState> {
  const { orgId, familyId, academyCurrency } = input;
  const settled = (currency: string) => ({ currency, record: null, waitingFor: null });
  const stored = await storedFamilyCurrency(db, orgId, familyId);
  if (stored) return settled(stored);
  // An account opened only to save a card isn't a payment or a booking.
  const history = await db.$queryRaw<Array<{ currency: string; used: boolean }>>`
    select currency, used from (
      select account.currency, account.created_at,
             (exists (select 1 from public.billing_ledger_postings posting
                       where posting.org_id = account.org_id
                         and posting.billing_account_id = account.id)
              or exists (select 1 from public.billing_documents document
                          where document.org_id = account.org_id
                            and document.billing_account_id = account.id)
              or exists (select 1 from public.family_payments payment
                          where payment.org_id = account.org_id
                            and payment.billing_account_id = account.id)) as used
        from public.family_billing_accounts account
       where account.org_id = ${orgId}::uuid and account.family_id = ${familyId}::uuid
      union all
      select hold.currency, hold.created_at, true
        from public.booking_holds hold
       where hold.org_id = ${orgId}::uuid and hold.billing_family_id = ${familyId}::uuid
    ) history
    order by created_at
  `;
  const first = history[0]?.currency;
  if (first && history.some((row) => row.used)) return settled(first);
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
     where link.org_id = ${orgId}::uuid and link.family_id = ${familyId}::uuid
       and link.deleted_at is null and link.child_account_id <> link.guardian_account_id
       and (profile.preferred_currency is not null or profile.country_code is not null)
     order by link.created_at, link.id
     limit 1
  `;
  if (!guardian) return settled(first ?? academyCurrency);
  const settings = await readFamilyCurrencySettings(db, orgId, academyCurrency);
  const { accountId } = guardian;
  const preferred = guardian.preferredCurrency?.toUpperCase();
  const unavailable = preferred ? unavailableCurrencyOf(settings, preferred) : null;
  if (preferred && unavailable) {
    // A self-declared currency never unlocks regional prices: those need a card.
    if (
      unavailable.regional &&
      cardMatchesCurrency(await familyCardCountries(db, orgId, familyId), preferred)
    )
      return {
        currency: preferred,
        record: { kind: 'guardian', accountId },
        waitingFor: null,
      };
    return { ...settled(first ?? academyCurrency), waitingFor: unavailable };
  }
  if (first) return settled(first);
  const country = currencyForCountry(guardian.countryCode);
  const currency =
    preferred ??
    (country && !unavailableCurrencyOf(settings, country) ? country : academyCurrency);
  // The academy currency needs no row.
  return currency === academyCurrency
    ? settled(academyCurrency)
    : {
        currency,
        record: { kind: preferred ? 'guardian' : 'country', accountId },
        waitingFor: null,
      };
}

/** Why families can't pay in a currency without staff or a card; null when they can. */
export function unavailableCurrencyOf(
  settings: ReadonlyMap<string, FamilyCurrencySettingState>,
  currency: string,
): UnavailableFamilyCurrencyVM | null {
  const setting = settings.get(currency);
  if (setting?.enabled && !setting.regional) return null;
  return { currency, regional: Boolean(setting?.enabled) };
}

/** `readFamilyCurrencyState`'s currency, stored the first time it is worked out. */
export async function resolveFamilyCurrency(db: ResolveDb, input: StateInput) {
  const { currency, record } = await readFamilyCurrencyState(db, input);
  if (!record) return currency;
  // Recorded once; a concurrent first read finds the other's row.
  await db.$executeRaw`
    insert into public.family_billing_currencies
      (org_id, family_id, currency, changed_by_kind, created_by_account_id)
    select ${input.orgId}::uuid, ${input.familyId}::uuid, ${currency},
           ${record.kind}, ${record.accountId}::uuid
     where not exists (
       select 1 from public.family_billing_currencies existing
        where existing.org_id = ${input.orgId}::uuid
          and existing.family_id = ${input.familyId}::uuid
     )
  `;
  return (await storedFamilyCurrency(db, input.orgId, input.familyId)) ?? currency;
}

/** ADR-043 §3: the currency a family waits for, or null when it can book. */
export async function familyWaitingFor(db: ResolveDb, input: StateInput) {
  return (await readFamilyCurrencyState(db, input)).waitingFor;
}

/** Refuses to price or book for a family that waits for its currency. */
export async function assertFamilyCurrencyAvailable(
  db: ResolveDb,
  input: StateInput & { forStaff: boolean },
) {
  const waiting = await familyWaitingFor(db, input);
  if (!waiting) return;
  throw new ConflictException({
    code: 'family_currency_unavailable',
    currency: waiting.currency,
    message: input.forStaff
      ? `This family asked to pay in ${waiting.currency}, which ${waiting.regional ? 'needs a matching card' : 'the academy doesn’t offer'}. Choose their billing currency first, or offer ${waiting.currency} under Settings → Payments.`
      : unavailableCurrencyMessage(waiting),
  });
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
