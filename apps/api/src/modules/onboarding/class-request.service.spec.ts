import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { ClassRequestService } from './class-request.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

/**
 * One class request for web and mobile (ADR-038 phase 3d). The web's version
 * (`apps/web/lib/dashboard/class-request.ts` and its route) and the mobile one
 * (`OnboardingService.submitClassRequest`) are joined here; these cases come
 * from both.
 */
const ORG = 'org-1';
let db: FakeSupabase;
const sendTextMessage = jest.fn();
const options = jest.fn();
const service = new ClassRequestService(
  { sendTextMessage } as never,
  { options } as never,
);

beforeEach(() => {
  sendTextMessage.mockReset().mockResolvedValue({ id: 'message-1' });
  options.mockReset().mockResolvedValue(['Math', 'Robotics']);
  db = createFakeSupabase({
    accounts: [
      {
        id: 'parent-acct',
        org_id: ORG,
        auth_user_id: 'parent-user',
        status: 'active',
        primary_role: 'guardian',
        active_profile_id: 'parent',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'child-acct',
        org_id: ORG,
        auth_user_id: null,
        status: 'active',
        primary_role: 'child',
        active_profile_id: 'child',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'other-child-acct',
        org_id: ORG,
        auth_user_id: null,
        status: 'active',
        primary_role: 'child',
        active_profile_id: 'other-child',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'tutor-acct',
        org_id: ORG,
        auth_user_id: 'tutor-user',
        status: 'active',
        primary_role: 'educator',
        active_profile_id: 'tutor',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'owner-acct',
        org_id: ORG,
        auth_user_id: 'owner-user',
        status: 'active',
        primary_role: 'owner',
        active_profile_id: 'owner',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'admin-acct',
        org_id: ORG,
        auth_user_id: 'admin-user',
        status: 'active',
        primary_role: 'guardian',
        active_profile_id: 'admin',
        created_at: '2026-01-01',
        deleted_at: null,
      },
    ],
    profiles: [
      {
        id: 'parent',
        org_id: ORG,
        account_id: 'parent-acct',
        kind: 'guardian',
        display_name: 'Riley Morgan',
        deleted_at: null,
      },
      {
        id: 'child',
        org_id: ORG,
        account_id: 'child-acct',
        kind: 'child',
        display_name: 'Sam Morgan',
        deleted_at: null,
      },
      {
        id: 'other-child',
        org_id: ORG,
        account_id: 'other-child-acct',
        kind: 'child',
        display_name: 'Not Mine',
        deleted_at: null,
      },
      {
        id: 'tutor',
        org_id: ORG,
        account_id: 'tutor-acct',
        kind: 'educator',
        display_name: 'Tutor',
        deleted_at: null,
      },
      {
        id: 'staff',
        org_id: ORG,
        account_id: 'staff-acct',
        kind: 'staff',
        display_name: 'Staff',
        deleted_at: null,
      },
      {
        id: 'owner',
        org_id: ORG,
        account_id: 'owner-acct',
        kind: 'staff',
        display_name: 'Owner',
        deleted_at: null,
      },
      {
        id: 'admin',
        org_id: ORG,
        account_id: 'admin-acct',
        kind: 'guardian',
        display_name: 'Admin',
        deleted_at: null,
      },
    ],
    family_links: [
      {
        org_id: ORG,
        guardian_account_id: 'parent-acct',
        child_account_id: 'child-acct',
        deleted_at: null,
      },
    ],
    user_roles: [
      { org_id: ORG, account_id: 'admin-acct', role_key: 'admin', deleted_at: null },
    ],
    channels: [],
    channel_members: [],
  });
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);
});

const body = {
  requestIntent: 'ongoing-tutoring',
  studentProfileIds: ['child'],
  subjects: ['Math'],
  learningGoals: 'Fractions',
};
const sentText = () => sendTextMessage.mock.calls[0][2].content as string;

