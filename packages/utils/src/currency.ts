/**
 * Currency helpers shared by the API, web and mobile. Amounts are integer minor
 * units of an ISO 4217 currency. Most currencies have 2 decimal places, but not
 * all: JPY and KRW have 0, KWD and BHD have 3. Never assume 100.
 */

const ISO_CODE = /^[A-Z]{3}$/;

/**
 * True for a three-letter code this runtime lists as a currency. `Intl` formats
 * any well-formed code (even "ZZZ"), so check the supported list when there is one.
 */
export function isCurrencyCode(code: unknown): code is string {
  if (typeof code !== 'string' || !ISO_CODE.test(code)) return false;
  const known = supportedCurrencyCodes();
  return known.length ? known.includes(code) : true;
}

/** Decimal places of a currency's minor unit (ISO 4217), e.g. USD 2, JPY 0, KWD 3. */
export function currencyMinorDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency: currency.toUpperCase(),
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** Minor units as a major-unit number, e.g. 4500 USD → 45, 4500 JPY → 4500. */
export function minorToMajor(amountMinor: number, currency: string): number {
  return amountMinor / 10 ** currencyMinorDigits(currency);
}

/** A plain, locale-free amount for logs and Stripe descriptions, e.g. "USD 45.00". */
export function formatMinorPlain(amountMinor: number, currency: string): string {
  const code = currency.toUpperCase();
  const digits = currencyMinorDigits(code);
  return `${code} ${minorToMajor(amountMinor, code).toFixed(digits)}`;
}

/** Minor units as localized money, e.g. 4500 USD → "$45.00". */
export function formatMinorMoney(
  amountMinor: number,
  currency: string,
  locale?: string,
): string {
  const code = currency.toUpperCase();
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(
      minorToMajor(amountMinor, code),
    );
  } catch {
    return formatMinorPlain(amountMinor, code);
  }
}

/**
 * Converts an amount in minor units with a rate (units of `to` per one unit of
 * `from`), rounding to the target currency's minor unit. For display estimates
 * only: never use the result to price, charge or pay.
 */
export function convertMinor(
  amountMinor: number,
  from: string,
  to: string,
  rate: number,
): number | null {
  if (!Number.isFinite(amountMinor) || !Number.isFinite(rate) || rate <= 0) return null;
  const major = minorToMajor(amountMinor, from) * rate;
  return Math.round(major * 10 ** currencyMinorDigits(to));
}

/** Every currency code this runtime can format, sorted; empty when unsupported. */
export function supportedCurrencyCodes(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf ? [...intl.supportedValuesOf('currency')].sort() : [];
  } catch {
    return [];
  }
}

/** A currency's display name, e.g. "AUD" → "Australian Dollar". */
export function currencyDisplayName(code: string, locale = 'en'): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export type CurrencyOption = { value: string; label: string };

let cachedCurrencyOptions: CurrencyOption[] | null = null;

/**
 * The one currency list every currency picker uses: each ISO 4217 code the
 * runtime knows, as "AUD · Australian Dollar", sorted by code.
 */
export function currencyOptions(): CurrencyOption[] {
  if (!cachedCurrencyOptions) {
    cachedCurrencyOptions = supportedCurrencyCodes().map((code) => ({
      value: code,
      label: `${code} · ${currencyDisplayName(code)}`,
    }));
  }
  return cachedCurrencyOptions;
}

/**
 * `currencyOptions()`, plus `current` when the runtime does not list it, so a
 * saved value always shows in a picker.
 */
export function currencyOptionsWith(
  current: string | null | undefined,
): CurrencyOption[] {
  const options = currencyOptions();
  const code = current?.trim().toUpperCase();
  if (!code || options.some((option) => option.value === code)) return options;
  return [{ value: code, label: code }, ...options];
}
