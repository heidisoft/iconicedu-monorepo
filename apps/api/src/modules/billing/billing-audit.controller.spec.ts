import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingAuditController } from './billing-audit.controller';
import { requireBillingStaff } from './require-billing-staff';

jest.mock('./require-billing-staff');

describe('BillingAuditController', () => {
  const authorize = jest.mocked(requireBillingStaff);
  const findMany = jest.fn();
  const findAccounts = jest.fn();
  const prisma = {
    auditEvent: { findMany },
    familyBillingAccount: { findMany: findAccounts },
  } as unknown as PrismaService;
  const controller = new BillingAuditController(prisma);
  const request = { user: { id: 'user-a' } } as AuthenticatedRequest;

  beforeEach(() => jest.resetAllMocks());

  it('filters family events through billing accounts in the authorized organization', async () => {
    authorize.mockResolvedValue('staff-a');
    findAccounts.mockResolvedValueOnce([{ id: 'usd-account' }, { id: 'cad-account' }]);
    findMany.mockResolvedValue([]);
    await controller.list(request, 'org-a', { familyId: 'family-a' });
    expect(findAccounts).toHaveBeenCalledWith({
      where: { orgId: 'org-a', familyId: 'family-a' },
      select: { id: true },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orgId: 'org-a',
          OR: [
            { afterValues: { path: ['billingAccountId'], equals: 'usd-account' } },
            { afterValues: { path: ['billingAccountId'], equals: 'cad-account' } },
          ],
        }),
      }),
    );
    findMany.mockClear();
    findAccounts.mockResolvedValueOnce([]);
    await expect(
      controller.list(request, 'org-a', { familyId: 'family-b' }),
    ).resolves.toEqual({
      events: [],
      nextOffset: null,
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('checks billing permission before reading events', async () => {
    authorize.mockRejectedValue(new ForbiddenException());
    await expect(controller.list(request, 'org-a', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('exports filtered events and escapes spreadsheet formulas and quotes', async () => {
    authorize.mockResolvedValue('staff-a');
    findMany.mockResolvedValue([
      {
        id: 'event-a',
        orgId: 'org-a',
        occurredAt: new Date('2026-12-01T00:00:00Z'),
        actorKind: 'account',
        actorRole: 'staff',
        actorAccountId: 'staff-a',
        action: 'billing.ledger_staff_adjustment_posted',
        targetId: 'posting-a',
        reason: '  =HYPERLINK("example")',
        details: { requestSource: 'billing-api' },
        beforeValues: { paid_available: 0 },
        afterValues: { paid_available: 100 },
      },
    ]);
    const csv = await controller.exportPage(request, 'org-a', {
      actorId: 'staff-a',
    });
    expect(authorize).toHaveBeenCalledWith('user-a', 'org-a', 'billing.view');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ actorAccountId: 'staff-a' }),
      }),
    );
    expect(csv).toContain(
      '"event-a","2026-12-01T00:00:00.000Z","staff","staff-a","ledger_staff_adjustment_posted"',
    );
    expect(csv).toContain(`"'  =HYPERLINK(""example"")"`);
    expect(csv).toContain('"{""paid_available"":100}"');
  });

  it('scopes filtered pages to the authorized organization', async () => {
    authorize.mockResolvedValue('staff-a');
    const row = (id: string) => ({
      id,
      orgId: 'org-a',
      occurredAt: new Date('2026-12-02T00:00:00Z'),
      actorKind: 'account',
      actorRole: 'staff',
      actorAccountId: 'staff-a',
      action: 'billing.ledger_purchase_posted',
      targetId: 'posting-a',
      reason: 'Bought credit',
      details: { requestSource: 'billing-api' },
      beforeValues: {},
      afterValues: {},
    });
    findMany.mockResolvedValue([row('first'), row('second')]);
    await expect(
      controller.list(request, 'org-a', {
        actorId: 'staff-a',
        action: 'ledger_purchase_posted',
        from: '2026-12-01T00:00:00Z',
        limit: 1,
      }),
    ).resolves.toEqual({
      events: [
        expect.objectContaining({
          id: 'first',
          action: 'ledger_purchase_posted',
          actorKind: 'staff',
          actorId: 'staff-a',
          requestSource: 'billing-api',
        }),
      ],
      nextOffset: 1,
    });
    expect(authorize).toHaveBeenCalledWith('user-a', 'org-a', 'billing.view');
    expect(findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-a',
        actorAccountId: 'staff-a',
        action: 'billing.ledger_purchase_posted',
        occurredAt: { gte: new Date('2026-12-01T00:00:00Z') },
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 2,
    });
  });
});
