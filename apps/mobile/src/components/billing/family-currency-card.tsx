import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FAMILY_CURRENCY_COPY as COPY } from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import { fetchFamilyBillingCurrency, setFamilyBillingCurrency } from '@/lib/api/billing';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

/**
 * ADR-035 on mobile: the currency the family is quoted, billed and charged in,
 * as on the web Billing page. A guardian can change it while nothing is priced
 * in the old one; otherwise the academy can. Hidden while the academy offers
 * only one currency.
 */
export function FamilyCurrencyCard({
  orgId,
  familyId,
  onChanged,
  s,
}: {
  orgId: string;
  familyId: string;
  /** Reloads the rest of Billing after a change. */
  onChanged: () => void;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const key = ['family-billing-currency', orgId, familyId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchFamilyBillingCurrency(orgId, familyId),
  });
  const queryClient = useQueryClient();
  const state = query.data;
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (state) setChoice(state.currency);
  }, [state]);

  // Nothing to choose from: only the academy currency is enabled. A family waiting for
  // another one can still settle for it (ADR-043 §3).
  if (!state || (state.options.length < 2 && !state.waitingFor)) return null;
  const blocked = state.blockedBy.length > 0;
  // ADR-035: a regional currency needs a saved card from a country that uses it.
  const needsCard = state.cardRequired.includes(choice);
  const cannotSave =
    busy || (choice === state.currency && !state.waitingFor) || needsCard;

  const save = async () => {
    setBusy(true);
    setProblem('');
    try {
      const next = await setFamilyBillingCurrency(orgId, familyId, { currency: choice });
      queryClient.setQueryData(key, next);
      onChanged();
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status < 500 && error.message
          ? error.message
          : COPY.failed,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>{COPY.title}</Text>
      <Text style={s.muted}>
        {state.waitingFor
          ? COPY.waiting(state.waitingFor.currency)
          : COPY.explainer(state.currency)}
      </Text>
      {blocked ? (
        <Text style={s.muted}>{COPY.blocked(state.blockedBy)}</Text>
      ) : (
        <>
          <View
            style={s.chips}
            accessibilityRole="radiogroup"
            accessibilityLabel="Currency"
          >
            {state.options.map((currency) => (
              <TouchableOpacity
                key={currency}
                accessibilityRole="radio"
                accessibilityState={{ selected: currency === choice, disabled: busy }}
                disabled={busy}
                onPress={() => setChoice(currency)}
                style={[s.chip, currency === choice && s.chipSelected]}
              >
                <Text style={s.chipText}>{currency}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {needsCard ? <Text style={s.muted}>{COPY.cardRequired(choice)}</Text> : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: cannotSave }}
            disabled={cannotSave}
            onPress={() => void save()}
            style={[s.button, cannotSave && s.disabled]}
          >
            <Text style={s.buttonText}>{COPY.switchTo(choice)}</Text>
          </TouchableOpacity>
        </>
      )}
      {problem ? (
        <Text accessibilityRole="alert" style={s.error}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}
