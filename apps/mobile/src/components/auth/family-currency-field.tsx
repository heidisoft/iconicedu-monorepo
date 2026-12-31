import React, { useMemo } from 'react';
import { Text, View, type TextStyle } from 'react-native';
import {
  currencyChoiceGroups,
  FAMILY_CURRENCY_COPY,
  familyCurrencyChoiceNote,
  type FamilyCurrencyChoicesVM,
} from '@iconicedu/shared-types';
import { currencyOptions } from '@iconicedu/utils';
import { ChoiceSelect } from '@/components/forms/choice-select';

/** ADR-043 §3: which currency a parent would like to pay in, asked at sign-up. */
export function FamilyCurrencyField({
  choices,
  currency,
  onChange,
  s,
}: {
  choices: FamilyCurrencyChoicesVM;
  currency: string;
  onChange: (currency: string) => void;
  s: { label: TextStyle; inputHint: TextStyle };
}) {
  const options = useMemo(() => {
    const { taken, others } = currencyChoiceGroups(choices, currencyOptions());
    return [...taken, ...others].map(({ value, label }) => ({ id: value, label }));
  }, [choices]);
  const note = familyCurrencyChoiceNote(choices, currency);
  return (
    <View style={{ marginTop: 16 }}>
      <Text style={s.label}>{FAMILY_CURRENCY_COPY.question}</Text>
      <ChoiceSelect
        testID="onboarding-family-currency"
        label={FAMILY_CURRENCY_COPY.question}
        title="Choose a currency"
        closeLabel="Close currency list"
        searchPlaceholder="Search currencies"
        value={currency}
        options={options}
        onChange={onChange}
      />
      {note ? (
        <Text accessibilityLiveRegion="polite" style={s.inputHint}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}
