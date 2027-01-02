import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  convertMinor,
  currencyForCountry,
  currencyMinorDigits,
  currencyOptions,
  currencyOptionsWith,
  formatMinorPlain,
  isCurrencyCode,
  majorToMinor,
  minorToMajor,
  supportedCurrencyCodes,
} from './currency';

describe('currency helpers', () => {
  it('knows each currency has its own number of decimal places', () => {
    expect(currencyMinorDigits('USD')).toBe(2);
    expect(currencyMinorDigits('LKR')).toBe(2);
    expect(currencyMinorDigits('JPY')).toBe(0);
    expect(currencyMinorDigits('KWD')).toBe(3);
    expect(minorToMajor(4500, 'JPY')).toBe(4500);
    expect(formatMinorPlain(4500, 'usd')).toBe('USD 45.00');
    expect(formatMinorPlain(12345, 'KWD')).toBe('KWD 12.345');
  });

  it('converts between currencies with different minor units', () => {
    expect(convertMinor(4500, 'USD', 'AUD', 1.516208)).toBe(6823);
    expect(convertMinor(4500, 'USD', 'JPY', 155.2)).toBe(6984);
    expect(convertMinor(1000, 'JPY', 'USD', 0.0064)).toBe(640);
    expect(convertMinor(4500, 'USD', 'AUD', 0)).toBeNull();
  });

  it('accepts only real currency codes', () => {
    expect(isCurrencyCode('AUD')).toBe(true);
    expect(isCurrencyCode('aud')).toBe(false);
    expect(isCurrencyCode('ZZZZ')).toBe(false);
    expect(isCurrencyCode('ZZZ')).toBe(false);
    expect(supportedCurrencyCodes()).toContain('LKR');
  });
});

describe('currencyOptions', () => {
  it('lists each currency once as "CODE · Name", sorted by code', () => {
    const options = currencyOptions();
    expect(options.find((option) => option.value === 'AUD')?.label).toBe(
      'AUD · Australian Dollar',
    );
    const codes = options.map((option) => option.value);
    expect(new Set(codes).size).toBe(codes.length);
    expect([...codes].sort()).toEqual(codes);
    expect(currencyOptions()).toBe(options);
  });

  it('keeps a saved code the runtime does not list', () => {
    expect(currencyOptionsWith('usd')).toBe(currencyOptions());
    expect(currencyOptionsWith('XYZ')[0]).toEqual({ value: 'XYZ', label: 'XYZ' });
  });
});

describe('currencyForCountry (ADR-026 step 2c)', () => {
  it('defaults a pay currency from the country', () => {
    expect(currencyForCountry('LK')).toBe('LKR');
    expect(currencyForCountry('us')).toBe('USD');
    expect(currencyForCountry('DE')).toBe('EUR');
    expect(currencyForCountry('GB')).toBe('GBP');
    expect(currencyForCountry('IN')).toBe('INR');
    expect(currencyForCountry(null)).toBeNull();
    expect(currencyForCountry('X1')).toBeNull();
  });
});

describe('majorToMinor', () => {
  it('reads a typed amount in the currency’s precision', () => {
    expect(majorToMinor('2,000', 'LKR')).toBe(200000);
    expect(majorToMinor('15.5', 'USD')).toBe(1550);
    expect(majorToMinor('1500', 'JPY')).toBe(1500);
    expect(majorToMinor('1.5', 'JPY')).toBeNull();
    expect(majorToMinor('abc', 'USD')).toBeNull();
    expect(majorToMinor('', 'USD')).toBeNull();
  });
});

describe('without Intl.supportedValuesOf and Intl.DisplayNames, as in the mobile app', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('still lists, names and defaults currencies', async () => {
    vi.resetModules();
    vi.stubGlobal('Intl', { NumberFormat: Intl.NumberFormat });
    const currency = await import('./currency');
    expect(currency.currencyOptions().length).toBeGreaterThan(150);
    expect(currency.currencyOptions()).toContainEqual({
      value: 'USD',
      label: 'USD · US Dollar',
    });
    expect(currency.currencyForCountry('LK')).toBe('LKR');
    expect(currency.isCurrencyCode('ZZZ')).toBe(false);
  });
});