describe('from the web (orgId and the profile the person is acting as)', () => {
  const web = { ...body, orgId: ORG, requesterProfileId: 'parent' };

  it('opens a private request channel for the family and staff, then posts the request', async () => {
    await expect(service.submit('parent-user', 'token', web)).resolves.toEqual({
      success: true,
      channelId: expect.any(String),
    });
    expect(db.tables.channels).toEqual([
      expect.objectContaining({
        org_id: ORG,
        kind: 'channel',
        visibility: 'private',
        purpose: 'chass-requests',
        topic: 'Class Requests · Riley Morgan',
        created_by_profile_id: 'parent',
        ui_defaults: expect.objectContaining({ disabledTabs: ['members'] }),
      }),
    ]);
    const channelId = db.tables.channels![0].id;
    expect(db.tables.channel_members!.map((row) => row.profile_id).sort()).toEqual([
      'admin',
      'owner',
      'parent',
      'staff',
    ]);
    expect(sendTextMessage).toHaveBeenCalledWith('parent-user', 'token', {
      orgId: ORG,
      channelId,
      senderProfileId: 'parent',
      content: expect.stringContaining('Student(s): Sam Morgan'),
    });
    expect(sentText()).toContain('Requested by: Riley Morgan');
    expect(sentText()).toContain('Subject(s): Math');
    expect(sentText()).toContain('Learning goals:\nFractions');
    expect(sentText()).toContain('Special requirements:\nNone provided');
  });

  it('reuses the family’s open request channel and adds only missing staff', async () => {
    db.tables.channels!.push({
      id: 'existing',
      org_id: ORG,
      kind: 'channel',
      purpose: 'chass-requests',
      created_by_profile_id: 'parent',
      status: 'active',
      deleted_at: null,
      updated_at: '2026-01-01',
    });
    db.tables.channel_members!.push(
      {
        id: 'm1',
        org_id: ORG,
        channel_id: 'existing',
        profile_id: 'parent',
        deleted_at: null,
      },
      {
        id: 'm2',
        org_id: ORG,
        channel_id: 'existing',
        profile_id: 'staff',
        deleted_at: null,
      },
    );
    await expect(service.submit('parent-user', 'token', web)).resolves.toEqual({
      success: true,
      channelId: 'existing',
    });
    expect(db.tables.channels).toHaveLength(1);
    expect(db.tables.channel_members!.map((row) => row.profile_id).sort()).toEqual([
      'admin',
      'owner',
      'parent',
      'staff',
    ]);
  });

  it('lets a parent viewing as their child request for that child only', async () => {
    await service.submit('parent-user', 'token', { ...web, requesterProfileId: 'child' });
    expect(sendTextMessage.mock.calls[0][2].senderProfileId).toBe('child');
    expect(db.tables.channels![0].created_by_profile_id).toBe('child');
  });

  it('turns away students who are not the family’s', async () => {
    await expect(
      service.submit('parent-user', 'token', {
        ...web,
        studentProfileIds: ['other-child'],
      }),
    ).rejects.toThrow('Select at least one valid student.');
    expect(db.tables.channels).toHaveLength(0);
  });

  it('turns away acting as someone else’s child', async () => {
    await expect(
      service.submit('parent-user', 'token', {
        ...web,
        requesterProfileId: 'other-child',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('is for parents and students only', async () => {
    await expect(
      service.submit('tutor-user', 'token', { ...web, requesterProfileId: 'tutor' }),
    ).rejects.toThrow('Only parents and students can request classes.');
  });

  it('accepts the org’s own subjects and a named "Other", and nothing else', async () => {
    await service.submit('parent-user', 'token', {
      ...web,
      subjects: ['Robotics', 'Other'],
      otherSubject: 'Chess',
    });
    expect(options).toHaveBeenCalledWith('token', ORG);
    expect(sentText()).toContain('Subject(s): Robotics, Chess');
    await expect(
      service.submit('parent-user', 'token', { ...web, subjects: ['Basket weaving'] }),
    ).rejects.toThrow('Invalid subject selection.');
    await expect(
      service.submit('parent-user', 'token', { ...web, subjects: ['Other'] }),
    ).rejects.toThrow('Enter the custom subject when "Other" is selected.');
  });

  it('leaves out learning goals when none were given', async () => {
    await service.submit('parent-user', 'token', { ...web, learningGoals: '' });
    expect(sentText()).not.toContain('Learning goals');
  });
});

describe('from mobile (the caller’s own account and profile)', () => {
  it('asks staff to suggest a tutor when the family did not name one', async () => {
    await expect(service.submit('parent-user', 'token', body)).resolves.toMatchObject({
      success: true,
    });
    expect(sendTextMessage.mock.calls[0][2].senderProfileId).toBe('parent');
    expect(options).toHaveBeenCalledWith('token', ORG);
    expect(sentText()).toContain(
      'Requested tutor: None - please suggest a suitable tutor',
    );
    expect(sentText()).not.toContain('Tutor referred by');
  });

  it('includes the requested tutor and who referred them', async () => {
    await service.submit('parent-user', 'token', {
      ...body,
      preferredTutorName: '  Ms Example  ',
      tutorReferredBy: ' Another parent ',
    });
    expect(sentText()).toContain('Requested tutor: Ms Example');
    expect(sentText()).toContain('Tutor referred by: Another parent');
  });

  it('ignores a referrer when no tutor was named', async () => {
    await service.submit('parent-user', 'token', {
      ...body,
      preferredTutorName: '   ',
      tutorReferredBy: 'Another parent',
    });
    expect(sentText()).not.toContain('Tutor referred by');
  });

  it('rejects an overly long tutor name before creating anything', async () => {
    await expect(
      service.submit('parent-user', 'token', {
        ...body,
        preferredTutorName: 'x'.repeat(121),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.tables.channels).toHaveLength(0);
    expect(sendTextMessage).not.toHaveBeenCalled();
  });
});
