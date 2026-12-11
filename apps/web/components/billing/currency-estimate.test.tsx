import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FxRatesVM } from '@iconicedu/shared-types';
import {
  CurrencyEstimateNote,
  CurrencyEstimateProvider,
  MoneyEstimate,
} from './currency-estimate';

const usdRates: FxRatesVM = {
  base: 'USD',
  rates: { AUD: 1.516208, JPY: 155.2 },
  ratesAsOf: '2026-12-09T00:02:31.000Z',
  source: 'ExchangeRate-API',
  attributionUrl: 'https://www.exchangerate-api.com',
};

function renderWith(
  ui: React.ReactNode,
  {
    enabled = true,
    preferredCurrency = 'AUD' as string | null,
    loadRates = vi.fn(async () => usdRates),
  } = {},
) {
  render(
    <CurrencyEstimateProvider
      enabled={enabled}
      preferredCurrency={preferredCurrency}
      loadRates={loadRates}
    >
      {ui}
    </CurrencyEstimateProvider>,
  );
  return { loadRates };
}

describe('MoneyEstimate', () => {
  it('shows the amount converted into the preferred currency', async () => {
    const { loadRates } = renderWith(
      <>
        <MoneyEstimate amountMinor={4500} currency="USD" />
        <MoneyEstimate amountMinor={1000} currency="usd" />
      </>,
    );

    expect(await screen.findByText('≈ AUD 68.23')).toBeInTheDocument();
    expect(screen.getByText('≈ AUD 15.16')).toBeInTheDocument();
    // Both amounts share one load for the base currency.
    expect(loadRates).toHaveBeenCalledTimes(1);
    expect(loadRates).toHaveBeenCalledWith('USD');
  });

  it('uses the target currency minor units', async () => {
    renderWith(<MoneyEstimate amountMinor={4500} currency="USD" />, {
      preferredCurrency: 'JPY',
    });

    expect(await screen.findByText('≈ JPY 6,984')).toBeInTheDocument();
  });

  it.each([
    ['estimates are off', { enabled: false }],
    ['no preferred currency is set', { preferredCurrency: null }],
    ['the preferred currency is the billing currency', { preferredCurrency: 'USD' }],
  ])('renders nothing when %s', async (_label, options) => {
    const { loadRates } = renderWith(
      <MoneyEstimate amountMinor={4500} currency="USD" />,
      options,
    );

    await waitFor(() => expect(screen.queryByTestId('money-estimate')).toBeNull());
    expect(loadRates).not.toHaveBeenCalled();
  });

  it('renders nothing when rates are unavailable or the currency is missing', async () => {
    const { loadRates } = renderWith(
      <MoneyEstimate amountMinor={4500} currency="USD" />,
      {
        preferredCurrency: 'LKR',
        loadRates: vi.fn(async () => usdRates),
      },
    );
    await waitFor(() => expect(loadRates).toHaveBeenCalled());
    expect(screen.queryByTestId('money-estimate')).toBeNull();
  });

  it('renders nothing outside a provider', () => {
    render(<MoneyEstimate amountMinor={4500} currency="USD" />);
    expect(screen.queryByTestId('money-estimate')).toBeNull();
  });
});

describe('CurrencyEstimateNote', () => {
  it('explains the estimate and credits the rate source', async () => {
    renderWith(<CurrencyEstimateNote currency="USD" />);

    expect(await screen.findByText(/estimates in AUD/)).toHaveTextContent(
      'charged and paid in USD',
    );
    expect(
      screen.getByRole('link', { name: 'Rates By Exchange Rate API' }),
    ).toHaveAttribute('href', 'https://www.exchangerate-api.com');
  });
});

describe('manual rates', () => {
  it('credits the organization instead of the rates service', async () => {
    renderWith(
      <>
        <MoneyEstimate amountMinor={4500} currency="USD" />
        <CurrencyEstimateNote currency="USD" />
      </>,
      {
        preferredCurrency: 'LKR',
        loadRates: vi.fn(async () => ({
          ...usdRates,
          rates: { ...usdRates.rates, LKR: 300 },
          manual: { LKR: '2026-12-05T10:00:00.000Z' },
        })),
      },
    );

    expect(await screen.findByText('≈ LKR 13,500.00')).toBeInTheDocument();
    expect(screen.getByText(/a rate your organization set on/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Rates By Exchange Rate API' })).toBeNull();
  });
});
