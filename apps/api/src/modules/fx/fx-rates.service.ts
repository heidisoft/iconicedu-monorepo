import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { FxRatesVM, OrgManualFxRatesResponse } from '@iconicedu/shared-types';
import { isCurrencyCode } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

/**
 * ExchangeRate-API's open endpoint: free, no key, updated once a day, and it
 * asks for a "Rates By Exchange Rate API" credit wherever the rates are shown.
 */
export const FX_RATES_SOURCE = 'ExchangeRate-API';
export const FX_RATES_ATTRIBUTION_URL = 'https://www.exchangerate-api.com';
/** The `source` of rates that come only from an organization's manual rates. */
export const MANUAL_FX_SOURCE = 'Organization';
const FEED_URL = (base: string) =>
  `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`;

/** Refetch a base once its cached rates are this old. The feed updates daily. */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** Do not show rates older than this; estimates are better hidden than stale. */
const STALE_AFTER_MS = 4 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5_000;

type FeedResponse = {
  result?: string;
  base_code?: string;
  time_last_update_unix?: number;
  rates?: Record<string, unknown>;
};

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

/** Parses the feed's answer into clean rates; null when it is unusable. */
function normalizeCode(input: string) {
  const code = input.trim().toUpperCase();
  if (!isCurrencyCode(code)) throw new BadRequestException('Unknown currency');
  return code;
}

export function parseFeed(
  base: string,
  body: unknown,
): { rates: Record<string, number>; ratesAsOf: Date } | null {
  const feed = body as FeedResponse;
  if (!feed || feed.result !== 'success' || feed.base_code !== base) return null;
  if (!Number.isFinite(feed.time_last_update_unix) || !feed.rates) return null;
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(feed.rates)) {
    if (
      /^[A-Z]{3}$/.test(code) &&
      typeof value === 'number' &&
      value > 0 &&
      Number.isFinite(value)
    ) {
      rates[code] = value;
    }
  }
  if (!Object.keys(rates).length) return null;
  return { rates, ratesAsOf: new Date(feed.time_last_update_unix! * 1000) };
}

/**
 * Indicative daily exchange rates for "≈" estimates beside real amounts
 * (plan/discovery-multi-currency-1.md, option A). Rates are cached per base
 * currency in `fx_rates` and refreshed on demand. They are never used to price,
 * charge, refund or pay anyone.
 */
@Injectable()
export class FxRatesService {
  private readonly logger = new Logger(FxRatesService.name);
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  /**
   * Rates for estimates. With an organization, its manual rates fill in for the
   * feed: every currency when the feed is unavailable, otherwise only the
   * currencies the feed does not quote. The feed wins where both have a rate.
   */
  async ratesFor(
    baseInput: string,
    now = new Date(),
    orgId?: string,
  ): Promise<FxRatesVM | null> {
    const base = normalizeCode(baseInput);
    const feed = await this.feedRatesFor(base, now);
    const manualRows = orgId
      ? await this.prisma.orgFxRate.findMany({ where: { orgId, baseCurrency: base } })
      : [];
    const manualOnly = manualRows.filter((row) => !feed?.rates[row.quoteCurrency]);
    if (!manualOnly.length) return feed;

    const manualRates = Object.fromEntries(
      manualOnly.map((row) => [row.quoteCurrency, Number(row.rate)]),
    );
    const manual = Object.fromEntries(
      manualOnly.map((row) => [row.quoteCurrency, row.updatedAt.toISOString()]),
    );
    if (feed) return { ...feed, rates: { ...manualRates, ...feed.rates }, manual };
    const latest = manualOnly.reduce(
      (newest, row) => (row.updatedAt > newest ? row.updatedAt : newest),
      manualOnly[0]!.updatedAt,
    );
    return {
      base,
      rates: manualRates,
      ratesAsOf: latest.toISOString(),
      source: MANUAL_FX_SOURCE,
      attributionUrl: null,
      manual,
    };
  }

