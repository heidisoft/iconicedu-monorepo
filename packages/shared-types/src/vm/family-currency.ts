/**
 * ADR-035 phase 3: families billed in their own currency.
 *
 * Staff enable the currencies families may pay in; the academy currency is
 * always one of them. Each family has one billing currency at a time, and
 * everything it is quoted, billed, charged and refunded is in that currency.
 */

/** A currency families may pay in, as staff see it under Payments. */
export interface FamilyCurrencyRowVM {
  currency: string;
  /** The academy currency: always enabled; staff may change only its step. */
  academy: boolean;
  enabled: boolean;
  /** Prices are rounded up to a multiple of this, in minor units. */
  roundingStepMinor: number;
  /** True when `roundingStepMinor` is the built-in step, not one staff set. */
  roundingStepIsDefault: boolean;
  /** Families billed in this currency now. */
  familyCount: number;
  /**
   * Regional prices (ADR-035): lower than the academy price at the exchange
   * rate. Guardians need a saved card from a country using it to choose it.
   */
  regional: boolean;
}

/**
 * A family billed in a currency other than the academy's that neither its
 * guardian's country nor any saved card points to: for staff to review.
 */
export interface FamilyCurrencyReviewVM {
  familyId: string;
  familyName: string;
  currency: string;
  regional: boolean;
  /** The first guardian's profile country, ISO 3166-1 alpha-2. */
  profileCountry: string | null;
  /** Issuing countries of the family's saved cards. */
  cardCountries: string[];
}

/** The staff Currencies section. */
export interface FamilyCurrenciesVM {
  academyCurrency: string;
  currencies: FamilyCurrencyRowVM[];
  /**
   * ADR-040 §9: active tutors paid in each currency this month, by currency.
   * Tutors with no pay currency of their own count under the academy currency.
   */
  tutorCounts: Record<string, number>;
  /** Families to review, regional currencies first. */
  review: FamilyCurrencyReviewVM[];
}

/** Staff enable or disable a currency, or change its rounding step. */
export interface PublishFamilyCurrencyPayload {
  currency: string;
  enabled: boolean;
  /** Minor units; null uses the built-in step. */
  roundingStepMinor: number | null;
  /** Regional prices; left out keeps the current value. Never for the academy currency. */
  regional?: boolean;
  reason: string;
}

/** Why a family's billing currency cannot be changed by the family right now. */
export type FamilyCurrencyChangeBlock = 'active_class' | 'booking_hold' | 'unpaid_bill';

/** A family's billing currency and the currencies it may switch to. */
export interface FamilyBillingCurrencyVM {
  familyId: string;
  currency: string;
  academyCurrency: string;
  /** Enabled currencies, the academy currency first. */
  options: string[];
  /** Empty when the family may change it now. Staff may change it anyway. */
  blockedBy: FamilyCurrencyChangeBlock[];
  /**
   * Regional options the family can't choose yet: none of its saved cards is
   * from a country using them. Staff may change it anyway.
   */
  cardRequired: string[];
  /** Staff changes only: booked classes moved to the new currency (ADR-035 phase 3a-2). */
  movedClassCount?: number;
}

/** A guardian or staff changes a family's billing currency. Staff give a reason. */
export interface SetFamilyBillingCurrencyPayload {
  currency: string;
  reason?: string;
}

/**
 * Built-in rounding steps in major units, for currencies where one unit is too
 * fine to be a familiar price. Every other currency rounds up to a whole major
 * unit: $11.54 is quoted as $12.
 */
export const FAMILY_PRICE_ROUNDING_MAJOR: Readonly<Record<string, number>> = {
  BDT: 10,
  CLP: 500,
  COP: 1000,
  HUF: 100,
  IDR: 1000,
  INR: 10,
  JPY: 50,
  KES: 50,
  KRW: 500,
  LKR: 50,
  NGN: 100,
  NPR: 10,
  PHP: 5,
  PKR: 50,
  THB: 5,
  VND: 5000,
};

/**
 * The built-in step a family price in `currency` is rounded up to, in minor
 * units, given the currency's number of minor digits (2 for USD, 0 for JPY).
 */
export function defaultFamilyRoundingStepMinor(currency: string, minorDigits: number) {
  const major = FAMILY_PRICE_ROUNDING_MAJOR[currency.toUpperCase()];
  return (major ?? 1) * 10 ** minorDigits;
}

/** Labels for why a family must ask staff to change its currency. */
export const FAMILY_CURRENCY_BLOCK_COPY: Readonly<
  Record<FamilyCurrencyChangeBlock, string>
> = {
  active_class: 'a class is active',
  booking_hold: 'a booking is waiting for payment',
  unpaid_bill: 'a bill is unpaid',
};

/** "a class is active and a bill is unpaid" */
export function familyCurrencyBlockedSentence(
  blockedBy: readonly FamilyCurrencyChangeBlock[],
) {
  const parts = blockedBy.map((block) => FAMILY_CURRENCY_BLOCK_COPY[block]);
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What guardians read about their billing currency, on web and mobile. */
export const FAMILY_CURRENCY_COPY = {
  title: 'Billing currency',
  explainer: (currency: string) =>
    `Prices, bills, credit and card payments are in ${currency}. Credit you hold in another currency stays in that currency until it is used or refunded.`,
  blocked: (blockedBy: readonly FamilyCurrencyChangeBlock[]) =>
    `You can change it once no class is active, no booking is waiting for payment and no bill is unpaid. Right now ${familyCurrencyBlockedSentence(blockedBy)}. Ask the academy if you need it changed sooner.`,
  switchTo: (currency: string) => `Use ${currency}`,
  cardRequired: (currency: string) =>
    `To pay in ${currency}, save a card issued in a country that uses ${currency}, or ask the academy.`,
  failed: 'Could not change the currency.',
} as const;

/**
 * ADR-040 §9: the academy currency, shown under Settings → General. It can
 * change only until the first booking or payment: prices, ledgers and payouts
 * are kept in it from then on.
 */
export interface AcademyCurrencyVM {
  /** Null until billing is set up under Payments. */
  currency: string | null;
  /** A booking, credit account, lesson charge or payment exists. */
  locked: boolean;
  /** Not locked, and the caller holds `billing.settings`. */
  canChange: boolean;
}

/** Staff change the academy currency before anything is booked or paid. */
export interface SetAcademyCurrencyPayload {
  currency: string;
  reason: string;
}
