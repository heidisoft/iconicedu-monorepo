'use client';

import * as React from 'react';
import {
  currencyChoiceGroups,
  FAMILY_CURRENCY_COPY,
  familyCurrencyChoiceNote,
  type FamilyCurrencyChoicesVM,
} from '@iconicedu/shared-types';
import { currencyForCountry, currencyOptions } from '@iconicedu/utils';
import { Label } from '@iconicedu/ui-web/ui/label';

/**
 * ADR-043 §3: a parent's currency at sign-up. It follows their country until they choose.
 * `ask` is false while there is nothing to ask, as when the academy hasn't set up billing.
 */
export function useFamilyCurrencyQuestion({
  countryCode,
  preferredCurrency,
  loadChoices,
}: {
  countryCode: string;
  preferredCurrency?: string | null;
  loadChoices?: () => Promise<FamilyCurrencyChoicesVM>;
}) {
  const [choices, setChoices] = React.useState<FamilyCurrencyChoicesVM | null>(null);
  const [chosen, setChosen] = React.useState(preferredCurrency ?? '');
  React.useEffect(() => {
    if (!loadChoices) return;
    let live = true;
    // Without the list the parent can still finish; Preferences has the same choice.
    loadChoices().then(
      (next) => live && setChoices(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [loadChoices]);
  const ask = Boolean(loadChoices && choices?.academyCurrency);
  const currency =
    chosen || currencyForCountry(countryCode) || choices?.academyCurrency || '';
  return { ask, choices, currency, setCurrency: setChosen };
}

export function FamilyCurrencyQuestion({
  choices,
  currency,
  onChange,
}: {
  choices: FamilyCurrencyChoicesVM;
  currency: string;
  onChange: (currency: string) => void;
}) {
  const id = React.useId();
  const { taken, others } = currencyChoiceGroups(choices, currencyOptions());
  const note = familyCurrencyChoiceNote(choices, currency);
  return (
    <div className="space-y-2 sm:col-span-2">
      <Label htmlFor={id}>{FAMILY_CURRENCY_COPY.question}</Label>
      <select
        id={id}
        value={currency}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={note ? `${id}-note` : undefined}
        className="bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none focus-visible:ring-[3px] md:text-sm"
      >
        <optgroup label="Taken by the academy">
          {taken.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Other currencies">
          {others.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
      </select>
      {note ? (
        <p id={`${id}-note`} role="status" className="text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}