  /** The organization's manual rates against its billing currency, beside the feed's. */
  async listManual(orgId: string, now = new Date()): Promise<OrgManualFxRatesResponse> {
    const base = await this.billingCurrency(orgId, now);
    if (!base)
      return { base: null, feedAvailable: false, feedRatesAsOf: null, rates: [] };
    const [feed, rows] = await Promise.all([
      this.feedRatesFor(base, now),
      this.prisma.orgFxRate.findMany({
        where: { orgId, baseCurrency: base },
        orderBy: { quoteCurrency: 'asc' },
      }),
    ]);
    return {
      base,
      feedAvailable: Boolean(feed),
      feedRatesAsOf: feed?.ratesAsOf ?? null,
      rates: rows.map((row) => ({
        quote: row.quoteCurrency,
        rate: Number(row.rate),
        updatedAt: row.updatedAt.toISOString(),
        feedRate: feed?.rates[row.quoteCurrency] ?? null,
      })),
    };
  }

  /** Sets (or replaces) a manual rate against the organization's billing currency. */
  async setManual(
    orgId: string,
    accountId: string,
    quoteInput: string,
    rate: number,
    now = new Date(),
  ) {
    const quote = normalizeCode(quoteInput);
    if (!Number.isFinite(rate) || rate <= 0 || rate >= 1e10)
      throw new BadRequestException('The rate must be a positive number.');
    const base = await this.billingCurrency(orgId, now);
    if (!base)
      throw new BadRequestException('Publish billing settings with a currency first.');
    if (quote === base)
      throw new BadRequestException(`${base} is already the billing currency.`);
    const data = { rate, updatedByAccountId: accountId, updatedAt: now };
    await this.prisma.orgFxRate.upsert({
      where: {
        orgId_baseCurrency_quoteCurrency: {
          orgId,
          baseCurrency: base,
          quoteCurrency: quote,
        },
      },
      create: { orgId, baseCurrency: base, quoteCurrency: quote, ...data },
      update: data,
    });
    return this.listManual(orgId, now);
  }

  async deleteManual(orgId: string, quoteInput: string, now = new Date()) {
    const quote = normalizeCode(quoteInput);
    const base = await this.billingCurrency(orgId, now);
    const { count } = base
      ? await this.prisma.orgFxRate.deleteMany({
          where: { orgId, baseCurrency: base, quoteCurrency: quote },
        })
      : { count: 0 };
    if (!count) throw new NotFoundException('No manual rate for that currency.');
    return this.listManual(orgId, now);
  }

  /** The currency of the latest billing settings already in effect. */
  private async billingCurrency(orgId: string, now: Date) {
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const setting = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: today } },
      orderBy: { effectiveFrom: 'desc' },
      select: { currency: true },
    });
    return setting?.currency ?? null;
  }

  /** Fresh rates from the public feed, through the cache; null when unavailable. */
  private async feedRatesFor(base: string, now: Date): Promise<FxRatesVM | null> {
    let cached = await this.prisma.fxRate.findUnique({ where: { baseCurrency: base } });
    if (!cached || now.getTime() - cached.fetchedAt.getTime() > MAX_AGE_MS) {
      await this.refresh(base);
      cached = await this.prisma.fxRate.findUnique({ where: { baseCurrency: base } });
    }
    if (!cached || now.getTime() - cached.ratesAsOf.getTime() > STALE_AFTER_MS)
      return null;
    return {
      base,
      rates: cached.rates as Record<string, number>,
      ratesAsOf: cached.ratesAsOf.toISOString(),
      source: cached.source,
      attributionUrl: FX_RATES_ATTRIBUTION_URL,
    };
  }

  /** One fetch per base at a time; a failure keeps the cached rates. */
  private refresh(base: string) {
    const running = this.inFlight.get(base);
    if (running) return running;
    const task = this.fetchAndStore(base).finally(() => this.inFlight.delete(base));
    this.inFlight.set(base, task);
    return task;
  }

  private async fetchAndStore(base: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(FEED_URL(base), {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('rates feed returned an error');
      const parsed = parseFeed(base, await response.json());
      if (!parsed) throw new Error('rates feed returned unusable data');
      const data = {
        rates: parsed.rates,
        source: FX_RATES_SOURCE,
        ratesAsOf: parsed.ratesAsOf,
        fetchedAt: new Date(),
      };
      await this.prisma.fxRate.upsert({
        where: { baseCurrency: base },
        create: { baseCurrency: base, ...data },
        update: data,
      });
    } catch (error) {
      this.logger.warn(`Could not refresh ${base} exchange rates: ${String(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
