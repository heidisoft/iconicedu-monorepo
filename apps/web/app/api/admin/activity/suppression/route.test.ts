import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DELETE, GET, POST } from './route';

const requireAdminOrgContext = vi.fn();
const createSupabaseServiceClient = vi.fn();
const listActivityEventDefinitionTypes = vi.fn();

vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: (...args: unknown[]) => requireAdminOrgContext(...args),
}));

vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: (...args: unknown[]) =>
    createSupabaseServiceClient(...args),
}));

vi.mock('@iconicedu/api/lib/activity-feed/definitions/activity-definitions', () => ({
  listActivityEventDefinitionTypes: (...args: unknown[]) =>
    listActivityEventDefinitionTypes(...args),
}));

function createServiceSupabaseMock() {
  return {
    from: vi.fn((table: string) => {
      if (table === 'activity_event_suppression_rules') {
        const selectChain = {
          eq: vi.fn(() => selectChain),
          is: vi.fn(() => selectChain),
          order: vi.fn(() => selectChain),
          returns: vi.fn(async () => ({
            data: [
              {
                id: 'rule-1',
                org_id: 'org-1',
                event_type: 'message.posted',
                actor_profile_id: null,
                is_enabled: false,
                created_at: '2026-03-09T12:00:00.000Z',
                updated_at: '2026-03-09T12:00:00.000Z',
              },
            ],
            error: null,
          })),
        };

        const updateChain = {
          eq: vi.fn(() => updateChain),
          is: vi.fn(() => updateChain),
          select: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({
              data: null,
              error: null,
            })),
          })),
        };

        return {
          select: vi.fn(() => selectChain),
          update: vi.fn(() => updateChain),
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: 'rule-2',
                  org_id: 'org-1',
                  event_type: 'message.posted',
                  actor_profile_id: null,
                  is_enabled: false,
                  created_at: '2026-03-09T12:00:00.000Z',
                  updated_at: '2026-03-09T12:00:00.000Z',
                },
                error: null,
              })),
            })),
          })),
        };
      }

      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              is: vi.fn(() => ({
                order: vi.fn(() => ({
                  returns: vi.fn(async () => ({
                    data: [{ id: 'profile-2', display_name: 'Taylor User' }],
                    error: null,
                  })),
                })),
              })),
            })),
          })),
        };
      }

      if (table === 'activity_events') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              is: vi.fn(() => ({
                limit: vi.fn(() => ({
                  returns: vi.fn(async () => ({
                    data: [{ event_type: 'custom.imported' }],
                    error: null,
                  })),
                })),
              })),
            })),
          })),
        };
      }

      throw new Error(`Unexpected table ${table}`);
    }),
  };
}

describe('admin activity suppression route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminOrgContext.mockResolvedValue({
      ok: true,
      orgId: 'org-1',
      actorProfileId: 'profile-admin-1',
    });
    createSupabaseServiceClient.mockReturnValue(createServiceSupabaseMock());
    listActivityEventDefinitionTypes.mockReturnValue(['message.posted']);
  });

  it('GET returns suppression rules and a merged verb catalog', async () => {
    const response = await GET(
      new Request('http://localhost/api/admin/activity/suppression?orgId=org-1'),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(payload.data.orgRules).toHaveLength(1);
    expect(payload.data.actorRules).toHaveLength(0);
    expect(payload.data.verbCatalog).toEqual(
      expect.arrayContaining([
        { eventType: 'message.posted', isKnown: true, isReadOnly: false },
        { eventType: 'custom.imported', isKnown: false, isReadOnly: true },
      ]),
    );
  });

  it('POST inserts a new org-level rule when no existing row matches', async () => {
    const response = await POST(
      new Request('http://localhost/api/admin/activity/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: 'org-1',
          eventType: 'message.posted',
          actorProfileId: null,
          isEnabled: false,
        }),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(payload.rule).toMatchObject({
      eventType: 'message.posted',
      scope: 'org',
      isEnabled: false,
    });
  });
});

/**
 * Characterization (ADR-038 phase 2), written before the rules move to apps/api:
 * what the rules table holds after each write, against an in-memory table.
 */
