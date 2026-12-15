import type {
  ChannelUiDefaultsVM,
  ChannelCapabilityVM,
  ChannelLiveSessionConfigVM,
  ChannelPostingPolicyVM,
  ThemeKey,
  UserProfileVM,
} from '@iconicedu/shared-types';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { getAccountByAuthUserId } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import { buildUserProfileById } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import {
  getChannelById,
  getChannelCapabilitiesByChannelIds,
  getChannelParticipantsByChannelIds,
} from '@iconicedu/web/lib/channels/queries/channels.query';
import { getAdminLiveSessionConfig } from '@iconicedu/web/lib/admin/live-session-config';
import {
  requireAdminOrgContext,
  throwAdminOrgContextError,
} from '@iconicedu/web/lib/admin/require-admin-org-context';

export type ChannelDetail = {
  ids: { id: string; orgId: string };
  basics: {
    kind: string;
    topic: string;
    iconKey: string | null;
    description: string | null;
    visibility: string;
    purpose: string;
  };
  ui: ChannelUiDefaultsVM & {
    themeKey: ThemeKey | null;
  };
  postingPolicy: ChannelPostingPolicyVM;
  liveSession: ChannelLiveSessionConfigVM;
  lifecycle: {
    status: 'active' | 'archived';
  };
  participants: UserProfileVM[];
  capabilities: ChannelCapabilityVM[];
};

/**
 * One channel for the admin editor. `knownProfiles` are profiles the caller already
 * loaded (everyone who can be added, say): members among them are not looked up again.
 */
export async function getChannelDetail(
  channelId: string,
  knownProfiles: readonly UserProfileVM[] = [],
): Promise<ChannelDetail> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Unauthorized');
  }

  const accountResponse = await getAccountByAuthUserId(supabase, user.id);
  if (!accountResponse.data) {
    throw new Error('Account not found');
  }

  const orgId = accountResponse.data.org_id;
  const authContext = await requireAdminOrgContext(orgId, {
    permission: 'channels.view',
  });
  throwAdminOrgContextError(authContext);

  const channelResponse = await getChannelById(supabase, orgId, channelId);

  if (channelResponse.error) {
    throw new Error(channelResponse.error.message);
  }

  if (!channelResponse.data) {
    throw new Error('Channel not found');
  }

  const [membersResponse, capabilitiesResponse] = await Promise.all([
    getChannelParticipantsByChannelIds(supabase, orgId, [channelId]),
    getChannelCapabilitiesByChannelIds(supabase, orgId, [channelId]),
  ]);

  if ('error' in membersResponse && membersResponse.error) {
    throw new Error(membersResponse.error.message);
  }
  if ('error' in capabilitiesResponse && capabilitiesResponse.error) {
    throw new Error(capabilitiesResponse.error.message);
  }

  const knownById = new Map(knownProfiles.map((profile) => [profile.ids.id, profile]));
  // The editor only names and pictures members, so the rest skip notification settings.
  const participantProfiles = await Promise.all(
    (membersResponse.data ?? []).map(
      (row) =>
        knownById.get(row.profile_id) ??
        buildUserProfileById(supabase, row.profile_id, {
          includeNotificationPreferences: false,
        }),
    ),
  );
  const participants = participantProfiles.filter((profile): profile is UserProfileVM =>
    Boolean(profile),
  );

  const capabilities = (capabilitiesResponse.data ?? [])
    .map((row) => row.capability)
    .filter(Boolean) as ChannelCapabilityVM[];

  return {
    ids: { id: channelResponse.data.id, orgId },
    basics: {
      kind: channelResponse.data.kind,
      topic: channelResponse.data.topic,
      iconKey: channelResponse.data.icon_key ?? null,
      description: channelResponse.data.description ?? null,
      visibility: channelResponse.data.visibility,
      purpose: channelResponse.data.purpose,
    },
    ui: {
      themeKey: (channelResponse.data.ui_theme_key ?? null) as ThemeKey | null,
      ...(channelResponse.data.ui_defaults &&
      typeof channelResponse.data.ui_defaults === 'object'
        ? (channelResponse.data.ui_defaults as Partial<ChannelUiDefaultsVM>)
        : {}),
    },
    postingPolicy: {
      kind: (channelResponse.data.posting_policy_kind ??
        'members-only') as ChannelPostingPolicyVM['kind'],
      allowThreads: channelResponse.data.allow_threads ?? true,
      allowReactions: channelResponse.data.allow_reactions ?? true,
    },
    liveSession: getAdminLiveSessionConfig(channelResponse.data.live_session_config),
    lifecycle: {
      status: channelResponse.data.status === 'archived' ? 'archived' : 'active',
    },
    participants,
    capabilities,
  } satisfies ChannelDetail;
}
