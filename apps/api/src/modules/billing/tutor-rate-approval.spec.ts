import {
  approvePendingTutorRate,
  approveTutorRateWithAudit,
  declineTutorRateWithAudit,
} from './tutor-rate-approval';
import { notifyTutorRateDecided } from './tutor-rate-notices';
import { fakeBillingAuditWriter } from '../../../test/billing-audit';

jest.mock('./tutor-rate-notices');

beforeEach(() => jest.clearAllMocks());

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
        declinedAt: null,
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
        tutoringClassOffering: { findFirst: jest.fn().mockResolvedValue(null) },
        auditEvent: fakeBillingAuditWriter(create),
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
      expect(jest.mocked(notifyTutorRateDecided).mock.calls).toEqual(
        count ? [[tx, input.orgId, input.settingId, 'approved']] : [],
      );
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

describe('declineTutorRateWithAudit', () => {
  const decline = { ...input, staffActorId: 'staff-a', requestSource: 'staff-web' };
  const setup = (count: number, found: { id: string } | null = null) => {
    const tx = {
      tutoringPricingSetting: {
        updateMany: jest.fn().mockResolvedValue({ count }),
        findFirst: jest.fn().mockResolvedValue(found),
      },
      auditEvent: fakeBillingAuditWriter(jest.fn()),
    };
    const run = () =>
      declineTutorRateWithAudit(
        { $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) } as never,
        { ...decline, reason: ' Too high ', declinedAt: input.approvedAt },
      );
    return { tx, run };
  };

  it('declines only a waiting rate, records why and tells the tutor', async () => {
    const { tx, run } = setup(1);
    await expect(run()).resolves.toEqual({ status: 'declined' });
    expect(tx.tutoringPricingSetting.updateMany).toHaveBeenCalledWith({
      where: {
        orgId: input.orgId,
        id: input.settingId,
        kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
        approvedAt: null,
        declinedAt: null,
      },
      data: { declinedAt: input.approvedAt, declineReason: 'Too high' },
    });
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'tutor_rate_declined',
        actorId: 'staff-a',
        reason: 'Too high',
      }),
    });
    expect(notifyTutorRateDecided).toHaveBeenCalledWith(
      tx,
      input.orgId,
      input.settingId,
      'declined',
    );
  });

  it.each([
    [{ id: input.settingId }, 'already approved or declined'],
    [null, 'was not found'],
  ])('refuses a rate that is not waiting (%p)', async (found, message) => {
    const { tx, run } = setup(0, found);
    await expect(run()).rejects.toThrow(message);
    expect(tx.auditEvent.recorded).not.toHaveBeenCalled();
    expect(notifyTutorRateDecided).not.toHaveBeenCalled();
  });
});
