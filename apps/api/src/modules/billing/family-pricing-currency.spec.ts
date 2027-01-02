import { BadRequestException } from '@nestjs/common';
import { assertFamilyPricingCurrency } from './family-currency';

describe('assertFamilyPricingCurrency (ADR-035 phase 3b)', () => {
  const now = new Date('2027-01-12T00:00:00Z');
  const db = (settings: Array<{ currency: string; enabled: boolean }>) =>
    ({
      orgBillingSetting: { findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }) },
      familyCurrencySetting: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            settings.map((row) => ({ ...row, roundingStepMinor: null })),
          ),
      },
    }) as never;

  it('always accepts the academy currency', async () => {
    await expect(
      assertFamilyPricingCurrency(db([]), 'org-1', 'USD', now),
    ).resolves.toBeUndefined();
  });

  it('accepts an enabled family currency', async () => {
    await expect(
      assertFamilyPricingCurrency(
        db([{ currency: 'AUD', enabled: true }]),
        'org-1',
        'AUD',
        now,
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses a currency that is switched off or was never enabled', async () => {
    await expect(
      assertFamilyPricingCurrency(
        db([{ currency: 'AUD', enabled: false }]),
        'org-1',
        'AUD',
        now,
      ),
    ).rejects.toThrow('enable AUD for families first');
    await expect(
      assertFamilyPricingCurrency(db([]), 'org-1', 'GBP', now),
    ).rejects.toThrow(BadRequestException);
  });
});
