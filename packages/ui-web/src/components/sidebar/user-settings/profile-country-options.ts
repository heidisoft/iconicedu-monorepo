import { Country } from 'country-state-city';

export function getProfileCountryOptions() {
  return Country.getAllCountries()
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}
