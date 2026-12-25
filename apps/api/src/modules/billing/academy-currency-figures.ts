import { billingToPayMinor } from './tutor-pay-fx';

/** One lesson charge, as reports read it (ADR-035 phase 3b). */
export interface ChargeInAcademyInput {
  currency: string;
  familyPriceMinor: number;
  marginMinor: number;
  /** The charge's margin in the academy currency at the lesson month's locked rate. */
  marginAcademyMinor: number | null;
  /** That locked rate: academy units per one unit of `currency`. */
  monthRate: string | null;
  /** The rate the lesson was quoted at, from its pricing snapshot, if any. */
  quoteRate: string | null;
}

export interface ChargeInAcademy {
  familyPriceMinor: number;
  marginMinor: number;
  /**
   * What the rate's move since the quote did to the academy: the family price
   * at the month's rate less the same price at the quote's rate. The family
   * pays a fixed price in its currency, so this is the academy's exchange
   * gain (positive) or loss (negative). Zero for a lesson priced at the
   * month's rate, and for lessons in the academy currency.
   */
  exchangeMinor: number;
}

/**
 * A lesson charge in the academy currency, at the stored rates. Null while a
 * charge in another currency has no locked month rate yet, so it is never
 * guessed.
 */
export function chargeInAcademy(
  charge: ChargeInAcademyInput,
  academyCurrency: string,
): ChargeInAcademy | null {
  if (charge.currency === academyCurrency)
    return {
      familyPriceMinor: charge.familyPriceMinor,
      marginMinor: charge.marginMinor,
      exchangeMinor: 0,
    };
  if (charge.marginAcademyMinor === null || !charge.monthRate) return null;
  const at = (rate: string) =>
    billingToPayMinor(charge.familyPriceMinor, charge.currency, academyCurrency, rate);
  const familyPriceMinor = at(charge.monthRate);
  return {
    familyPriceMinor,
    marginMinor: charge.marginAcademyMinor,
    exchangeMinor:
      charge.quoteRate && charge.quoteRate !== charge.monthRate
        ? familyPriceMinor - at(charge.quoteRate)
        : 0,
  };
}

export interface AcademyTotals {
  currency: string;
  familyPriceMinor: number;
  marginMinor: number;
  exchangeMinor: number;
  /** Charges in another currency still waiting for their month's locked rate. */
  unconvertedCount: number;
}

/** Totals in the academy currency; charges without a locked rate are counted, not added. */
export function academyTotals(
  charges: readonly ChargeInAcademyInput[],
  academyCurrency: string,
): AcademyTotals {
  const totals: AcademyTotals = {
    currency: academyCurrency,
    familyPriceMinor: 0,
    marginMinor: 0,
    exchangeMinor: 0,
    unconvertedCount: 0,
  };
  for (const charge of charges) {
    const figures = chargeInAcademy(charge, academyCurrency);
    if (!figures) {
      totals.unconvertedCount += 1;
      continue;
    }
    totals.familyPriceMinor += figures.familyPriceMinor;
    totals.marginMinor += figures.marginMinor;
    totals.exchangeMinor += figures.exchangeMinor;
  }
  return totals;
}
