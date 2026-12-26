/**
 * Stripe Tax sets the organization's tax rate (ADR-009). The API prices each
 * lesson synchronously, often inside a database transaction and across many
 * slots, so it cannot call Stripe per lesson. Instead one Stripe Tax
 * calculation on a reference amount gives the combined rate for the
 * organization's registrations, and that rate is published as an
 * effective-dated tax_rate setting the existing per-lesson tax reads.
 */

/** A large reference amount, so the derived rate is exact to a basis point. */
export const STRIPE_TAX_REFERENCE_MINOR = 10_000_000;

const MAX_LABEL_LENGTH = 60;

export interface StripeTaxCalculationResult {
  calculationId: string;
  /** The reference amount the calculation priced. */
  amountMinor: number;
  inclusive: boolean;
  /** Total tax Stripe worked out on the reference amount. */
  taxMinor: number;
  /** Display names of the taxes that applied, such as "GST" or "Sales Tax". */
  taxNames: string[];
}

/**
 * The combined rate in basis points and a label for it. Exclusive: tax is a
 * share of the amount. Inclusive: the amount already contains the tax, so the
 * rate is the tax over the amount without it.
 */
export function stripeTaxRate(result: StripeTaxCalculationResult) {
  const { amountMinor, taxMinor } = result;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw new RangeError('Invalid reference amount');
  if (!Number.isSafeInteger(taxMinor) || taxMinor < 0 || taxMinor >= amountMinor * 2)
    throw new RangeError('Invalid Stripe tax amount');
  const base = result.inclusive ? amountMinor - taxMinor : amountMinor;
  if (base <= 0) throw new RangeError('Invalid Stripe tax amount');
  const basisPoints = Math.round((taxMinor * 10_000) / base);
  if (basisPoints > 10_000) throw new RangeError('Stripe tax rate exceeds 100%');
  return { basisPoints, label: taxLabel(result.taxNames) };
}

/** Distinct tax names in Stripe's order, joined, or "Tax" when none apply. */
export function taxLabel(names: readonly string[]) {
  const distinct = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  const label = distinct.join(' + ') || 'Tax';
  return label.length > MAX_LABEL_LENGTH
    ? `${label.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…`
    : label;
}
