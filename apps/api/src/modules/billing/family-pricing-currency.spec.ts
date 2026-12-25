import { BadRequestException } from '@nestjs/common';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';
import { assertFamilyPricingCurrency } from './family-currency';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  evaluateApiBooleanFlag: jest.fn(),
}));

describe('assertFamilyPricingCurrency (ADR-035 phase 3b)', () => {
  const flag = jest.mocked(evaluateApiBooleanFlag);
  const now = new Date('2027-01-12T00:00:00Z');
  const db = (settings: Array<{ currency: string; enabled: boolean }>) => ({
    orgBillingSetting: { findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }) },
    familyCurrencySetting: {
      findMany: jest
        .fn()
        .mockResolvedValue(settings.map((row) => ({ ...row, roundingStepMinor: null }))),
    },
  });

  beforeEach(() => flag.mockReset());

  it('always accepts the academy currency', async () => {
    flag.mockResolvedValue(false);
    await expect(
      assertFamilyPricingCurrency(db([]) as never, 'org-1', 'USD', now),
    ).resolves.toBeUndefined();
    await expect(
      assertFamilyPricingCurrency(db([]) as never, 'org-1', 'USD', now, {
        academyOnly: true,
      }),
    ).resolves.toBeUndefined();
  });

  it('accepts an enabled family currency while the flag is on', async () => {
    flag.mockResolvedValue(true);
    await expect(
      assertFamilyPricingCurrency(
        db([{ currency: 'AUD', enabled: true }]) as never,
        'org-1',
        'AUD',
        now,
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses a currency that is off, not enabled, or set on a tutor override', async () => {
    flag.mockResolvedValue(false);
    const enabled = db([{ currency: 'AUD', enabled: true }]) as never;
    await expect(
      assertFamilyPricingCurrency(enabled, 'org-1', 'AUD', now),
    ).rejects.toThrow(BadRequestException);
    flag.mockResolvedValue(true);
    await expect(
      assertFamilyPricingCurrency(
        db([{ currency: 'AUD', enabled: false }]) as never,
        'org-1',
        'AUD',
        now,
      ),
    ).rejects.toThrow('enable AUD for families first');
    await expect(
      assertFamilyPricingCurrency(db([]) as never, 'org-1', 'GBP', now),
    ).rejects.toThrow(BadRequestException);
    await expect(
      assertFamilyPricingCurrency(enabled, 'org-1', 'AUD', now, { academyOnly: true }),
    ).rejects.toThrow('Set tutor pricing in USD.');
  });
});