describe('admin activity suppression route — stored rules', () => {
  let db: import('@iconicedu/web/lib/testing/fake-supabase').FakeSupabase;
  const rule = (overrides: Record<string, unknown>) => ({
    id: 'rule-org',
    org_id: 'org-1',
    event_type: 'message.posted',
    actor_profile_id: null,
    is_enabled: true,
    created_at: '2026-03-09T12:00:00.000Z',
    updated_at: '2026-03-09T12:00:00.000Z',
    deleted_at: null,
    ...overrides,
  });
  const call = (method: 'POST' | 'DELETE', body: Record<string, unknown>) =>
    (method === 'POST' ? POST : DELETE)(
      new Request('http://localhost/api/admin/activity/suppression', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );

  beforeEach(async () => {
    const { createFakeSupabase } =
      await import('@iconicedu/web/lib/testing/fake-supabase');
    db = createFakeSupabase({
      activity_event_suppression_rules: [
        rule({}),
        rule({ id: 'rule-actor', actor_profile_id: 'profile-2' }),
      ],
    });
    createSupabaseServiceClient.mockReturnValue(db);
    requireAdminOrgContext.mockResolvedValue({
      ok: true,
      orgId: 'org-1',
      actorProfileId: 'profile-admin-1',
    });
  });

  it('POST updates the matching org rule rather than adding one', async () => {
    const response = await call('POST', {
      orgId: 'org-1',
      eventType: ' message.posted ',
      isEnabled: false,
    });
    expect(await response.json()).toMatchObject({
      success: true,
      rule: { id: 'rule-org', scope: 'org', isEnabled: false },
    });
    expect(db.tables.activity_event_suppression_rules).toHaveLength(2);
    expect(db.tables.activity_event_suppression_rules[0]).toMatchObject({
      is_enabled: false,
      updated_by: 'profile-admin-1',
    });
    // The actor's own rule for the same verb is a separate rule.
    expect(db.tables.activity_event_suppression_rules[1]?.is_enabled).toBe(true);
  });

  it('POST adds an actor rule when only an org rule exists for the verb', async () => {
    const response = await call('POST', {
      orgId: 'org-1',
      eventType: 'message.posted',
      actorProfileId: 'profile-3',
      isEnabled: false,
    });
    expect(await response.json()).toMatchObject({
      rule: { scope: 'actor', actorProfileId: 'profile-3', isEnabled: false },
    });
    expect(db.tables.activity_event_suppression_rules).toHaveLength(3);
    expect(db.tables.activity_event_suppression_rules[2]).toMatchObject({
      created_by: 'profile-admin-1',
      updated_by: 'profile-admin-1',
    });
  });

  it('DELETE soft-deletes only the rule for that scope', async () => {
    const response = await call('DELETE', {
      orgId: 'org-1',
      eventType: 'message.posted',
      actorProfileId: 'profile-2',
    });
    expect(await response.json()).toEqual({ success: true, deletedCount: 1 });
    const [orgRule, actorRule] = db.tables.activity_event_suppression_rules;
    expect(orgRule?.deleted_at).toBeNull();
    expect(actorRule).toMatchObject({
      deleted_at: expect.any(String),
      deleted_by: 'profile-admin-1',
    });
  });

  it('refuses incomplete input and callers without settings.activity', async () => {
    expect((await call('POST', { orgId: 'org-1', eventType: 'x' })).status).toBe(400);
    expect((await call('DELETE', { orgId: 'org-1' })).status).toBe(400);

    requireAdminOrgContext.mockResolvedValue({
      ok: false,
      status: 403,
      message: 'Forbidden',
    });
    const refused = await call('POST', {
      orgId: 'org-1',
      eventType: 'x',
      isEnabled: true,
    });
    expect(refused.status).toBe(403);
    expect(requireAdminOrgContext).toHaveBeenCalledWith('org-1', {
      permission: 'settings.activity',
    });
    expect(db.tables.activity_event_suppression_rules).toHaveLength(2);
  });
});
