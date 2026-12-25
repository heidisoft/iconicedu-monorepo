import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  BillingAdjustmentsService,
  currentAndScheduled,
} from './billing-adjustments.service';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn().mockResolvedValue('staff-1'),
}));
jest.mock('@iconicedu/api/modules/audit/billing-audit', () => ({
  recordBillingAudit: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./card-fee', () => ({ cardFeeFlagOn: jest.fn() }));
const { cardFeeFlagOn } = jest.requireMock('./card-fee') as { cardFeeFlagOn: jest.Mock };
const { recordBillingAudit } = jest.requireMock(
  '@iconicedu/api/modules/audit/billing-audit',
) as { recordBillingAudit: jest.Mock };

describe('currentAndScheduled (TASK-027 settings screen)', () => {
  it('keeps the row in effect today and later scheduled rows for each key', () => {
    const rows = [
      { key: 'a', effectiveFrom: '2026-10-01' },
      { key: 'a', effectiveFrom: '2026-12-01' },
      { key: 'a', effectiveFrom: '2027-01-01' },
      { key: 'b', effectiveFrom: '2027-02-01' },
    ];
    expect(currentAndScheduled(rows, (row) => row.key, '2026-12-07')).toEqual([
      { key: 'a', effectiveFrom: '2027-01-01', current: false },
      { key: 'a', effectiveFrom: '2026-12-01', current: true },
      { key: 'b', effectiveFrom: '2027-02-01', current: false },
    ]);
  });
});

describe('publishCardFee (ADR-035)', () => {
  const create = jest.fn().mockResolvedValue({ id: 'fee-1' });
  const tx = { familyCardFeeSetting: { create } };
  const prisma = {
    $transaction: jest.fn((run: (inner: unknown) => unknown) => run(tx)),
  } as unknown as PrismaService;
  const service = new BillingAdjustmentsService(prisma);
  const input = {
    currency: 'usd',
    enabled: true,
    rateBasisPoints: 290,
    fixedMinor: 30,
    effectiveFrom: '2027-01-01',
    reason: 'Pass on card costs',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    cardFeeFlagOn.mockResolvedValue(true);
  });

  it('records a dated setting in the currency and audits it', async () => {
    await service.publishCardFee('auth', 'org-1', input);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orgId: 'org-1',
          currency: 'USD',
          enabled: true,
          rateBasisPoints: 290,
          fixedMinor: 30n,
          createdByAccountId: 'staff-1',
        }),
      }),
    );
    expect(recordBillingAudit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'card_fee_published', targetId: 'fee-1' }),
    );
  });

  it('is refused while enable-family-card-fee is off', async () => {
    cardFeeFlagOn.mockResolvedValue(false);
    await expect(service.publishCardFee('auth', 'org-1', input)).rejects.toThrow(
      ForbiddenException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a rate above 10%, and an enabled fee of nothing', async () => {
    await expect(
      service.publishCardFee('auth', 'org-1', { ...input, rateBasisPoints: 1001 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.publishCardFee('auth', 'org-1', {
        ...input,
        rateBasisPoints: 0,
        fixedMinor: 0,
      }),
    ).rejects.toThrow(/rate or a fixed amount/);
    await expect(
      service.publishCardFee('auth', 'org-1', {
        ...input,
        enabled: false,
        rateBasisPoints: 0,
        fixedMinor: 0,
      }),
    ).resolves.toBeDefined();
  });
});
