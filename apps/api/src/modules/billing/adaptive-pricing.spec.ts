import { adaptivePricingEnabled } from './adaptive-pricing';

describe('adaptivePricingEnabled', () => {
  it('reads the latest settings already in effect, and is off without any', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ adaptivePricing: true, currency: 'USD' })
      .mockResolvedValueOnce(null);
    const prisma = { orgBillingSetting: { findFirst } };

    await expect(
      adaptivePricingEnabled(prisma as never, 'org-1', new Date('2026-12-10T15:00:00Z')),
    ).resolves.toBe(true);
    await expect(adaptivePricingEnabled(prisma as never, 'org-1')).resolves.toBe(false);
    expect(findFirst.mock.calls[0]![0]).toEqual({
      where: { orgId: 'org-1', effectiveFrom: { lte: new Date('2026-12-10T00:00:00Z') } },
      orderBy: { effectiveFrom: 'desc' },
      select: { adaptivePricing: true, currency: true },
    });
  });

  it('is off for a checkout in a currency other than the academy one (ADR-035)', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValue({ adaptivePricing: true, currency: 'USD' });
    const prisma = { orgBillingSetting: { findFirst } };
    const now = new Date('2026-12-10T15:00:00Z');

    await expect(
      adaptivePricingEnabled(prisma as never, 'org-1', now, 'LKR'),
    ).resolves.toBe(false);
    await expect(
      adaptivePricingEnabled(prisma as never, 'org-1', now, 'usd'),
    ).resolves.toBe(true);
  });
});
