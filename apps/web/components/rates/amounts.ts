import { currencyMinorDigits, minorToMajor } from '@iconicedu/utils';

/** A plain amount for an input, e.g. 4500 USD → "45.00". */
export const amountValue = (minor: number | null | undefined, currency: string) =>
  minor === null || minor === undefined || !currency
    ? ''
    : minorToMajor(minor, currency).toFixed(currencyMinorDigits(currency));

/**
 * An amount in another currency. `rate` is units of `from` per unit of `to`, as exchange
 * rates are kept for tutor pay. Null when they differ and there is no rate.
 */
export function convertMinor(
  minor: number,
  from: string,
  to: string,
  rate: string | null | undefined,
) {
  if (from === to) return minor;
  if (!(Number(rate) > 0)) return null;
  const digits = 10 ** (currencyMinorDigits(to) - currencyMinorDigits(from));
  return Math.round((minor * digits) / Number(rate));
}
