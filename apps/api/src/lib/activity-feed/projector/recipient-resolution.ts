import type {
  ActivityEventRow,
  FamilyLinkRow,
  ProfileRow,
} from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

async function getProfilesByIds(
  supabase: SupabaseServiceClient,
  orgId: string,
  profileIds: string[],
) {
  if (!profileIds.length) {
    return { data: [] as ProfileRow[], error: null };
  }

  return supabase
    .from('profiles')
    .select('*')
    .eq('org_id', orgId)
    .in('id', profileIds)
    .is('deleted_at', null)
    .returns<ProfileRow[]>();
}

async function getProfilesByAccountIds(
  supabase: SupabaseServiceClient,
  orgId: string,
  accountIds: string[],
) {
  if (!accountIds.length) {
    return { data: [] as ProfileRow[], error: null };
  }

  return supabase
    .from('profiles')
    .select('*')
    .eq('org_id', orgId)
    .in('account_id', accountIds)
    .is('deleted_at', null)
    .returns<ProfileRow[]>();
}

async function getFamilyLinksByOrg(supabase: SupabaseServiceClient, orgId: string) {
  return supabase
    .from('family_links')
    .select('*')
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .returns<FamilyLinkRow[]>();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function unique(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

const CHANNEL_SCOPED_LIVE_SESSION_EVENTS = new Set<string>();

const INCLUDE_ACTOR_LIVE_SESSION_EVENTS = new Set<string>();

type UsersOnlyAudienceRule = {
  kind: 'users_only';
  userIds: unknown[];
};

function isUsersOnlyAudienceRule(
  rule: Record<string, unknown>,
): rule is UsersOnlyAudienceRule {
  return rule.kind === 'users_only' && Array.isArray(rule.userIds);
}

function toStringUserIds(values: unknown[]): string[] {
  return values.filter((value): value is string => typeof value === 'string');
}

function applyUsersOnlyRule(
  recipients: string[],
  audienceRules: Record<string, unknown>[],
) {
  const usersOnlyRule = audienceRules.find(isUsersOnlyAudienceRule);

  if (!usersOnlyRule) {
    return unique(recipients);
  }

  const allowedIds = new Set(toStringUserIds(usersOnlyRule.userIds));

  if (!allowedIds.size) {
    return [];
  }

  return unique(recipients.filter((recipientId) => allowedIds.has(recipientId)));
}

function applyRecipientExclusions(
  recipients: string[],
  event: ActivityEventRow,
  audienceRules: Record<string, unknown>[],
) {
  const excludedIds = new Set<string>();

  for (const rule of audienceRules) {
    if (rule.kind !== 'exclude_users' || !Array.isArray(rule.userIds)) {
      continue;
    }

    for (const userId of rule.userIds) {
      if (typeof userId === 'string' && userId) {
        excludedIds.add(userId);
      }
    }
  }

  if (
    event.actor_profile_id &&
    !INCLUDE_ACTOR_LIVE_SESSION_EVENTS.has(event.event_type)
  ) {
    excludedIds.add(event.actor_profile_id);
  }

  if (!excludedIds.size) {
    return unique(recipients);
  }

  return unique(recipients.filter((recipientId) => !excludedIds.has(recipientId)));
}

async function loadGuardianProfileIdsForChildProfileIds(
  supabase: SupabaseServiceClient,
  orgId: string,
  childProfileIds: string[],
) {
  if (!childProfileIds.length) {
    return [];
  }

  const childProfilesResponse = await getProfilesByIds(supabase, orgId, childProfileIds);
  if ('error' in childProfilesResponse && childProfilesResponse.error) {
    throw new Error(childProfilesResponse.error.message);
  }

  const childAccountIds = (childProfilesResponse.data ?? [])
    .filter((profile) => profile.kind === 'child')
    .map((profile) => profile.account_id);

  if (!childAccountIds.length) {
    return [];
  }

  const familyLinksResponse = await getFamilyLinksByOrg(supabase, orgId);
  if ('error' in familyLinksResponse && familyLinksResponse.error) {
    throw new Error(familyLinksResponse.error.message);
  }

  const guardianAccountIds = (familyLinksResponse.data ?? [])
    .filter((link: FamilyLinkRow) => childAccountIds.includes(link.child_account_id))
    .map((link: FamilyLinkRow) => link.guardian_account_id);

  if (!guardianAccountIds.length) {
    return [];
  }

  const guardianProfilesResponse = await getProfilesByAccountIds(
    supabase,
    orgId,
    unique(guardianAccountIds),
  );
  if ('error' in guardianProfilesResponse && guardianProfilesResponse.error) {
    throw new Error(guardianProfilesResponse.error.message);
  }

  return unique(
    (guardianProfilesResponse.data ?? []).map((profile: ProfileRow) => profile.id),
  );
}

async function resolveLearningSpaceRecipients(
  supabase: SupabaseServiceClient,
  orgId: string,
  learningSpaceId: string,
) {
  const participantsResponse = await supabase
    .from('learning_space_participants')
    .select('profile_id')
    .eq('org_id', orgId)
    .eq('learning_space_id', learningSpaceId)
    .is('deleted_at', null)
    .returns<Array<{ profile_id: string }>>();

  if (participantsResponse.error) {
    throw new Error(participantsResponse.error.message);
  }

  const participantIds = unique(
    (participantsResponse.data ?? []).map((row) => row.profile_id),
  );
  const guardianIds = await loadGuardianProfileIdsForChildProfileIds(
    supabase,
    orgId,
    participantIds,
  );
  return unique([...participantIds, ...guardianIds]);
}

async function resolveChannelRecipients(
  supabase: SupabaseServiceClient,
  orgId: string,
  channelId: string,
) {
  const membersResponse = await supabase
    .from('channel_members')
    .select('profile_id')
    .eq('org_id', orgId)
    .eq('channel_id', channelId)
    .is('deleted_at', null)
    .returns<Array<{ profile_id: string }>>();

  if (membersResponse.error) {
    throw new Error(membersResponse.error.message);
  }

  const memberIds = unique((membersResponse.data ?? []).map((row) => row.profile_id));
  const guardianIds = await loadGuardianProfileIdsForChildProfileIds(
    supabase,
    orgId,
    memberIds,
  );
  return unique([...memberIds, ...guardianIds]);
}

/** Someone who blocked the sender can't see their community posts, so hears of none. */
async function withoutBlockers(
  supabase: SupabaseServiceClient,
  event: ActivityEventRow,
  channelId: string,
  recipients: string[],
): Promise<string[]> {
  if (!event.actor_profile_id || !recipients.length) return recipients;
  const channel = await supabase
    .from('channels')
    .select('purpose')
    .eq('id', channelId)
    .maybeSingle<{ purpose: string }>();
  if (channel.error) throw new Error(channel.error.message);
  if (channel.data?.purpose !== 'community') return recipients;
  const sender = await supabase
    .from('profiles')
    .select('account_id')
    .eq('id', event.actor_profile_id)
    .maybeSingle<{ account_id: string | null }>();
  if (sender.error) throw new Error(sender.error.message);
  if (!sender.data?.account_id) return recipients;
  const blocks = await supabase
    .from('member_blocks')
    .select('blocker_account_id')
    .eq('org_id', event.org_id)
    .eq('blocked_account_id', sender.data.account_id)
    .returns<Array<{ blocker_account_id: string }>>();
  if (blocks.error) throw new Error(blocks.error.message);
  if (!blocks.data?.length) return recipients;
  const blockers = await getProfilesByAccountIds(
    supabase,
    event.org_id,
    blocks.data.map((row) => row.blocker_account_id),
  );
  if ('error' in blockers && blockers.error) throw new Error(blockers.error.message);
  const ids = new Set((blockers.data ?? []).map((profile: ProfileRow) => profile.id));
  return recipients.filter((id) => !ids.has(id));
}

export async function resolveRecipientsForActivityEvent(
  supabase: SupabaseServiceClient,
  event: ActivityEventRow,
) {
  const scope = asRecord(event.scope);
  const payload = asRecord(event.payload);
  const audienceRules = (
    Array.isArray(event.audience_rules) ? event.audience_rules : []
  ).filter(
    (rule): rule is Record<string, unknown> =>
      Boolean(rule) && typeof rule === 'object' && !Array.isArray(rule),
  );
  const scopeKind = typeof scope.kind === 'string' ? scope.kind : 'global';
  let scopedRecipients: string[] = [];

  const payloadChannelId =
    typeof payload.channelId === 'string' ? payload.channelId : null;
  const prefersChannelRecipients =
    scopeKind === 'learning_space' &&
    CHANNEL_SCOPED_LIVE_SESSION_EVENTS.has(event.event_type) &&
    Boolean(payloadChannelId);

  if (scopeKind === 'user' && typeof scope.userId === 'string') {
    scopedRecipients = [scope.userId];
  } else if (prefersChannelRecipients && payloadChannelId) {
    scopedRecipients = await resolveChannelRecipients(
      supabase,
      event.org_id,
      payloadChannelId,
    );
  } else if (
    scopeKind === 'learning_space' &&
    typeof scope.learningSpaceId === 'string'
  ) {
    scopedRecipients = await resolveLearningSpaceRecipients(
      supabase,
      event.org_id,
      scope.learningSpaceId,
    );
  } else if (scopeKind === 'channel' && typeof scope.channelId === 'string') {
    scopedRecipients = await resolveChannelRecipients(
      supabase,
      event.org_id,
      scope.channelId,
    );
  } else {
    const usersOnlyRule = audienceRules.find(isUsersOnlyAudienceRule);
    scopedRecipients = usersOnlyRule ? toStringUserIds(usersOnlyRule.userIds) : [];
  }

  const usersOnlyScoped = applyUsersOnlyRule(scopedRecipients, audienceRules);
  const recipients = applyRecipientExclusions(usersOnlyScoped, event, audienceRules);
  const messageChannelId =
    payloadChannelId ?? (typeof scope.channelId === 'string' ? scope.channelId : null);
  return event.event_type.startsWith('message.') && messageChannelId
    ? withoutBlockers(supabase, event, messageChannelId, recipients)
    : recipients;
}
