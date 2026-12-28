import { Prisma } from '@prisma/client';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { seesFamilyPrices } from './staff-profile';

jest.mock('@iconicedu/api/lib/auth/org-access');

describe('who sees family prices (ADR-040 §3)', () => {
  const query = jest.fn();
  const db = { $queryRaw: query } as never;

  it('needs billing.settings from the role', async () => {
    jest.mocked(loadOrgAccess).mockResolvedValue({
      accountId: 'acc',
      permissions: ['billing.view'],
      teamPermissions: ['billing.view'],
    } as never);
    expect(await seesFamilyPrices(db, 'auth', 'org-a')).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('needs a staff profile, so a tutor with billing.settings sees none', async () => {
    jest.mocked(loadOrgAccess).mockResolvedValue({
      accountId: 'acc',
      permissions: ['billing.view', 'billing.settings'],
    } as never);
    query.mockResolvedValueOnce([]);
    expect(await seesFamilyPrices(db, 'auth', 'org-a')).toBe(false);
    query.mockResolvedValueOnce([{ id: 'staff-profile' }]);
    expect(await seesFamilyPrices(db, 'auth', 'org-a')).toBe(true);
    const [strings, ...values] = query.mock.calls[0];
    expect(Prisma.sql(strings, ...values).sql).toContain("kind = 'staff'");
    expect(Prisma.sql(strings, ...values).values).toEqual(['org-a', 'acc']);
  });
});
