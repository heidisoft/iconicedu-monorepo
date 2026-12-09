import {
  approvePendingTutorRate,
  approveTutorRateWithAudit,
} from './tutor-rate-approval';

const input = {
  orgId: 'org-a',
  settingId: 'rate-a',
  approvedAt: new Date('2026-12-05T13:00:00Z'),
};

describe('approvePendingTutorRate', () => {
  it('atomically restricts the update to a pending tutor rate in the acting tenant', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });

    await expect(approvePendingTutorRate({ updateMany }, input)).resolves.toBe(
      'approved',
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        orgId: input.orgId,
        id: input.settingId,
        kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
        approvedAt: null,
        createdAt: { lte: input.approvedAt },
      },
      data: { approvedAt: input.approvedAt },
    });
  });

  it('returns unchanged when a retry or another approver already won', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });

    await expect(approvePendingTutorRate({ updateMany }, input)).resolves.toBe(
      'unchanged',
    );
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid timestamp before accessing the database', async () => {
    const updateMany = jest.fn();

    await expect(
      approvePendingTutorRate({ updateMany }, { ...input, approvedAt: new Date(NaN) }),
    ).rejects.toThrow(RangeError);
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('approveTutorRateWithAudit', () => {
  it.each([1, 0])(
    'writes one audit entry only for a changed row (count %i)',
    async (count) => {
      const create = jest.fn();
      const tx = {
        tutoringPricingSetting: {
          updateMany: jest.fn().mockResolvedValue({ count }),
          findFirst: jest.fn().mockResolvedValue({
            orgId: input.orgId,
            currency: 'USD',
            amount: 4500,
            effectiveFrom: input.approvedAt,
          }),
        },
        tutoringRateBound: { findFirst: jest.fn().mockResolvedValue(null) },
        billingAuditEvent: { create },
      };
      const $transaction = jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
      );

      await approveTutorRateWithAudit(
        { $transaction },
        {
          ...input,
          staffActorId: 'staff-a',
          requestSource: 'staff-web',
          reason: ' Reviewed rate ',
        },
      );
      expect(create).toHaveBeenCalledTimes(count);
      if (count === 1) {
        expect(create).toHaveBeenCalledWith({
          data: {
            orgId: input.orgId,
            actorKind: 'staff',
            actorId: 'staff-a',
            action: 'tutor_rate_approved',
            targetId: input.settingId,
            reason: 'Reviewed rate',
            requestSource: 'staff-web',
            beforeValues: { approvedAt: null },
            afterValues: { approvedAt: input.approvedAt.toISOString() },
          },
        });
      }
    },
  );
});
