import { assertTutorRateWithinBounds } from './tutor-rate-bounds';

describe('assertTutorRateWithinBounds', () => {
  const rate = {
    orgId: 'org-a',
    currency: 'USD',
    effectiveFrom: new Date('2027-01-01'),
    amount: 4000,
  };

  it.each([4000, 5000])('accepts inclusive bounds at %i', async (amount) => {
    const findFirst = jest.fn().mockResolvedValue({ minimum: 4000, maximum: 5000 });
    await expect(
      assertTutorRateWithinBounds({ findFirst }, { ...rate, amount }),
    ).resolves.toMatchObject({ minimum: 4000, maximum: 5000 });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId: rate.orgId,
          currency: rate.currency,
          effectiveFrom: { lte: rate.effectiveFrom },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
    );
  });

  it.each([3999, 5001])(
    'rejects amounts outside the effective bounds at %i',
    async (amount) => {
      const findFirst = jest.fn().mockResolvedValue({ minimum: 4000, maximum: 5000 });
      await expect(
        assertTutorRateWithinBounds({ findFirst }, { ...rate, amount }),
      ).rejects.toThrow('outside the configured bounds');
    },
  );
});
