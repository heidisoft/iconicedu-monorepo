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
  /** The academy currency: always enabled, never rounded, cannot be switched off. */
  academy: boolean;
  enabled: boolean;
  /** Prices are rounded up to a multiple of this, in minor units. */
  roundingStepMinor: number;
  /** True when `roundingStepMinor` is the built-in step, not one staff set. */
  roundingStepIsDefault: boolean;
  /** Families billed in this currency now. */
  familyCount: number;
}

/** The staff Currencies section; absent while `enable-family-currencies` is off. */
export interface FamilyCurrenciesVM {
  academyCurrency: string;
  currencies: FamilyCurrencyRowVM[];
}

/** Staff enable or disable a currency, or change its rounding step. */
export interface PublishFamilyCurrencyPayload {
  currency: string;
  enabled: boolean;
  /** Minor units; null uses the built-in step. */
  roundingStepMinor: number | null;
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
  /** Staff changes only: booked classes moved to the new currency (ADR-035 phase 3a-2). */
  movedClassCount?: number;
}

/** A guardian or staff changes a family's billing currency. Staff give a reason. */
export interface SetFamilyBillingCurrencyPayload {
  currency: string;
  reason?: string;
}

/**
 * Built-in rounding steps in major units, for currencies where half a unit is
 * too fine to be a sensible price. Every other currency rounds up to half a
 * major unit, or one minor unit when it has no half unit.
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
  if (major) return major * 10 ** minorDigits;
  return minorDigits > 0 ? 5 * 10 ** (minorDigits - 1) : 1;
}

/** Labels for why a family must ask staff to change its currency. */
export const FAMILY_CURRENCY_BLOCK_COPY: Readonly<
  Record<FamilyCurrencyChangeBlock, string>
> = {
  active_class: 'a class is active',
  booking_hold: 'a booking is waiting for payment',
  unpaid_bill: 'a bill is unpaid',
};
