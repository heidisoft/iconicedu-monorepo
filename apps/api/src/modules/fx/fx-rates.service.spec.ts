import { BadRequestException } from '@nestjs/common';
import { FxRatesService, parseFeed } from './fx-rates.service';

type Row = {
  baseCurrency: string;
  rates: Record<string, number>;
  source: string;
  ratesAsOf: Date;
  fetchedAt: Date;
};

function fakePrisma(initial?: Row) {
  let row: Row | undefined = initial;
  return {
    get row() {
      return row;
    },
    fxRate: {
      findUnique: jest.fn(async () => row ?? null),
      upsert: jest.fn(async ({ create }: { create: Row }) => {
        row = { ...create };
        return row;
      }),
    },
  };
}

const feed = (overrides: Record<string, unknown> = {}) => ({
  result: 'success',
  base_code: 'USD',
  time_last_update_unix: Date.parse('2026-12-10T00:02:32Z') / 1000,
  rates: { USD: 1, AUD: 1.516208, LKR: 332.857239, junk: 'x', BAD: -1 },
  ...overrides,
});

const NOW = new Date('2026-12-10T08:00:00Z');

describe('parseFeed', () => {
  it('keeps only positive rates for currency codes', () => {
    expect(parseFeed('USD', feed())).toEqual({
      rates: { USD: 1, AUD: 1.516208, LKR: 332.857239 },
      ratesAsOf: new Date('2026-12-10T00:02:32Z'),
    });
  });

  it('rejects an error, another base or an empty answer', () => {
    expect(parseFeed('USD', feed({ result: 'error' }))).toBeNull();
    expect(parseFeed('USD', feed({ base_code: 'EUR' }))).toBeNull();
    expect(parseFeed('USD', feed({ rates: {} }))).toBeNull();
    expect(parseFeed('USD', null)).toBeNull();
  });
});

