/**
 * Indicative daily exchange rates for display estimates (plan/discovery-multi-currency-1.md,
 * option A). Never used to price, charge, refund or pay.
 */
export interface FxRatesVM {
  /** The currency the rates are quoted against, e.g. the org billing currency. */
  base: string;
  /** Units of each currency per one unit of `base`, e.g. { AUD: 1.52 }. */
  rates: Record<string, number>;
  /** When the source published these rates (ISO 8601). */
  ratesAsOf: string;
  /** Who published the rates, e.g. "ExchangeRate-API", or "Organization" for manual rates only. */
  source: string;
  /** Link the source asks to be credited with wherever rates are shown; null for manual rates only. */
  attributionUrl: string | null;
  /**
   * Currencies whose rate the organization set by hand, with when it was last
   * changed (ISO 8601). Used when the rates feed is unavailable or does not
   * quote that currency.
   */
  manual?: Record<string, string>;
}

/** One manual rate billing staff set, beside the feed's rate when there is one. */
export interface OrgManualFxRateVM {
  quote: string;
  /** Units of `quote` per one unit of the billing currency. */
  rate: number;
  updatedAt: string;
  /** The feed's current rate for the same currency, for comparison; null when unavailable. */
  feedRate: number | null;
}

/** `GET /fx/orgs/:orgId/manual-rates`. */
export interface OrgManualFxRatesResponse {
  /** The organization's current billing currency; null until billing settings exist. */
  base: string | null;
  /** Whether the rates feed is answering right now. */
  feedAvailable: boolean;
  feedRatesAsOf: string | null;
  rates: OrgManualFxRateVM[];
}

/** `GET /fx/rates/:base`; `rates` is null while no fresh rates are available. */
export interface FxRatesResponse {
  rates: FxRatesVM | null;
}
