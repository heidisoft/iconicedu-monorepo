import { trySetFamilyCurrencyAtSignUp } from '@iconicedu/api/modules/billing/family-currency';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';

describe('the billing currency set at sign-up (ADR-035)', () => {
  it('does nothing without a database client', async () => {
    const warn = jest.fn();
    await trySetFamilyCurrencyAtSignUp(undefined, { orgId: 'org', familyId: 'f' }, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('never stops sign-up when it fails, and says why', async () => {
    const warn = jest.fn();
    const db = {
      orgBillingSetting: { findFirst: jest.fn().mockRejectedValue(new Error('offline')) },
    } as unknown as PrismaService;
    await expect(
      trySetFamilyCurrencyAtSignUp(db, { orgId: 'org', familyId: 'family-a' }, warn),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'Could not set the billing currency for family family-a: offline',
    );
  });
});
