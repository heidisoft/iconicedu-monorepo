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
import {
  OrgGovernanceService,
  describeAuditEvent,
  parseAuditCursor,
} from './org-governance.service';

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

const ID_A = '00000000-0000-4000-8000-00000000000a';
const ID_B = '00000000-0000-4000-8000-00000000000b';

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

  describe('listAuditEvents', () => {
    const row = (id: string, createdAt: string) => ({
      id,
      actor_account_id: 'admin-acct',
      action: 'role.assigned',
      target_type: 'account',
      target_id: 'tutor-acct',
      details: { roleKey: 'staff' },
      created_at: createdAt,
    });

    it('needs audit.view', async () => {
      grant('roles.manage');
      await expect(service.listAuditEvents('auth', 'org')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('names the people involved and pages by timestamp and id', async () => {
      grant('audit.view');
      const rows = Array.from({ length: 51 }, (_, i) =>
        row(
          i === 49 ? ID_B : `${ID_A.slice(0, -2)}${String(i).padStart(2, '0')}`,
          `2026-12-12T10:00:${String(59 - i).padStart(2, '0')}.000Z`,
        ),
      );
      const calls = fakeClient({
        org_audit_events: [{ data: rows, error: null }],
        profiles: [
          {
            data: [
              {
                account_id: 'admin-acct',
                display_name: 'Ada Admin',
                first_name: null,
                last_name: null,
              },
              {
                account_id: 'tutor-acct',
                display_name: null,
                first_name: 'Tom',
                last_name: 'Tutor',
              },
            ],
            error: null,
          },
        ],
      });

      const page = await service.listAuditEvents(
        'auth',
        'org',
        `2026-12-12T11:00:00Z|${ID_A}`,
      );
      expect(calls.org_audit_events.or).toHaveBeenCalledWith(
        `created_at.lt.2026-12-12T11:00:00.000Z,and(created_at.eq.2026-12-12T11:00:00.000Z,id.lt.${ID_A})`,
      );
      expect(page.events).toHaveLength(50);
      expect(page.events[0]).toMatchObject({
        summary: 'Made Tom Tutor Staff',
        actorName: 'Ada Admin',
      });
      expect(page.nextCursor).toBe(`${rows[49].created_at}|${ID_B}`);
    });

    it('has no next page when the last one is short', async () => {
      grant('audit.view');
      fakeClient({ org_audit_events: [{ data: [], error: null }] });
      await expect(service.listAuditEvents('auth', 'org')).resolves.toEqual({
        events: [],
        nextCursor: null,
      });
    });
  });
});

describe('parseAuditCursor', () => {
  it('refuses anything but a timestamp and a uuid', () => {
    expect(() => parseAuditCursor('nope')).toThrow(BadRequestException);
    expect(() => parseAuditCursor(`2026-12-12T00:00:00Z|${ID_A}),id.gt.0`)).toThrow(
      BadRequestException,
    );
    expect(() => parseAuditCursor('2026-12-12T00:00:00Z|not-a-uuid')).toThrow(
      BadRequestException,
    );
  });
});

describe('describeAuditEvent', () => {
  it('falls back to someone and to the raw action', () => {
    const names = new Map<string, string>();
    expect(
      describeAuditEvent(
        {
          action: 'role.removed',
          target_type: 'account',
          target_id: 'x',
          details: { roleKey: 'admin' },
        },
        names,
      ),
    ).toBe('Removed Admin from someone');
    expect(
      describeAuditEvent(
        { action: 'something.new', target_type: null, target_id: null, details: null },
        names,
      ),
    ).toBe('something.new');
  });

  it('describes what was done about a report without giving the reason', () => {
    const describeOne = (action: string, details: Record<string, unknown> = {}) =>
      describeAuditEvent(
        { action, target_type: 'account', target_id: 'x', details },
        new Map([['x', 'Sam']]),
      );
    expect(describeOne('member.posting_paused', { hours: 24 })).toBe(
      'Paused posting for Sam for 1 day',
    );
    expect(describeOne('member.suspended')).toBe('Suspended Sam');
    expect(describeOne('message.moderated', { reportId: 'r' })).toBe(
      'Removed a reported message',
    );
    expect(describeOne('message_report.closed', { outcome: 'dismissed' })).toBe(
      'Closed a message report without action',
    );
  });

  it('names a change to the classroom defaults', () => {
    expect(
      describeAuditEvent(
        {
          action: 'classroom_defaults.updated',
          target_type: 'classroom_defaults',
          target_id: 'org',
          details: {},
        },
        new Map(),
      ),
    ).toBe('Changed the classroom defaults');
  });
});
