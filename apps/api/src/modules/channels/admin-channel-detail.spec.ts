import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createFakeSupabase } from '@iconicedu/api/modules/org-roles/org-roles.fake-supabase';
import { AdminChannelsService } from './admin-channels.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = 'org-1';

function setup(role: string | null, channel: Record<string, unknown> = {}) {
  const row = { org_id: ORG, deleted_at: null };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(
    createFakeSupabase({
      orgs: [{ id: ORG, primary_owner_account_id: 'someone' }],
      accounts: [{ ...row, id: 'acct-1', auth_user_id: 'auth-1', status: 'active' }],
      user_roles: role ? [{ ...row, account_id: 'acct-1', role_key: role }] : [],
      channels: [
        {
          ...row,
          id: 'chan-1',
          kind: 'channel',
          purpose: 'general',
          topic: 'Tutors',
          visibility: 'private',
          status: 'active',
          posting_policy_kind: 'staff-only',
          allow_threads: false,
          allow_reactions: null,
          ui_theme_key: 'teal',
          ui_defaults: { messageUiThemeKey: 'feed' },
          live_session_config: null,
          ...channel,
        },
      ],
      channel_members: [
        { ...row, channel_id: 'chan-1', profile_id: 'tutor', role_in_channel: 'manager' },
        { ...row, channel_id: 'chan-1', profile_id: 'mum', role_in_channel: null },
        { ...row, channel_id: 'chan-1', profile_id: 'left', deleted_at: 'earlier' },
      ],
      channel_capabilities: [
        { ...row, channel_id: 'chan-1', capability: 'has_schedule' },
      ],
    }),
  );
}

describe('AdminChannelsService.detail', () => {
  const service = new AdminChannelsService();

  it('returns the settings and who is marked as a manager', async () => {
    setup('admin');
    await expect(service.detail('auth-1', ORG, 'chan-1')).resolves.toMatchObject({
      basics: { topic: 'Tutors', visibility: 'private' },
      ui: { themeKey: 'teal', messageUiThemeKey: 'feed' },
      postingPolicy: { kind: 'staff-only', allowThreads: false, allowReactions: true },
      members: [
        { profileId: 'tutor', roleInChannel: 'manager' },
        { profileId: 'mum', roleInChannel: null },
      ],
      capabilities: ['has_schedule'],
    });
  });

  it('refuses people without the permission, and channels of other organizations', async () => {
    setup(null);
    await expect(service.detail('auth-1', ORG, 'chan-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    setup('admin', { org_id: 'org-2' });
    await expect(service.detail('auth-1', ORG, 'chan-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