describe('FxRatesService', () => {
  it('fetches and caches rates the first time a base is asked for', async () => {
    const prisma = fakePrisma();
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => feed() }));
    const service = new FxRatesService(prisma as never, fetchImpl);

    const rates = await service.ratesFor('usd', NOW);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://open.er-api.com/v6/latest/USD',
      expect.anything(),
    );
    expect(rates).toEqual({
      base: 'USD',
      rates: { USD: 1, AUD: 1.516208, LKR: 332.857239 },
      ratesAsOf: '2026-12-10T00:02:32.000Z',
      source: 'ExchangeRate-API',
      attributionUrl: 'https://www.exchangerate-api.com',
    });
  });

  it('serves cached rates without fetching while they are fresh', async () => {
    const prisma = fakePrisma({
      baseCurrency: 'USD',
      rates: { AUD: 1.5 },
      source: 'ExchangeRate-API',
      ratesAsOf: new Date('2026-12-10T00:00:00Z'),
      fetchedAt: new Date('2026-12-10T06:00:00Z'),
    });
    const fetchImpl = jest.fn();
    const service = new FxRatesService(prisma as never, fetchImpl);

    expect((await service.ratesFor('USD', NOW))?.rates).toEqual({ AUD: 1.5 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps the cached rates when a refresh fails', async () => {
    const prisma = fakePrisma({
      baseCurrency: 'USD',
      rates: { AUD: 1.5 },
      source: 'ExchangeRate-API',
      ratesAsOf: new Date('2026-12-09T00:00:00Z'),
      fetchedAt: new Date('2026-12-09T00:00:00Z'),
    });
    const fetchImpl = jest.fn(async () => {
      throw new Error('offline');
    });
    const service = new FxRatesService(prisma as never, fetchImpl);

    expect((await service.ratesFor('USD', NOW))?.rates).toEqual({ AUD: 1.5 });
    expect(prisma.fxRate.upsert).not.toHaveBeenCalled();
  });

  it('shows no rates once the only ones it has are days old', async () => {
    const prisma = fakePrisma({
      baseCurrency: 'USD',
      rates: { AUD: 1.5 },
      source: 'ExchangeRate-API',
      ratesAsOf: new Date('2026-12-01T00:00:00Z'),
      fetchedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const fetchImpl = jest.fn(async () => ({ ok: false, json: async () => ({}) }));
    const service = new FxRatesService(prisma as never, fetchImpl);

    expect(await service.ratesFor('USD', NOW)).toBeNull();
  });

  it('refuses anything that is not a currency code', async () => {
    const service = new FxRatesService(fakePrisma() as never, jest.fn());
    await expect(service.ratesFor('../../etc', NOW)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('FxRatesService manual rates', () => {
  const ORG = 'org-1';
  const manualRow = (
    quote: string,
    rate: number,
    updatedAt = '2026-12-05T10:00:00Z',
  ) => ({
    orgId: ORG,
    baseCurrency: 'USD',
    quoteCurrency: quote,
    rate: { toString: () => String(rate), valueOf: () => rate },
    updatedByAccountId: 'account-1',
    updatedAt: new Date(updatedAt),
  });

  function withManual(rows: ReturnType<typeof manualRow>[], cached?: Row) {
    const prisma = fakePrisma(cached);
    return Object.assign(prisma, {
      orgFxRate: {
        findMany: jest.fn(async () => rows),
        upsert: jest.fn(async () => undefined),
        deleteMany: jest.fn(async () => ({ count: rows.length ? 1 : 0 })),
      },
      orgBillingSetting: {
        findFirst: jest.fn(async () => ({ currency: 'USD' })),
      },
    });
  }
  const down = jest.fn(async () => ({ ok: false, json: async () => ({}) }));

  it('uses the organization rates when the feed is unavailable', async () => {
    const prisma = withManual([
      manualRow('LKR', 300),
      manualRow('AUD', 1.5, '2026-12-08T10:00:00Z'),
    ]);
    const service = new FxRatesService(prisma as never, down);

    await expect(service.ratesFor('USD', NOW, ORG)).resolves.toEqual({
      base: 'USD',
      rates: { LKR: 300, AUD: 1.5 },
      ratesAsOf: '2026-12-08T10:00:00.000Z',
      source: 'Organization',
      attributionUrl: null,
      manual: {
        LKR: '2026-12-05T10:00:00.000Z',
        AUD: '2026-12-08T10:00:00.000Z',
      },
    });
  });

  it('prefers the feed and fills in only currencies the feed does not quote', async () => {
    const prisma = withManual([manualRow('AUD', 9), manualRow('XAF', 600)]);
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => feed() }));
    const service = new FxRatesService(prisma as never, fetchImpl);

    const rates = await service.ratesFor('USD', NOW, ORG);

    expect(rates?.rates.AUD).toBe(1.516208);
    expect(rates?.rates.XAF).toBe(600);
    expect(rates?.manual).toEqual({ XAF: '2026-12-05T10:00:00.000Z' });
    expect(rates?.source).toBe('ExchangeRate-API');
  });

  it('ignores manual rates without an organization', async () => {
    const prisma = withManual([manualRow('LKR', 300)]);
    const service = new FxRatesService(prisma as never, down);

    await expect(service.ratesFor('USD', NOW)).resolves.toBeNull();
    expect(prisma.orgFxRate.findMany).not.toHaveBeenCalled();
  });

  it('lists manual rates beside the feed rate', async () => {
    const prisma = withManual([manualRow('LKR', 300)]);
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => feed() }));
    const service = new FxRatesService(prisma as never, fetchImpl);

    await expect(service.listManual(ORG, NOW)).resolves.toEqual({
      base: 'USD',
      feedAvailable: true,
      feedRatesAsOf: '2026-12-10T00:02:32.000Z',
      rates: [
        {
          quote: 'LKR',
          rate: 300,
          updatedAt: '2026-12-05T10:00:00.000Z',
          feedRate: 332.857239,
        },
      ],
    });
  });

  it('sets a rate against the billing currency and refuses bad input', async () => {
    const prisma = withManual([]);
    const service = new FxRatesService(prisma as never, down);

    await service.setManual(ORG, 'account-1', 'lkr', 301.5, NOW);
    expect(prisma.orgFxRate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          orgId: ORG,
          baseCurrency: 'USD',
          quoteCurrency: 'LKR',
          rate: 301.5,
          updatedByAccountId: 'account-1',
        }),
      }),
    );

    await expect(
      service.setManual(ORG, 'account-1', 'USD', 1, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.setManual(ORG, 'account-1', 'ZZZ', 1, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.setManual(ORG, 'account-1', 'LKR', 0, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('needs billing settings before a manual rate can be set', async () => {
    const prisma = withManual([]);
    prisma.orgBillingSetting.findFirst.mockResolvedValueOnce(null as never);
    const service = new FxRatesService(prisma as never, down);

    await expect(
      service.setManual(ORG, 'account-1', 'LKR', 300, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
