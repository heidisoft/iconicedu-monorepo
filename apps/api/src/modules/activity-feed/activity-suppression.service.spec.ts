import { ForbiddenException } from '@nestjs/common';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { ActivitySuppressionService } from './activity-suppression.service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/activity-feed/definitions/activity-definitions', () => ({
  listActivityEventDefinitionTypes: () => ['message.posted'],
}));

/**
 * Activity suppression rules, moved from the web route (ADR-038 phase 2). The
 * stored-row cases are the web's characterization tests, held to the same result.
 */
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

describe('ActivitySuppressionService', () => {
  let db: FakeSupabase;
  const service = new ActivitySuppressionService();

  beforeEach(() => {
    jest.clearAllMocks();
    db = createFakeSupabase({
      accounts: [
        { id: 'admin-account', active_profile_id: 'profile-admin-1', deleted_at: null },
      ],
      activity_event_suppression_rules: [
        rule({}),
        rule({ id: 'rule-actor', actor_profile_id: 'profile-2' }),
      ],
      profiles: [
        {
          id: 'profile-2',
          org_id: 'org-1',
          display_name: 'Taylor User',
          deleted_at: null,
        },
        { id: 'profile-3', org_id: 'org-1', display_name: null, deleted_at: null },
        { id: 'elsewhere', org_id: 'org-2', display_name: 'Other org', deleted_at: null },
      ],
      activity_events: [
        { org_id: 'org-1', event_type: 'custom.imported', deleted_at: null },
      ],
    });
    jest.mocked(createSupabaseServiceClient).mockReturnValue(db as never);
    jest
      .mocked(requireOrgPermission)
      .mockResolvedValue({ accountId: 'admin-account' } as never);
  });

  it('lists the rules by scope, a merged verb catalog and the org’s people', async () => {
    const snapshot = await service.list('auth-admin', 'org-1');

    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-admin',
      'org-1',
      'settings.activity',
    );
    expect(snapshot.orgRules).toEqual([
      expect.objectContaining({
        id: 'rule-org',
        scope: 'org',
        eventType: 'message.posted',
      }),
    ]);
    expect(snapshot.actorRules).toEqual([
      expect.objectContaining({
        id: 'rule-actor',
        scope: 'actor',
        actorProfileId: 'profile-2',
      }),
    ]);
    expect(snapshot.verbCatalog).toEqual([
      { eventType: 'custom.imported', isKnown: false, isReadOnly: true },
      { eventType: 'message.posted', isKnown: true, isReadOnly: false },
    ]);
    expect(snapshot.profiles).toEqual(
      expect.arrayContaining([
        { profileId: 'profile-2', displayName: 'Taylor User' },
        { profileId: 'profile-3', displayName: 'Unknown' },
      ]),
    );
    expect(snapshot.profiles).toHaveLength(2);
  });

  it('updates the matching org rule rather than adding one', async () => {
    const saved = await service.upsert('auth-admin', {
      orgId: 'org-1',
      eventType: ' message.posted ',
      isEnabled: false,
    });
    expect(saved).toMatchObject({ id: 'rule-org', scope: 'org', isEnabled: false });
    expect(db.tables.activity_event_suppression_rules).toHaveLength(2);
    expect(db.tables.activity_event_suppression_rules![0]).toMatchObject({
      is_enabled: false,
      updated_by: 'profile-admin-1',
    });
    expect(db.tables.activity_event_suppression_rules![1]?.is_enabled).toBe(true);
  });

  it('adds an actor rule when only an org rule exists for the verb', async () => {
    const saved = await service.upsert('auth-admin', {
      orgId: 'org-1',
      eventType: 'message.posted',
      actorProfileId: 'profile-3',
      isEnabled: false,
    });
    expect(saved).toMatchObject({
      scope: 'actor',
      actorProfileId: 'profile-3',
      isEnabled: false,
    });
    expect(db.tables.activity_event_suppression_rules).toHaveLength(3);
    expect(db.tables.activity_event_suppression_rules![2]).toMatchObject({
      created_by: 'profile-admin-1',
      updated_by: 'profile-admin-1',
    });
  });

  it('soft-deletes only the rule for that scope', async () => {
    await expect(
      service.remove('auth-admin', {
        orgId: 'org-1',
        eventType: 'message.posted',
        actorProfileId: 'profile-2',
      }),
    ).resolves.toEqual({ deletedCount: 1 });
    const [orgRule, actorRule] = db.tables.activity_event_suppression_rules!;
    expect(orgRule?.deleted_at).toBeNull();
    expect(actorRule).toMatchObject({
      deleted_at: expect.any(String),
      deleted_by: 'profile-admin-1',
    });
  });

  it('refuses incomplete input and callers without settings.activity', async () => {
    await expect(
      service.upsert('auth-admin', { orgId: 'org-1', eventType: 'x' } as never),
    ).rejects.toThrow('Missing required fields.');
    await expect(
      service.remove('auth-admin', { orgId: 'org-1' } as never),
    ).rejects.toThrow('Missing required fields.');

    jest
      .mocked(requireOrgPermission)
      .mockRejectedValue(new ForbiddenException('Forbidden'));
    await expect(
      service.upsert('auth-admin', { orgId: 'org-1', eventType: 'x', isEnabled: true }),
    ).rejects.toThrow(ForbiddenException);
    expect(db.tables.activity_event_suppression_rules).toHaveLength(2);
  });
});
