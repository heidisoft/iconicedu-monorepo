import { getTimezoneOptions } from '@iconicedu/utils';

export type SelectOption = { value: string; label: string };

/**
 * Every IANA timezone, for admin timezone selects, plus `current` when the
 * runtime does not list it so a saved value always shows. Pairs with
 * `currencyOptionsWith` in `@iconicedu/utils`.
 */
export function timezoneOptionsWith(current?: string | null): SelectOption[] {
  const options = getTimezoneOptions().map(({ name }) => ({ value: name, label: name }));
  return current && !options.some((option) => option.value === current)
    ? [{ value: current, label: current }, ...options]
    : options;
}
