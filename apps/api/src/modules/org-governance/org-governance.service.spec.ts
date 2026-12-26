import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  DEFAULT_ORG_MEMBER_POLICIES,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { OrgGovernanceService } from './org-governance.service';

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
const mockLoadPolicies = jest.fn();
jest.mock('@iconicedu/api/lib/org/member-policies', () => ({
  loadOrgMemberPolicies: (...args: unknown[]) => mockLoadPolicies(...args),
}));

function grant(...permissions: OrgPermissionKey[]) {
  mockLoadAccess.mockResolvedValue({ accountId: 'admin-acct', permissions });
}

/** Each table answers with the next result queued for it. */
function fakeClient(results: Record<string, Array<{ data?: unknown; error: unknown }>>) {
  const calls: Record<string, Record<string, jest.Mock>> = {};
  const client = {
    from: jest.fn((table: string) => {
      const chain: Record<string, jest.Mock> = {};
      ['select', 'eq', 'in', 'is', 'order', 'limit', 'or'].forEach(
        (m) => (chain[m] = jest.fn(() => chain)),
      );
      const next = () =>
        Promise.resolve(results[table]?.shift() ?? { data: null, error: null });
      chain.returns = jest.fn(next);
      chain.upsert = jest.fn(next);
      calls[table] = chain;
      return chain;
    }),
  };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(client);
  return calls;
}

describe('OrgGovernanceService', () => {
  const service = new OrgGovernanceService();

  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadPolicies.mockResolvedValue({
      ...DEFAULT_ORG_MEMBER_POLICIES,
      updatedAt: null,
    });
  });

  describe('getPolicies', () => {
    it('refuses callers who can change neither section', async () => {
      grant('users.view');
      await expect(service.getPolicies('auth', 'org')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('says which sections the caller may change', async () => {
      grant('settings.messaging');
      fakeClient({});
      await expect(service.getPolicies('auth', 'org')).resolves.toEqual({
        orgId: 'org',
        policies: DEFAULT_ORG_MEMBER_POLICIES,
        updatedAt: null,
        canEdit: { signup: false, messaging: true },
      });
    });
  });

  describe('updateSection', () => {
    it('needs the section’s own permission', async () => {
      grant('settings.messaging');
      await expect(
        service.updateSection('auth', 'org', 'signup', { parents: 'closed' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.updateSection('auth', 'org', 'other' as never, {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('saves only the changed section, normalized, and records before and after', async () => {
      grant('settings.signup');
      const calls = fakeClient({ org_member_policies: [{ error: null }] });
      const result = await service.updateSection('auth', 'org', 'signup', {
        parents: 'closed',
        tutors: 'nonsense',
      });

      const expected = {
        ...DEFAULT_ORG_MEMBER_POLICIES,
        signup: { ...DEFAULT_ORG_MEMBER_POLICIES.signup, parents: 'closed' },
      };
      expect(result.policies).toEqual(expected);
      expect(calls.org_member_policies.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          org_id: 'org',
          policies: expected,
          updated_by: 'admin-acct',
        }),
        { onConflict: 'org_id' },
      );
      expect(mockRecordAudit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'member_policies.updated',
          targetId: 'signup',
          details: {
            section: 'signup',
            before: DEFAULT_ORG_MEMBER_POLICIES.signup,
            after: expected.signup,
          },
        }),
      );
    });

    it('leaves a rule alone when an older page doesn’t send it', async () => {
      grant('settings.messaging');
      mockLoadPolicies.mockResolvedValueOnce({
        ...DEFAULT_ORG_MEMBER_POLICIES,
        messaging: {
          ...DEFAULT_ORG_MEMBER_POLICIES.messaging,
          familyContact: 'support',
        },
        updatedAt: null,
      });
      fakeClient({ org_member_policies: [{ error: null }] });
      const { policies } = await service.updateSection('auth', 'org', 'messaging', {
        studentAttachments: false,
      });
      expect(policies.messaging).toMatchObject({
        familyContact: 'support',
        studentAttachments: false,
      });
    });

    it('records nothing when the save fails', async () => {
      grant('settings.signup');
      fakeClient({ org_member_policies: [{ error: { message: 'boom' } }] });
      await expect(
        service.updateSection('auth', 'org', 'signup', { parents: 'closed' }),
      ).rejects.toThrow('Could not save the rules');
      expect(mockRecordAudit).not.toHaveBeenCalled();
    });
  });
});
