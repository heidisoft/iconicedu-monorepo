import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ORG_ADD_ON_KEYS } from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { OrgAddOnsService } from './org-add-ons.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
const mockLoadAccess = jest.fn();
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadOrgAccess: (...args: unknown[]) => mockLoadAccess(...args),
}));
const mockRecordAudit = jest.fn();
jest.mock('@iconicedu/api/lib/org/audit-log', () => ({
  recordOrgAuditEvent: (...args: unknown[]) => mockRecordAudit(...args),
}));

const ORG = '00000000-0000-4000-8000-00000000000a';

function as(...roles: string[]) {
  mockLoadAccess.mockResolvedValue({ accountId: 'acct-1', roles, permissions: [] });
}

function fakeClient(
  rows: Array<{ add_on: string; enabled: boolean; changed_at: string }>,
) {
  const chain: Record<string, jest.Mock> = {};
  chain.select = jest.fn(() => chain);
  chain.eq = jest.fn(() => chain);
  chain.returns = jest.fn().mockResolvedValue({ data: rows, error: null });
  chain.upsert = jest.fn().mockResolvedValue({ error: null });
  (createSupabaseServiceClient as jest.Mock).mockReturnValue({
    from: jest.fn(() => chain),
  });
  return chain;
}

describe('OrgAddOnsService', () => {
  const service = new OrgAddOnsService();
  beforeEach(() => jest.clearAllMocks());

  it('lists every add-on, off unless a row turns it on', async () => {
    as('admin');
    fakeClient([
      { add_on: 'tutor_gifts', enabled: true, changed_at: '2026-12-26T10:00:00Z' },
    ]);
    const view = await service.list('user', ORG);
    expect(view.canManage).toBe(false);
    expect(view.addOns.map((a) => a.key)).toEqual([...ORG_ADD_ON_KEYS]);
    expect(view.addOns.find((a) => a.key === 'tutor_gifts')).toMatchObject({
      enabled: true,
      changedAt: '2026-12-26T10:00:00Z',
    });
    expect(view.addOns.find((a) => a.key === 'assessments')).toMatchObject({
      enabled: false,
      changedAt: null,
    });
  });

  it('lets only an owner switch an add-on', async () => {
    as('admin');
    const chain = fakeClient([]);
    await expect(service.set('user', ORG, 'tutor_gifts', true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(chain.upsert).not.toHaveBeenCalled();
  });

  it('refuses an unknown add-on', async () => {
    as('owner');
    fakeClient([]);
    await expect(service.set('user', ORG, 'jetpacks', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('saves and audits a change by an owner', async () => {
    as('owner');
    const chain = fakeClient([]);
    const view = await service.set('user', ORG, 'assessments', true);
    expect(view.canManage).toBe(true);
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        org_id: ORG,
        add_on: 'assessments',
        enabled: true,
        changed_by_account_id: 'acct-1',
      }),
      { onConflict: 'org_id,add_on' },
    );
    expect(mockRecordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'org_add_on.changed',
        targetId: 'assessments',
        details: { addOn: 'assessments', before: false, after: true },
      }),
    );
  });

  it('writes nothing when the add-on is already in that state', async () => {
    as('owner');
    const chain = fakeClient([
      { add_on: 'assessments', enabled: true, changed_at: '2026-12-26T10:00:00Z' },
    ]);
    await service.set('user', ORG, 'assessments', true);
    expect(chain.upsert).not.toHaveBeenCalled();
    expect(mockRecordAudit).not.toHaveBeenCalled();
  });
});
