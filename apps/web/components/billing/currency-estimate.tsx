'use client';

import * as React from 'react';
import type { FxRatesResponse, FxRatesVM } from '@iconicedu/shared-types';
import { convertMinor, currencyMinorDigits, minorToMajor } from '@iconicedu/utils';
import { cn } from '@iconicedu/ui-web/lib/utils';

/**
 * Currency estimates (option A of plan/discovery-multi-currency-1.md).
 *
 * Every real amount stays in the organization's billing currency. When the
 * signed-in person has picked a preferred currency, these components add a
 * muted "≈ AUD 68.23" beside an amount, using the daily rates the API caches.
 * Nothing here is stored, charged or paid.
 */

type LoadRates = (base: string) => Promise<FxRatesVM | null>;

type CurrencyEstimateContextValue = {
  preferredCurrency: string | null;
  loadRates: LoadRates;
};

const CurrencyEstimateContext = React.createContext<CurrencyEstimateContextValue | null>(
  null,
);

export function CurrencyEstimateProvider({
  enabled,
  preferredCurrency,
  loadRates,
  children,
}: {
  enabled: boolean;
  preferredCurrency: string | null | undefined;
  /** Fetches `GET /fx/rates/:base` through the API client. */
  loadRates: LoadRates;
  children: React.ReactNode;
}) {
  const cache = React.useRef(new Map<string, Promise<FxRatesVM | null>>());
  const loadRef = React.useRef(loadRates);
  loadRef.current = loadRates;

  const cachedLoad = React.useCallback<LoadRates>((base) => {
    const key = base.toUpperCase();
    let pending = cache.current.get(key);
    if (!pending) {
      pending = loadRef.current(key).catch(() => {
        // A failed load is forgotten so a later render can try again.
        cache.current.delete(key);
        return null;
      });
      cache.current.set(key, pending);
    }
    return pending;
  }, []);

  const value = React.useMemo<CurrencyEstimateContextValue | null>(
    () =>
      enabled && preferredCurrency
        ? { preferredCurrency: preferredCurrency.toUpperCase(), loadRates: cachedLoad }
        : null,
    [enabled, preferredCurrency, cachedLoad],
  );

  return (
    <CurrencyEstimateContext.Provider value={value}>
      {children}
    </CurrencyEstimateContext.Provider>
  );
}

/** Builds the provider's loader from an API client. */
export function fxRatesLoader(
  api: { get<T>(path: string, params?: Record<string, string>): Promise<T> },
  /** The signed-in person's org: its manual rates fill in when the feed is unavailable. */
  orgId?: string | null,
): LoadRates {
  return async (base) => {
    const response = await api.get<FxRatesResponse>(
      `/fx/rates/${encodeURIComponent(base)}`,
      orgId ? { orgId } : undefined,
    );
    return response?.rates ?? null;
  };
}

/** The rates from `currency` to the person's preferred currency, or null when no estimate applies. */
function useEstimateRates(currency: string | null | undefined) {
  const context = React.useContext(CurrencyEstimateContext);
  const base = currency?.toUpperCase() ?? null;
  const target = context?.preferredCurrency ?? null;
  const applies = Boolean(context && base && target && base !== target);
  const [rates, setRates] = React.useState<FxRatesVM | null>(null);

  React.useEffect(() => {
    if (!applies || !context || !base) {
      setRates(null);
      return;
    }
    let cancelled = false;
    void context.loadRates(base).then((loaded) => {
      if (!cancelled) setRates(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [applies, base, context]);

  if (!applies || !target || !rates) return null;
  const rate = rates.rates[target];
  if (typeof rate !== 'number') return null;
  // A rate the organization set by hand carries its own date and no feed credit.
  const manualAt = rates.manual?.[target] ?? null;
  return {
    rates,
    rate,
    target,
    manual: manualAt !== null,
    asOf: manualAt ?? rates.ratesAsOf,
  };
}

/** "1,234.56" in the reader's locale, with the target currency's minor digits. */
function formatEstimate(amountMinor: number, currency: string) {
  const digits = currencyMinorDigits(currency);
  return minorToMajor(amountMinor, currency).toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function ratesDate(ratesAsOf: string) {
  const date = new Date(ratesAsOf);
  return Number.isNaN(date.getTime())
    ? ratesAsOf
    : date.toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
}

/**
 * A muted "≈ AUD 68.23" for an amount in the organization's currency. Renders
 * nothing when estimates are off, no preferred currency is set, it matches the
 * amount's currency, or no fresh rate is available.
 */
export function MoneyEstimate({
  amountMinor,
  currency,
  className,
}: {
  amountMinor: number;
  currency: string | null | undefined;
  className?: string;
}) {
  const estimate = useEstimateRates(currency);
  if (!estimate || !currency) return null;
  const converted = convertMinor(amountMinor, currency, estimate.target, estimate.rate);
  if (converted === null) return null;

  return (
    <span
      className={cn('text-muted-foreground text-xs font-normal tabular-nums', className)}
      title={`Estimate at ${estimate.manual ? 'a rate your organization set on' : 'the rate on'} ${ratesDate(estimate.asOf)}. You pay in ${currency.toUpperCase()}.`}
      data-testid="money-estimate"
    >
      ≈ {estimate.target} {formatEstimate(converted, estimate.target)}
    </span>
  );
}

/** A footnote for a screen that shows estimates: the rate date and the source's attribution. */
export function CurrencyEstimateNote({
  currency,
  className,
}: {
  currency: string | null | undefined;
  className?: string;
}) {
  const estimate = useEstimateRates(currency);
  if (!estimate || !currency) return null;

  return (
    <p className={cn('text-muted-foreground text-xs', className)}>
      ≈ amounts are estimates in {estimate.target} at{' '}
      {estimate.manual ? 'a rate your organization set on' : 'the rate on'}{' '}
      {ratesDate(estimate.asOf)}. You&apos;re charged and paid in {currency.toUpperCase()}
      .
      {!estimate.manual && estimate.rates.attributionUrl ? (
        <>
          {' '}
          <a
            href={estimate.rates.attributionUrl}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            Rates By Exchange Rate API
          </a>
        </>
      ) : null}
    </p>
  );
}
