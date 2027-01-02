import { assertTutorRateWithinBounds } from './tutor-rate-bounds';

describe('assertTutorRateWithinBounds', () => {
  const rate = {
    orgId: 'org-a',
    subjectId: null,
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
          subjectId: null,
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

  it('uses subject bounds before the legacy organization fallback', async () => {
    const subjectBounds = { minimum: 2000, maximum: 8000 };
    const findFirst = jest.fn().mockResolvedValueOnce(subjectBounds);

    await expect(
      assertTutorRateWithinBounds(
        { findFirst },
        { ...rate, subjectId: 'math', amount: 7500 },
      ),
    ).resolves.toBe(subjectBounds);
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ subjectId: 'math' }),
      }),
    );
  });

  it('falls back to organization bounds until a subject range is published', async () => {
    const organizationBounds = { minimum: 3000, maximum: 6000 };
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(organizationBounds);

    await expect(
      assertTutorRateWithinBounds(
        { findFirst },
        { ...rate, subjectId: 'math', amount: 5000 },
      ),
    ).resolves.toBe(organizationBounds);
    expect(findFirst.mock.calls.map(([input]) => input.where.subjectId)).toEqual([
      'math',
      null,
    ]);
  });
});
