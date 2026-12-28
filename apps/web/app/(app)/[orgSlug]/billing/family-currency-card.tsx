'use client';

import * as React from 'react';
import {
  FAMILY_CURRENCY_COPY,
  familyCurrencyBlockedSentence,
  type FamilyBillingCurrencyVM,
  type SetFamilyBillingCurrencyPayload,
} from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Loader2,
} from '@iconicedu/ui-web';
import { currencyDisplayName } from '@iconicedu/utils';
import { BILLING_CARD } from './billing-ui';

export type FamilyCurrencyApi = {
  billingCurrency: (familyId: string) => Promise<FamilyBillingCurrencyVM>;
  setBillingCurrency: (
    familyId: string,
    input: SetFamilyBillingCurrencyPayload,
  ) => Promise<FamilyBillingCurrencyVM>;
};

const errorText = (error: unknown) =>
  error instanceof Error && error.message ? error.message : FAMILY_CURRENCY_COPY.failed;

/** "a class is active and a bill is unpaid" (shared with mobile). */
export const blockedSentence = familyCurrencyBlockedSentence;

/**
 * ADR-035 phase 3: the currency the family is quoted, billed and charged in.
 * A guardian can change it while nothing is priced in the old one; otherwise
 * the academy can. Credit already held in another currency stays there.
 */
export function FamilyCurrencyCard({
  api,
  familyId,
  onChanged,
}: {
  api: FamilyCurrencyApi;
  familyId: string;
  /** Reloads the rest of Billing after a change. */
  onChanged: () => void;
}) {
  const [state, setState] = React.useState<FamilyBillingCurrencyVM | null>(null);
  const [choice, setChoice] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const selectId = React.useId();

  React.useEffect(() => {
    let live = true;
    api
      .billingCurrency(familyId)
      .then((next) => {
        if (!live) return;
        setState(next);
        setChoice(next.currency);
      })
      .catch(() => live && setState(null));
    return () => {
      live = false;
    };
  }, [api, familyId]);

  // Nothing to choose from: only the academy currency is enabled. A family waiting for
  // another one can still settle for it (ADR-043 §3).
  if (!state || (state.options.length < 2 && !state.waitingFor)) return null;
  const blocked = state.blockedBy.length > 0;
  // ADR-035: a regional currency needs a saved card from a country that uses it.
  const needsCard = state.cardRequired.includes(choice);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.setBillingCurrency(familyId, { currency: choice });
      setState(next);
      onChanged();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={BILLING_CARD}>
      <CardHeader>
        <CardTitle className="text-base">{FAMILY_CURRENCY_COPY.title}</CardTitle>
        <CardDescription>
          {state.waitingFor ? (
            FAMILY_CURRENCY_COPY.waiting(state.waitingFor.currency)
          ) : (
            <>
              Prices, bills, credit and card payments are in {state.currency} (
              {currencyDisplayName(state.currency)}). Credit you hold in another currency
              stays in that currency until it is used or refunded.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {blocked ? (
          <p className="text-sm text-muted-foreground">
            {FAMILY_CURRENCY_COPY.blocked(state.blockedBy)}
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={selectId}>Currency</Label>
              <select
                id={selectId}
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
                disabled={busy}
                className="h-9 rounded-md border bg-background px-3 text-sm"
              >
                {state.options.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency} · {currencyDisplayName(currency)}
                  </option>
                ))}
              </select>
            </div>
            <Button
              onClick={() => void save()}
              disabled={
                busy || (choice === state.currency && !state.waitingFor) || needsCard
              }
            >
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {FAMILY_CURRENCY_COPY.switchTo(choice)}
            </Button>
          </div>
        )}
        {!blocked && needsCard ? (
          <p className="text-sm text-muted-foreground">
            {FAMILY_CURRENCY_COPY.cardRequired(choice)}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
