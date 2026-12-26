import { Country, State } from 'country-state-city';

export function getProfileCountryOptions() {
  return Country.getAllCountries()
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/**
 * States/provinces for a country (ISO code), sorted by name; empty when the
 * country has none listed, in which case region stays free text.
 */
export function getProfileStateOptions(countryCode: string | null | undefined): string[] {
  if (!countryCode) return [];
  return State.getStatesOfCountry(countryCode)
    .map((state) => state.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}
