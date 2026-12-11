import { adaptivePricingEnabled } from './adaptive-pricing';

describe('adaptivePricingEnabled', () => {
  it('reads the latest settings already in effect, and is off without any', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ adaptivePricing: true })
      .mockResolvedValueOnce(null);
    const prisma = { orgBillingSetting: { findFirst } };

    await expect(
      adaptivePricingEnabled(prisma as never, 'org-1', new Date('2026-12-10T15:00:00Z')),
    ).resolves.toBe(true);
    await expect(adaptivePricingEnabled(prisma as never, 'org-1')).resolves.toBe(false);
    expect(findFirst.mock.calls[0]![0]).toEqual({
      where: { orgId: 'org-1', effectiveFrom: { lte: new Date('2026-12-10T00:00:00Z') } },
      orderBy: { effectiveFrom: 'desc' },
      select: { adaptivePricing: true },
    });
  });
});
