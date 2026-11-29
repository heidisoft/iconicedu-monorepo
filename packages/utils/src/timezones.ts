import {
  getAllTimezones,
  getTimezone,
  getCountryForTimezone,
  getTimezonesForCountry,
} from 'countries-and-timezones';

export type TimezoneOption = {
  name: string;
  countryCode: string | null;
  label: string;
};

export const DEFAULT_TIMEZONE = 'UTC';

let cachedTimezoneOptions: TimezoneOption[] | null = null;

export function countryCodeToEmoji(code?: string | null) {
  if (!code) {
    return null;
  }

  return code
    .toUpperCase()
    .split('')
    .map((char) => String.fromCodePoint(char.charCodeAt(0) + 127397))
    .join('');
}

export function normalizeTimezone(value?: string | null) {
  const next = value?.trim() ?? '';
  return next === DEFAULT_TIMEZONE ? '' : next;
}

export function getTimezoneOptions(): TimezoneOption[] {
  if (cachedTimezoneOptions) {
    return cachedTimezoneOptions;
  }

  const options = Object.values(getAllTimezones()).reduce<TimezoneOption[]>(
    (acc, timezone) => {
      if (!timezone.name) {
        return acc;
      }

      acc.push({
        name: timezone.name,
        countryCode: timezone.countries?.[0] ?? null,
        label: timezone.name,
      });
      return acc;
    },
    [],
  );

  cachedTimezoneOptions = options.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );

  return cachedTimezoneOptions;
}

export function getBrowserTimezone() {
  if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat !== 'function') {
    return null;
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
}

function toWords(value: string) {
  return value.replace(/[_-]+/g, ' ').trim();
}

export function getTimezoneDisplayLabel(timezone?: string | null) {
  const value = timezone?.trim();
  if (!value) {
    return `${DEFAULT_TIMEZONE} time`;
  }

  const segments = value.split('/');
  const cityOrRegion = segments.length > 0 ? segments[segments.length - 1] : value;
  const normalized = toWords(cityOrRegion);
  if (!normalized) {
    return `${DEFAULT_TIMEZONE} time`;
  }

  const country = getCountryForTimezone(value);
  if (!country) {
    return `${normalized} time`;
  }

  const countryName = country.name.trim();
  if (!countryName) {
    return `${normalized} time`;
  }

  const countryTimezones = getTimezonesForCountry(country.id) ?? [];
  if (countryTimezones.length === 1) {
    return `${countryName} time`;
  }

  return `${normalized} time`;
}

/** Editable address hints for an explicitly chosen timezone city, not a precise address. */
export function getTimezoneLocationHint(
  id: string,
): { city: string; countryCode: string } | null {
  const timezone = getTimezone(id);
  if (!timezone || !timezone.countries?.length || !id.includes('/')) return null;
  return {
    city: id.split('/').pop()!.replace(/_/g, ' '),
    countryCode: getCountryForTimezone(id)?.id ?? '',
  };
}

/**
 * Whether `timezone` is used in `countryCode` (ISO 3166-1 alpha-2). Returns
 * null when either value is unknown, so callers can stay quiet instead of
 * warning about a mismatch they cannot actually confirm.
 */
export function isTimezoneInCountry(
  timezone?: string | null,
  countryCode?: string | null,
): boolean | null {
  if (!timezone || !countryCode) return null;
  const zone = getTimezone(timezone);
  if (!zone?.countries?.length) return null;
  return (zone.countries as readonly string[]).includes(countryCode.toUpperCase());
}

/**
 * Picks the time zone for a detected country: the first candidate the country
 * actually uses (for example the geocoder's zone, then the phone's), or the
 * country's only zone. Returns null when the country spans several zones and
 * no candidate fits, so callers keep the current choice instead of guessing.
 */
export function timezoneForCountry(
  countryCode: string | null | undefined,
  candidates: readonly (string | null | undefined)[],
): string | null {
  if (!countryCode) return null;
  for (const candidate of candidates) {
    if (candidate && isTimezoneInCountry(candidate, countryCode)) return candidate;
  }
  const zones = getTimezonesForCountry(countryCode.toUpperCase()) ?? [];
  return zones.length === 1 ? zones[0].name : null;
}
