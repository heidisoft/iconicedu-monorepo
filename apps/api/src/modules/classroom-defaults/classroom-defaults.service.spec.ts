import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  DEFAULT_CLASSROOM_DEFAULTS,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { ClassroomDefaultsService } from './classroom-defaults.service';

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

function grant(...permissions: OrgPermissionKey[]) {
  mockLoadAccess.mockResolvedValue({ accountId: 'admin-acct', permissions });
}

const savedRow = {
  live_sessions_enabled: true,
  live_session_providers: ['daily', 'zoom'],
  meeting_provider: 'zoom',
  meeting_mode: 'video',
  theme_key: 'violet',
  icon_key: 'calculator',
  updated_at: '2026-12-14T10:00:00.000Z',
};

function fakeClient(row: unknown, upsertError: unknown = null) {
  const chain: Record<string, jest.Mock> = {};
  ['select', 'eq'].forEach((m) => (chain[m] = jest.fn(() => chain)));
  chain.maybeSingle = jest.fn().mockResolvedValue({ data: row, error: null });
  chain.upsert = jest.fn().mockResolvedValue({ error: upsertError });
  (createSupabaseServiceClient as jest.Mock).mockReturnValue({
    from: jest.fn(() => chain),
  });
  return chain;
}

const valid = {
  liveSessionsEnabled: false,
  liveSessionProviders: ['daily', 'jitsi'],
  meetingProvider: 'daily',
  meetingMode: 'audio',
  themeKey: 'rose',
  iconKey: 'graduation-cap',
};

describe('ClassroomDefaultsService', () => {
  const service = new ClassroomDefaultsService();

  beforeEach(() => jest.clearAllMocks());

  it('refuses people who neither manage settings nor see classrooms', async () => {
    grant('billing.view');
    fakeClient(savedRow);
    await expect(service.get('user', ORG)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets classroom staff read the defaults without editing them', async () => {
    grant('classrooms.view');
    fakeClient(savedRow);
    await expect(service.get('user', ORG)).resolves.toMatchObject({
      orgId: ORG,
      meetingProvider: 'zoom',
      themeKey: 'violet',
      iconKey: 'calculator',
      updatedAt: savedRow.updated_at,
      canEdit: false,
    });
  });

  it('answers with the platform defaults before any are saved', async () => {
    grant('settings.general');
    fakeClient(null);
    await expect(service.get('user', ORG)).resolves.toEqual({
      ...DEFAULT_CLASSROOM_DEFAULTS,
      orgId: ORG,
      updatedAt: null,
      canEdit: true,
    });
  });

  it('only lets settings managers change them', async () => {
    grant('classrooms.view', 'classrooms.manage');
    const chain = fakeClient(savedRow);
    await expect(service.update('user', ORG, valid)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(chain.upsert).not.toHaveBeenCalled();
  });

  it('rejects a default provider admins may not pick', async () => {
    grant('settings.general');
    const chain = fakeClient(savedRow);
    await expect(
      service.update('user', ORG, { ...valid, liveSessionProviders: ['jitsi'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('user', ORG, { ...valid, liveSessionProviders: [] }),
    ).rejects.toThrow('Choose at least one provider.');
    expect(chain.upsert).not.toHaveBeenCalled();
    expect(mockRecordAudit).not.toHaveBeenCalled();
  });

  it('saves the defaults and records before and after in the audit log', async () => {
    grant('settings.general');
    const chain = fakeClient(savedRow);
    const result = await service.update('user', ORG, valid);

    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        org_id: ORG,
        live_sessions_enabled: false,
        live_session_providers: ['daily', 'jitsi'],
        meeting_provider: 'daily',
        meeting_mode: 'audio',
        theme_key: 'rose',
        icon_key: 'graduation-cap',
        updated_by: 'admin-acct',
      }),
      { onConflict: 'org_id' },
    );
    expect(mockRecordAudit).toHaveBeenCalledWith(expect.anything(), {
      orgId: ORG,
      actorAccountId: 'admin-acct',
      action: 'classroom_defaults.updated',
      targetType: 'classroom_defaults',
      targetId: ORG,
      details: {
        before: expect.objectContaining({ meetingProvider: 'zoom', themeKey: 'violet' }),
        after: expect.objectContaining({ meetingProvider: 'daily', themeKey: 'rose' }),
      },
    });
    expect(result).toMatchObject({ meetingProvider: 'daily', canEdit: true });
  });

  it('does not record a change that failed to save', async () => {
    grant('settings.general');
    fakeClient(savedRow, { message: 'boom' });
    await expect(service.update('user', ORG, valid)).rejects.toThrow(
      'Could not save classroom defaults',
    );
    expect(mockRecordAudit).not.toHaveBeenCalled();
  });
});
