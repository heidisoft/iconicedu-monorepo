import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  BillingStaffService,
  DEFAULT_BILLING_ACCESS_REASON,
} from './billing-staff.service';

describe('BillingStaffService', () => {
  const tx = {
    $queryRaw: jest.fn(),
    orgBillingStaff: {
      createMany: jest.fn(),
      deleteMany: jest.fn(),
      findMany: jest.fn(),
    },
    billingAuditEvent: { create: jest.fn() },
  };
  const service = new BillingStaffService({
    ...tx,
    $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
  } as unknown as PrismaService);

  beforeEach(() => jest.resetAllMocks());

  it('lists grants only for an organization owner and scopes the lookup to that org', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.list('auth-a', 'org-a')).rejects.toThrow(
      'Organization owner permission required',
    );
    expect(tx.orgBillingStaff.findMany).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'owner-a' }]);
    tx.orgBillingStaff.findMany.mockResolvedValueOnce([{ accountId: 'staff-a' }]);
    await expect(service.list('auth-a', 'org-a')).resolves.toEqual({
      accountIds: ['staff-a'],
    });
    expect(tx.orgBillingStaff.findMany).toHaveBeenCalledWith({
      where: { orgId: 'org-a' },
      select: { accountId: true },
    });
  });

  it('denies a caller without an active owner role before changing access', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.change('auth-a', 'org-a', 'staff-a', { granted: true, reason: 'Finance' }),
    ).rejects.toThrow('Organization owner permission required');
    expect(tx.orgBillingStaff.createMany).not.toHaveBeenCalled();
  });

  it('denies a grant to an account that is ineligible or outside the tenant', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'owner-a' }]).mockResolvedValueOnce([]);
    await expect(
      service.change('auth-a', 'org-a', 'staff-b', { granted: true, reason: 'Finance' }),
    ).rejects.toThrow('Active organization staff account required');
    expect(tx.orgBillingStaff.createMany).not.toHaveBeenCalled();
  });

  it('audits a new grant once even when the request is retried', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'owner-a' }]);
    tx.orgBillingStaff.createMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const input = { granted: true, reason: 'Finance' };
    await expect(service.change('auth-a', 'org-a', 'staff-a', input)).resolves.toEqual({
      status: 'changed',
    });
    await expect(service.change('auth-a', 'org-a', 'staff-a', input)).resolves.toEqual({
      status: 'unchanged',
    });
    expect(tx.billingAuditEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.billingAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-a',
        actorId: 'owner-a',
        targetId: 'staff-a',
        action: 'billing_access_granted',
      }),
    });
  });

  it('records a default reason when the switch sends none', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'owner-a' }]);
    tx.orgBillingStaff.deleteMany.mockResolvedValue({ count: 1 });
    await service.change('auth-a', 'org-a', 'staff-a', { granted: false });
    expect(tx.billingAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'billing_access_revoked',
        reason: DEFAULT_BILLING_ACCESS_REASON,
      }),
    });
  });

  it('allows a scoped revoke even after the target loses their staff role', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'owner-a' }]);
    tx.orgBillingStaff.deleteMany.mockResolvedValue({ count: 1 });
    await expect(
      service.change('auth-a', 'org-a', 'staff-a', {
        granted: false,
        reason: 'Role changed',
      }),
    ).resolves.toEqual({ status: 'changed' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.orgBillingStaff.deleteMany).toHaveBeenCalledWith({
      where: { orgId: 'org-a', accountId: 'staff-a' },
    });
  });
});
