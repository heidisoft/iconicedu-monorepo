import type {
  ConversationAccessVM,
  DirectMessageContact,
  OrgMemberPolicies,
} from '@iconicedu/shared-types';
import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import {
  COMMUNITY_RULES_VERSION,
  CONVERSATION_REFUSAL_MESSAGES,
  type ChannelDirectoryEntryVM,
} from '@iconicedu/shared-types';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { audienceOf } from '@iconicedu/api/modules/channels/admin-channels.service';
import {
  assertConversationAccess,
  resolveConversationAccess,
} from '@iconicedu/api/lib/conversations/conversation-access';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { isBlockedPair } from '@iconicedu/api/lib/community/community-posts';
import { enforceRateLimit } from '@iconicedu/api/lib/org/rate-limit';
import { addOnEnabled } from '@iconicedu/api/lib/org/add-ons';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { ThreadsService } from '@iconicedu/api/modules/threads/threads.service';
import { LearningSpaceLifecycleService } from '@iconicedu/api/modules/spaces/learning-space-lifecycle.service';

type DmParticipant = {
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  account_id?: string | null;
  avatar_url: string | null;
  avatar_seed: string | null;
  timezone?: string | null;
  city?: string | null;
  country_code?: string | null;
  country_name?: string | null;
  kind?: string | null;
  ui_theme_key?: string | null;
};

type ChannelListItem = {
  id: string;
  org_id: string;
  topic: string | null;
  description: string | null;
  kind: string;
  updated_at: string;
  unread_count: number;
  thread_unread_count: number;
  is_manually_unread?: boolean;
  last_message_text: string | null;
  last_message_at: string | null;
  last_message_sender: string | null;
  /** True when the last message was sent by the requesting profile. */
  last_message_is_mine?: boolean;
  icon_key?: string | null;
  themeKey?: string | null;
  messageUiThemeKey?: 'classic' | 'feed' | null;
  /** The channel's display settings as stored, such as the info sheet's hidden tabs. */
  ui_defaults?: unknown;
  purpose?: string | null;
  participants?: DmParticipant[];
  is_supervised?: boolean;
  supervised_child_name?: string | null;
  is_learning_space?: boolean;
  is_support?: boolean;
  /** Archived DM: readable history, no new messages, edits, or reactions. */
  is_archived?: boolean;
  student_profiles?: Array<{ name: string; themeKey?: string | null }>;
  participant_profiles?: Array<{
    name: string;
    kind: 'educator' | 'guardian' | 'child' | 'staff' | 'system';
    themeKey?: string | null;
  }>;
};

/** Direct and group messages are listed, opened and supervised the same way. */
const DIRECT_KINDS = ['dm', 'group_dm'];

/** DM lists show active DMs; a detail lookup also opens archived history. */
function dmStatusesFor(channelId: string | undefined): string[] {
  return channelId ? ['active', 'archived'] : ['active'];
}

type LastMessageInfo = {
  text: string | null;
  at: string | null;
  sender: string | null;
  senderProfileId: string | null;
};

type ChannelMemberProfileItem = {
  id: string;
  name: string;
  avatarSeed: string | null;
  avatarUrl: string | null;
  themeKey: string | null;
  role: string | null;
  accountId: string | null;
  bio: string | null;
  email: string | null;
  timezone: string | null;
};

type ChannelMemberProfileRow = {
  profile_id: string | null;
  profile:
    | {
        account_id?: string | null;
        display_name?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        avatar_url?: string | null;
        avatar_seed?: string | null;
        kind?: string | null;
        bio?: string | null;
        timezone?: string | null;
        ui_theme_key?: string | null;
      }
    | Array<{
        account_id?: string | null;
        display_name?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        avatar_url?: string | null;
        avatar_seed?: string | null;
        kind?: string | null;
        bio?: string | null;
        timezone?: string | null;
        ui_theme_key?: string | null;
      }>
    | null;
};

type DirectMessageChannelResult = {
  channelId: string;
  topic: string;
  avatarSeed: string | null;
  avatarUrl: string | null;
  avatarRole: string | null;
  avatarTimezone: string | null;
  avatarCity: string | null;
  avatarCountryCode: string | null;
  avatarCountryName: string | null;
  avatarThemeKey: string | null;
};

type ProfileActorRow = {
  id: string;
  org_id: string;
  account_id: string | null;
};

const PREVIEW_LABELS: Record<string, string> = {
  image: 'Image',
  file: 'File',
  'audio-recording': 'Voice message',
  'lesson-assignment': 'Assignment',
  'homework-submission': 'Homework submitted',
  'progress-update': 'Progress update',
  'event-reminder': 'Event reminder',
  'session-summary': 'Session summary',
  'session-complete': 'Session complete',
  'session-booking': 'Session booked',
  'payment-reminder': 'Payment reminder',
  'feedback-request': 'Feedback request',
};

function resolveMessageUiThemeKey(uiDefaults: unknown): 'classic' | 'feed' | null {
  if (!uiDefaults || typeof uiDefaults !== 'object' || Array.isArray(uiDefaults)) {
    return null;
  }
  const value = (uiDefaults as { messageUiThemeKey?: unknown }).messageUiThemeKey;
  return value === 'classic' || value === 'feed' ? value : null;
}

const TUTOR_CONTACT_KINDS = new Set(['child', 'guardian']);

type DirectMessageParty = {
  id: string;
  account_id?: string | null;
  kind?: string | null;
};

/**
 * Whether `from` may start a direct message with `to`: the same people
 * getDirectMessageContacts lists, so knowing someone's id is not enough to write to them.
 * Staff may message anyone. Everyone else needs an active class or family connection and
 * has to be allowed by the organization's messaging rules. A student is only messaged by
 * an adult when a guardian is linked who can see the conversation.
 */
export async function mayStartDirectMessage(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
  from: DirectMessageParty,
  to: DirectMessageParty,
): Promise<boolean> {
  if (await isBlockedPair(supabase, orgId, from.account_id, to.account_id)) return false;
  if (from.kind !== 'staff') {
    const { messaging } = await loadOrgMemberPolicies(supabase, orgId);
    if (!messagingRuleAllows(messaging, from.kind, to.kind)) return false;

    // A tutor or parent who also has a staff role may reach colleagues, parents and
    // tutors, but their own class and family rules still apply.
    const needsConnection =
      to.kind === 'child' ||
      resolveTutorContactPair(from, to) !== null ||
      !(await hasRosterReadRole({ supabase, orgId, profileId: from.id }));
    if (needsConnection) {
      const { data, error } = await supabase.rpc('direct_message_connected_profile_ids', {
        p_org_id: orgId,
        p_profile_id: from.id,
      });
      if (error) throw new InternalServerErrorException(error.message);
      if (!((data ?? []) as string[]).includes(to.id)) return false;
    }
  }

  const student = from.kind === 'child' ? from : to.kind === 'child' ? to : null;
  if (!student) return true;
  if (!student.account_id) return false;
  const { data, error } = await supabase
    .from('family_links')
    .select('id')
    .eq('org_id', orgId)
    .eq('child_account_id', student.account_id)
    .is('deleted_at', null)
    .limit(1);
  if (error) throw new InternalServerErrorException(error.message);
  return Boolean(data?.length);
}

/**
 * Before a new conversation is created: not while their posting is paused, and not more
 * in a day than a person starts by hand. Opening one that exists never comes here.
 */
export async function assertMayOpenConversation(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
  from: DirectMessageParty,
): Promise<void> {
  if (!from.account_id) return;
  const { data: restricted, error } = await supabase.rpc('is_posting_restricted', {
    _org_id: orgId,
    _account_id: from.account_id,
  });
  if (error) throw new InternalServerErrorException(error.message);
  if (restricted === true) {
    throw new ForbiddenException(CONVERSATION_REFUSAL_MESSAGES.restricted);
  }
  await enforceRateLimit(
    supabase,
    from.account_id,
    from.kind === 'staff' ? 'conversation.start.staff' : 'conversation.start',
  );
}

/**
 * The messaging rules by kind of profile alone. Under `tutors_and_family` a student may
 * message a parent only if it is their own, which the connection check makes sure of.
 */
function messagingRuleAllows(
  messaging: OrgMemberPolicies['messaging'],
  from: string | null | undefined,
  to: string | null | undefined,
): boolean {
  if (from === 'educator') return to !== 'educator' || messaging.tutorDirectMessages;
  if (from !== 'child') return true;
  switch (messaging.studentDirectMessages) {
    case 'anyone':
      return true;
    case 'none':
      return false;
    case 'tutors_and_family':
      return to === 'educator' || to === 'guardian';
  }
}

/**
 * Educator <-> child/guardian DMs are only allowed while an active class
 * connects the pair (public.tutor_contact_has_active_class). Other pairs
 * (staff, tutor <-> tutor, family) are not class-scoped.
 */
export function resolveTutorContactPair(
  a: { id: string; kind?: string | null },
  b: { id: string; kind?: string | null },
): { educatorProfileId: string; contactProfileId: string } | null {
  if (a.kind === 'educator' && TUTOR_CONTACT_KINDS.has(b.kind ?? '')) {
    return { educatorProfileId: a.id, contactProfileId: b.id };
  }
  if (b.kind === 'educator' && TUTOR_CONTACT_KINDS.has(a.kind ?? '')) {
    return { educatorProfileId: b.id, contactProfileId: a.id };
  }
  return null;
}

function isDmChannelUniqueConflict(error: { code?: string; message?: string }) {
  return (
    error.code === '23505' &&
    ((error.message ?? '').includes('channels_org_dm_key_uniq') ||
      (error.message ?? '').includes('duplicate key value'))
  );
}

function addChannelMemberProfileRows(
  rows: ChannelMemberProfileRow[] | null | undefined,
  output: Map<string, ChannelMemberProfileItem>,
) {
  for (const row of rows ?? []) {
    const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
    if (!row.profile_id || !profile || output.has(row.profile_id)) continue;

    const name =
      profile.display_name?.trim() ||
      [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
    if (!name) continue;

    output.set(row.profile_id, {
      id: String(row.profile_id),
      name,
      avatarSeed: profile.avatar_seed ? String(profile.avatar_seed) : name,
      avatarUrl: profile.avatar_url ? String(profile.avatar_url) : null,
      role: profile.kind ? String(profile.kind) : null,
      accountId: profile.account_id ? String(profile.account_id) : null,
      bio: profile.bio ? String(profile.bio) : null,
      email: null,
      timezone: profile.timezone ? String(profile.timezone) : null,
      themeKey: profile.ui_theme_key ? String(profile.ui_theme_key) : null,
    });
  }
}

async function hasRosterReadRole(input: {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  orgId: string;
  profileId: string;
}): Promise<boolean> {
  const profileResponse = await input.supabase
    .from('profiles')
    .select('account_id, kind')
    .eq('org_id', input.orgId)
    .eq('id', input.profileId)
    .is('deleted_at', null)
    .maybeSingle<{ account_id: string | null; kind: string | null }>();

  if (profileResponse.error) {
    throw new InternalServerErrorException(profileResponse.error.message);
  }

  const accountId = profileResponse.data?.account_id ?? null;
  if (!accountId) return false;
  if (profileResponse.data?.kind === 'staff') return true;

  const [roleResponse, accountResponse] = await Promise.all([
    input.supabase
      .from('user_roles')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('account_id', accountId)
      .in('role_key', ['owner', 'admin', 'staff'])
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ id: string }>(),
    input.supabase
      .from('accounts')
      .select('id')
      .eq('id', accountId)
      .eq('org_id', input.orgId)
      .in('primary_role', ['owner', 'admin', 'staff'])
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ id: string }>(),
  ]);

  if (roleResponse.error) {
    throw new InternalServerErrorException(roleResponse.error.message);
  }
  if (accountResponse.error) {
    throw new InternalServerErrorException(accountResponse.error.message);
  }

  return Boolean(roleResponse.data?.id || accountResponse.data?.id);
}

export async function canAccessProfileAsActor(input: {
  sessionSupabase: ReturnType<typeof createSupabaseSessionClient>;
  serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
  orgId: string;
  profile: ProfileActorRow;
}): Promise<boolean> {
  if (!input.profile.account_id) return false;

  const { data: authUser, error: authError } = await input.sessionSupabase.auth.getUser();
  if (authError) throw new InternalServerErrorException(authError.message);

  const authUserId = authUser?.user?.id;
  if (!authUserId) return false;

  const { data: account, error: accountError } = await input.serviceSupabase
    .from('accounts')
    .select('id')
    .eq('auth_user_id', authUserId)
    .eq('org_id', input.orgId)
    // A suspended person can neither look people up nor start a conversation.
    .eq('status', 'active')
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();
  if (accountError) throw new InternalServerErrorException(accountError.message);
  if (!account) return false;

  if (account.id === input.profile.account_id) return true;

  const { data: familyLink, error: familyLinkError } = await input.serviceSupabase
    .from('family_links')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('guardian_account_id', account.id)
    .eq('child_account_id', input.profile.account_id)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();
  if (familyLinkError) throw new InternalServerErrorException(familyLinkError.message);

  return Boolean(familyLink);
}

function buildDirectMessageChannelResult(
  channelId: string,
  targetProfile: {
    id: string;
    display_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    avatar_url?: string | null;
    avatar_seed?: string | null;
    timezone?: string | null;
    country_code?: string | null;
    country_name?: string | null;
    kind?: string | null;
    ui_theme_key?: string | null;
  },
): DirectMessageChannelResult {
  const topic =
    targetProfile.display_name?.trim() ||
    [targetProfile.first_name, targetProfile.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    'Direct Message';

  return {
    channelId,
    topic,
    avatarSeed: targetProfile.avatar_seed ?? targetProfile.id,
    avatarUrl: targetProfile.avatar_url ?? null,
    avatarRole: targetProfile.kind ?? null,
    avatarTimezone: targetProfile.timezone ?? null,
    // Another member's city is theirs to keep (20261230060000); the field stays for old apps.
    avatarCity: null,
    avatarCountryCode: targetProfile.country_code ?? null,
    avatarCountryName: targetProfile.country_name ?? null,
    avatarThemeKey: targetProfile.ui_theme_key ?? null,
  };
}

function requireIds(input: { orgId: string; profileId: string; channelId: string }) {
  if (!input.orgId || !input.profileId || !input.channelId) {
    throw new BadRequestException('orgId, profileId and channelId are required');
  }
}

@Injectable()
export class ChannelsService {
  constructor(
    private readonly threadsService: ThreadsService,
    private readonly learningSpaceLifecycle: LearningSpaceLifecycleService,
  ) {}

  private async fetchLastMessages(
    accessToken: string,
    channelIds: string[],
  ): Promise<Map<string, LastMessageInfo>> {
    if (!channelIds.length) return new Map();
    const supabase = createSupabaseSessionClient(accessToken);

    const { data: msgRows, error } = await supabase
      .from('messages')
      .select(
        'id, channel_id, type, created_at, sender_profile_id, sender:profiles!sender_profile_id(display_name, first_name, last_name)',
      )
      .in('channel_id', channelIds)
      .is('deleted_at', null)
      .is('thread_parent_id', null)
      .order('created_at', { ascending: false })
      .limit(channelIds.length * 3);
    if (error) throw new InternalServerErrorException(error.message);
    if (!msgRows?.length) return new Map();

    const latestByChannel = new Map<string, Record<string, unknown>>();
    for (const row of msgRows as Record<string, unknown>[]) {
      const channelId = row.channel_id as string;
      if (!latestByChannel.has(channelId)) latestByChannel.set(channelId, row);
    }

    const textMessageIds = Array.from(latestByChannel.values())
      .filter((row) => row.type === 'text')
      .map((row) => row.id as string);

    const textByMessageId = new Map<string, string>();
    if (textMessageIds.length) {
      const { data: textRows, error: textError } = await supabase
        .from('message_text')
        .select('message_id, payload')
        .in('message_id', textMessageIds);
      if (textError) throw new InternalServerErrorException(textError.message);

      for (const row of (textRows ?? []) as Array<{
        message_id: string;
        payload: Record<string, unknown>;
      }>) {
        const text = (row.payload?.text as string | undefined)?.trim();
        if (text) textByMessageId.set(row.message_id, text);
      }
    }

    const result = new Map<string, LastMessageInfo>();
    for (const [channelId, row] of latestByChannel) {
      const sender = row.sender as {
        display_name?: string | null;
        first_name?: string | null;
        last_name?: string | null;
      } | null;
      result.set(channelId, {
        text:
          row.type === 'text'
            ? (textByMessageId.get(row.id as string) ?? null)
            : (PREVIEW_LABELS[(row.type as string) ?? ''] ?? null),
        at: (row.created_at as string) ?? null,
        sender: sender
          ? sender.display_name?.trim() ||
            [sender.first_name, sender.last_name].filter(Boolean).join(' ') ||
            null
          : null,
        senderProfileId: (row.sender_profile_id as string | null) ?? null,
      });
    }

    return result;
  }

  async getDirectMessageContacts(
    accessToken: string,
    input: {
      orgId: string;
      profileId: string;
      /**
       * List everyone the person may message: colleagues for staff; class staff,
       * students and family for the rest. Opt-in because released mobile builds label
       * every contact that is not a parent as a tutor.
       */
      includeAll?: boolean;
    },
  ): Promise<DirectMessageContact[]> {
    if (!isUUID(input.orgId) || !isUUID(input.profileId)) {
      throw new BadRequestException('Valid orgId and profileId are required');
    }
    const service = createSupabaseServiceClient();
    const { data: actor, error } = await service
      .from('profiles')
      .select('id, org_id, account_id, kind')
      .eq('id', input.profileId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null)
      .maybeSingle<ProfileActorRow & { kind: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (
      !actor ||
      !(await canAccessProfileAsActor({
        sessionSupabase: createSupabaseSessionClient(accessToken),
        serviceSupabase: service,
        orgId: input.orgId,
        profile: actor,
      }))
    )
      throw new ForbiddenException('Profile access denied');
    const staff = await hasRosterReadRole({ supabase: service, ...input });
    // Staff profiles may message anyone. Others, even with a staff role, act as the
    // tutor, parent or student they are, as starting the conversation will check.
    const connections =
      input.includeAll && actor.kind !== 'staff'
        ? await this.loadMessageConnections(service, input.orgId, actor)
        : null;
    if (connections && !staff && !connections.ids.size) return [];
    const kinds = connections
      ? ['guardian', 'educator', 'staff', 'child']
      : staff
        ? ['guardian', 'educator', ...(input.includeAll ? ['staff'] : [])]
        : actor.kind === 'guardian'
          ? ['educator']
          : actor.kind === 'educator'
            ? ['guardian']
            : [];
    if (!kinds.length) return [];
    const contacts: DirectMessageContact[] = [];
    // Page through the directory rather than silently truncating at PostgREST's limit.
    for (let offset = 0; ; offset += 200) {
      const { data: candidates, error: candidateError } = await service
        .from('profiles')
        // Only people who finished onboarding: a role picked mid-signup creates a
        // nameless profile that nobody can usefully message yet.
        .select(
          'id, kind, display_name, first_name, last_name, account:accounts!profiles_account_id_fkey!inner(id)',
        )
        .eq('org_id', input.orgId)
        .in('kind', kinds)
        .neq('id', input.profileId)
        .is('deleted_at', null)
        .not('account.onboarding_completed_at', 'is', null)
        .is('account.deleted_at', null)
        .order('id')
        .range(offset, offset + 199);
      if (candidateError) throw new InternalServerErrorException(candidateError.message);
      const named = (candidates ?? []).flatMap((candidate) => {
        const name =
          candidate.display_name?.trim() ||
          [candidate.first_name, candidate.last_name].filter(Boolean).join(' ').trim();
        return name ? [{ ...candidate, name }] : [];
      });
      // Bound concurrent policy checks to avoid one network round-trip per contact in series.
      for (let start = 0; start < named.length; start += 10) {
        const eligible = await Promise.all(
          named
            .slice(start, start + 10)
            .map(async (candidate): Promise<DirectMessageContact | null> => {
              if (connections) {
                const needsConnection =
                  !staff ||
                  candidate.kind === 'child' ||
                  resolveTutorContactPair(actor, candidate) !== null;
                if (needsConnection && !connections.ids.has(candidate.id)) return null;
                if (!connections.allows(candidate.kind)) return null;
              } else if (!staff) {
                const pair = resolveTutorContactPair(actor, candidate);
                if (!pair) return null;
                const { data: connected, error: connectionError } = await service.rpc(
                  'tutor_contact_has_active_class',
                  {
                    p_org_id: input.orgId,
                    p_educator_profile_id: pair.educatorProfileId,
                    p_contact_profile_id: pair.contactProfileId,
                  },
                );
                if (connectionError)
                  throw new InternalServerErrorException(connectionError.message);
                if (connected !== true) return null;
              }
              return {
                id: candidate.id,
                kind: candidate.kind as DirectMessageContact['kind'],
                name: candidate.name,
              };
            }),
        );
        contacts.push(
          ...eligible.filter(
            (contact): contact is DirectMessageContact => contact !== null,
          ),
        );
      }
      if (!candidates || candidates.length < 200) break;
    }
    return contacts.sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }

  /** People an active class or family connects, and what the messaging rules allow. */
  private async loadMessageConnections(
    service: ReturnType<typeof createSupabaseServiceClient>,
    orgId: string,
    actor: ProfileActorRow & { kind: string },
  ): Promise<{ ids: Set<string>; allows: (kind: string) => boolean }> {
    const [{ messaging }, { data, error }] = await Promise.all([
      loadOrgMemberPolicies(service, orgId),
      service.rpc('direct_message_connected_profile_ids', {
        p_org_id: orgId,
        p_profile_id: actor.id,
      }),
    ]);
    if (error) throw new InternalServerErrorException(error.message);
    return {
      ids: new Set((data ?? []) as string[]),
      // The parents connected to a student are always their own.
      allows: (kind) => messagingRuleAllows(messaging, actor.kind, kind),
    };
  }

  async getDirectMessages(
    accessToken: string,
    input: {
      orgId: string;
      profileId: string;
      accountId: string;
      /** Detail lookup: only this DM, archived ones included (read-only history). */
      channelId?: string;
    },
  ): Promise<ChannelListItem[]> {
    if (!input.orgId || !input.profileId || !input.accountId) return [];
    const supabase = createSupabaseSessionClient(accessToken);

    const { data: myMemberships, error: myError } = await supabase
      .from('channel_members')
      .select('channel_id')
      .eq('profile_id', input.profileId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (myError) throw new InternalServerErrorException(myError.message);
    if (!myMemberships?.length) return [];

    const userChannelIds = myMemberships
      .map((membership) => membership.channel_id as string)
      .filter((channelId) => !input.channelId || channelId === input.channelId);
    if (!userChannelIds.length) return [];
    const { data: chRows, error: chError } = await supabase
      .from('channels')
      .select('id, org_id, topic, description, kind, status, updated_at, ui_defaults')
      .in('id', userChannelIds)
      .eq('org_id', input.orgId)
      .in('kind', DIRECT_KINDS)
      .in('status', dmStatusesFor(input.channelId))
      .is('deleted_at', null)
      .order('updated_at', { ascending: false });
    if (chError) throw new InternalServerErrorException(chError.message);
    if (!chRows?.length) return [];

    const channelIds = chRows.map((channel) => channel.id);
    const [
      { data: memberRows, error: memberError },
      { data: readStateRows, error: readStateError },
      { data: threadReadStateRows, error: threadReadStateError },
      lastMessages,
    ] = await Promise.all([
      supabase
        .from('channel_members')
        .select(
          'channel_id, profile_id, profile:profiles!profile_id(id, account_id, display_name, first_name, last_name, avatar_url, avatar_seed, timezone, country_code, country_name, kind, ui_theme_key)',
        )
        .in('channel_id', channelIds)
        .is('deleted_at', null),
      supabase
        .from('channel_read_state')
        .select('channel_id, unread_count, manually_marked_unread')
        .eq('account_id', input.accountId)
        .in('channel_id', channelIds)
        .is('thread_id', null)
        .is('deleted_at', null),
      supabase
        .from('channel_read_state')
        .select('channel_id, unread_count')
        .eq('account_id', input.accountId)
        .in('channel_id', channelIds)
        .not('thread_id', 'is', null)
        .is('deleted_at', null),
      this.fetchLastMessages(accessToken, channelIds),
    ]);
    if (memberError) throw new InternalServerErrorException(memberError.message);
    if (readStateError) throw new InternalServerErrorException(readStateError.message);
    if (threadReadStateError)
      throw new InternalServerErrorException(threadReadStateError.message);

    const readStateByChannelId = new Map(
      (readStateRows ?? []).map((row) => [
        row.channel_id as string,
        row.unread_count ?? 0,
      ]),
    );
    const manuallyUnreadByChannelId = new Map(
      (readStateRows ?? []).map((row) => [
        row.channel_id as string,
        row.manually_marked_unread === true,
      ]),
    );
    const threadUnreadByChannelId = new Map<string, number>();
    for (const row of threadReadStateRows ?? []) {
      const channelId = row.channel_id as string;
      const unreadCount = Math.max(0, row.unread_count ?? 0);
      threadUnreadByChannelId.set(
        channelId,
        (threadUnreadByChannelId.get(channelId) ?? 0) + unreadCount,
      );
    }
    const participantMap = new Map<string, DmParticipant[]>();
    for (const member of memberRows ?? []) {
      const profile = member.profile as unknown as DmParticipant | null;
      if (!profile || member.profile_id === input.profileId) continue;
      const list = participantMap.get(member.channel_id as string) ?? [];
      list.push(profile);
      participantMap.set(member.channel_id as string, list);
    }

    return chRows.map((channel) => {
      const last = lastMessages.get(channel.id);
      return {
        id: channel.id,
        org_id: channel.org_id,
        topic: channel.topic ?? null,
        description: channel.description ?? null,
        kind: channel.kind,
        updated_at: channel.updated_at,
        unread_count: Math.max(0, readStateByChannelId.get(channel.id) ?? 0),
        thread_unread_count: Math.max(0, threadUnreadByChannelId.get(channel.id) ?? 0),
        is_manually_unread: manuallyUnreadByChannelId.get(channel.id) ?? false,
        last_message_text: last?.text ?? null,
        last_message_at: last?.at ?? null,
        last_message_sender: last?.sender ?? null,
        last_message_is_mine:
          last?.senderProfileId != null
            ? last.senderProfileId === input.profileId
            : undefined,
        participants: participantMap.get(channel.id) ?? [],
        messageUiThemeKey: resolveMessageUiThemeKey(channel.ui_defaults) ?? 'classic',
        is_archived: channel.status === 'archived',
      };
    });
  }

  async getSupervisedDirectMessages(
    accessToken: string,
    input: {
      orgId: string;
      guardianAccountId: string;
      guardianProfileId: string;
      /** Detail lookup: only this DM, archived ones included (read-only history). */
      channelId?: string;
    },
  ): Promise<ChannelListItem[]> {
    if (!input.orgId || !input.guardianAccountId || !input.guardianProfileId) return [];
    const supabase = createSupabaseSessionClient(accessToken);

    const { data: links, error: linksError } = await supabase
      .from('family_links')
      .select('child_account_id')
      .eq('guardian_account_id', input.guardianAccountId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (linksError) throw new InternalServerErrorException(linksError.message);
    if (!links?.length) return [];

    const childAccountIds = links
      .map((link) => link.child_account_id as string)
      .filter(Boolean);
    const { data: childProfiles, error: childProfilesError } = await supabase
      .from('profiles')
      .select('id, display_name, first_name, last_name, account_id')
      .in('account_id', childAccountIds)
      .is('deleted_at', null);
    if (childProfilesError)
      throw new InternalServerErrorException(childProfilesError.message);
    if (!childProfiles?.length) return [];

    const { data: guardianMemberships, error: gmError } = await supabase
      .from('channel_members')
      .select('channel_id')
      .eq('profile_id', input.guardianProfileId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (gmError) throw new InternalServerErrorException(gmError.message);
    const guardianChannelIds = new Set(
      (guardianMemberships ?? []).map((membership) => membership.channel_id as string),
    );

    const results: ChannelListItem[] = [];
    for (const child of childProfiles as Array<Record<string, unknown>>) {
      const childName =
        (child.display_name as string | null)?.trim() ||
        [child.first_name, child.last_name].filter(Boolean).join(' ').trim() ||
        'Child';

      const { data: childMemberships, error: cmError } = await supabase
        .from('channel_members')
        .select('channel_id')
        .eq('profile_id', child.id as string)
        .eq('org_id', input.orgId)
        .is('deleted_at', null);
      if (cmError) throw new InternalServerErrorException(cmError.message);

      const childOnlyChannelIds = (childMemberships ?? [])
        .map((membership) => membership.channel_id as string)
        .filter((id) => !guardianChannelIds.has(id))
        .filter((id) => !input.channelId || id === input.channelId);
      if (!childOnlyChannelIds.length) continue;

      const { data: chRows, error: channelsError } = await supabase
        .from('channels')
        .select('id, org_id, topic, description, kind, status, updated_at, ui_defaults')
        .in('id', childOnlyChannelIds)
        .eq('org_id', input.orgId)
        .in('kind', DIRECT_KINDS)
        .in('status', dmStatusesFor(input.channelId))
        .is('deleted_at', null)
        .order('updated_at', { ascending: false });
      if (channelsError) throw new InternalServerErrorException(channelsError.message);
      if (!chRows?.length) continue;

      const channelIds = chRows.map((channel) => channel.id);
      const [
        { data: readStateRows, error: readError },
        { data: threadReadStateRows, error: threadReadError },
        { data: memberRows, error: memberError },
      ] = await Promise.all([
        supabase
          .from('channel_read_state')
          .select('channel_id, unread_count, manually_marked_unread')
          .eq('account_id', child.account_id as string)
          .in('channel_id', channelIds)
          .is('thread_id', null)
          .is('deleted_at', null),
        supabase
          .from('channel_read_state')
          .select('channel_id, unread_count')
          .eq('account_id', child.account_id as string)
          .in('channel_id', channelIds)
          .not('thread_id', 'is', null)
          .is('deleted_at', null),
        supabase
          .from('channel_members')
          .select(
            'channel_id, profile_id, profile:profiles!profile_id(id, account_id, display_name, first_name, last_name, avatar_url, avatar_seed, timezone, country_code, country_name, kind, ui_theme_key)',
          )
          .in('channel_id', channelIds)
          .is('deleted_at', null),
      ]);
      if (readError) throw new InternalServerErrorException(readError.message);
      if (threadReadError)
        throw new InternalServerErrorException(threadReadError.message);
      if (memberError) throw new InternalServerErrorException(memberError.message);

      const readStateByChannelId = new Map(
        (readStateRows ?? []).map((row) => [
          row.channel_id as string,
          row.unread_count ?? 0,
        ]),
      );
      const manuallyUnreadByChannelId = new Map(
        (readStateRows ?? []).map((row) => [
          row.channel_id as string,
          row.manually_marked_unread === true,
        ]),
      );
      const threadUnreadByChannelId = new Map<string, number>();
      for (const row of threadReadStateRows ?? []) {
        const channelId = row.channel_id as string;
        const unreadCount = Math.max(0, row.unread_count ?? 0);
        threadUnreadByChannelId.set(
          channelId,
          (threadUnreadByChannelId.get(channelId) ?? 0) + unreadCount,
        );
      }
      const participantsMap = new Map<string, DmParticipant[]>();
      for (const member of memberRows ?? []) {
        const profile = Array.isArray(member.profile)
          ? ((member.profile[0] as DmParticipant | undefined) ?? null)
          : (member.profile as DmParticipant | null);
        if (!profile || member.profile_id === child.id) continue;
        const list = participantsMap.get(member.channel_id as string) ?? [];
        list.push(profile);
        participantsMap.set(member.channel_id as string, list);
      }

      for (const channel of chRows) {
        results.push({
          id: channel.id,
          org_id: channel.org_id,
          topic: channel.topic ?? null,
          description: channel.description ?? null,
          kind: channel.kind,
          updated_at: channel.updated_at,
          unread_count: Math.max(0, readStateByChannelId.get(channel.id) ?? 0),
          thread_unread_count: Math.max(0, threadUnreadByChannelId.get(channel.id) ?? 0),
          is_manually_unread: manuallyUnreadByChannelId.get(channel.id) ?? false,
          last_message_text: null,
          last_message_at: null,
          last_message_sender: null,
          participants: participantsMap.get(channel.id) ?? [],
          is_supervised: true,
          supervised_child_name: childName,
          messageUiThemeKey: resolveMessageUiThemeKey(channel.ui_defaults) ?? 'classic',
          is_archived: channel.status === 'archived',
        });
      }
    }

    const seen = new Set<string>();
    return results.filter((result) => {
      if (seen.has(result.id)) return false;
      seen.add(result.id);
      return true;
    });
  }

  async findDirectMessageChannel(
    accessToken: string,
    input: { orgId: string; profileId: string; otherProfileId: string },
  ): Promise<DirectMessageChannelResult | null> {
    if (
      !input.orgId ||
      !input.profileId ||
      !input.otherProfileId ||
      input.profileId === input.otherProfileId
    ) {
      return null;
    }
    const supabase = createSupabaseSessionClient(accessToken);
    const [
      { data: currentMemberships, error: currentError },
      { data: targetMemberships, error: targetError },
    ] = await Promise.all([
      supabase
        .from('channel_members')
        .select('channel_id')
        .eq('org_id', input.orgId)
        .eq('profile_id', input.profileId)
        .is('deleted_at', null),
      supabase
        .from('channel_members')
        .select('channel_id')
        .eq('org_id', input.orgId)
        .eq('profile_id', input.otherProfileId)
        .is('deleted_at', null),
    ]);
    if (currentError) throw new InternalServerErrorException(currentError.message);
    if (targetError) throw new InternalServerErrorException(targetError.message);

    const currentChannelIds = new Set(
      (currentMemberships ?? []).map((row) => row.channel_id as string),
    );
    const sharedChannelIds = (targetMemberships ?? [])
      .map((row) => row.channel_id as string)
      .filter((channelId) => currentChannelIds.has(channelId));
    if (!sharedChannelIds.length) return null;

    const [
      { data: channels, error: channelsError },
      { data: targetProfile, error: profileError },
    ] = await Promise.all([
      supabase
        .from('channels')
        .select('id, updated_at')
        .eq('org_id', input.orgId)
        .eq('kind', 'dm')
        .eq('status', 'active')
        .in('id', sharedChannelIds)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false })
        .limit(1),
      supabase
        .from('profiles')
        .select(
          'id, display_name, first_name, last_name, avatar_url, avatar_seed, timezone, country_code, country_name, kind, ui_theme_key',
        )
        .eq('id', input.otherProfileId)
        .is('deleted_at', null)
        .maybeSingle(),
    ]);
    if (channelsError) throw new InternalServerErrorException(channelsError.message);
    if (profileError) throw new InternalServerErrorException(profileError.message);

    const channel = channels?.[0];
    if (!channel || !targetProfile) return null;
    return buildDirectMessageChannelResult(channel.id, targetProfile);
  }

  async ensureDirectMessageChannel(
    accessToken: string,
    input: { orgId: string; profileId: string; otherProfileId: string },
  ): Promise<DirectMessageChannelResult | null> {
    if (
      !input.orgId ||
      !input.profileId ||
      !input.otherProfileId ||
      input.profileId === input.otherProfileId
    ) {
      return null;
    }

    const supabase = createSupabaseSessionClient(accessToken);
    const writeSupabase = createSupabaseServiceClient();
    const [
      { data: currentProfile, error: currentProfileError },
      { data: targetProfile, error: targetProfileError },
    ] = await Promise.all([
      writeSupabase
        .from('profiles')
        .select('id, org_id, account_id, kind')
        .eq('id', input.profileId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<ProfileActorRow & { kind?: string | null }>(),
      writeSupabase
        .from('profiles')
        .select(
          'id, org_id, account_id, display_name, first_name, last_name, avatar_url, avatar_seed, timezone, country_code, country_name, kind, ui_theme_key',
        )
        .eq('id', input.otherProfileId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{
          id: string;
          org_id: string;
          account_id?: string | null;
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
          avatar_url: string | null;
          avatar_seed: string | null;
          timezone?: string | null;
          city?: string | null;
          country_code?: string | null;
          country_name?: string | null;
          kind?: string | null;
          ui_theme_key?: string | null;
        }>(),
    ]);

    if (currentProfileError) {
      throw new InternalServerErrorException(currentProfileError.message);
    }
    if (targetProfileError) {
      throw new InternalServerErrorException(targetProfileError.message);
    }
    if (!currentProfile || !targetProfile) return null;

    const canActAsCurrentProfile = await canAccessProfileAsActor({
      sessionSupabase: supabase,
      serviceSupabase: writeSupabase,
      orgId: input.orgId,
      profile: currentProfile,
    });
    if (!canActAsCurrentProfile) return null;

    const tutorContactPair = resolveTutorContactPair(currentProfile, targetProfile);
    if (tutorContactPair) {
      const { data: connected, error: connectedError } = await writeSupabase.rpc(
        'tutor_contact_has_active_class',
        {
          p_org_id: input.orgId,
          p_educator_profile_id: tutorContactPair.educatorProfileId,
          p_contact_profile_id: tutorContactPair.contactProfileId,
        },
      );
      if (connectedError) {
        throw new InternalServerErrorException(connectedError.message);
      }
      if (connected !== true) return null;
    }

    const [
      { data: currentMemberships, error: currentMembershipsError },
      { data: targetMemberships, error: targetMembershipsError },
    ] = await Promise.all([
      writeSupabase
        .from('channel_members')
        .select('channel_id')
        .eq('org_id', input.orgId)
        .eq('profile_id', input.profileId)
        .is('deleted_at', null),
      writeSupabase
        .from('channel_members')
        .select('channel_id')
        .eq('org_id', input.orgId)
        .eq('profile_id', input.otherProfileId)
        .is('deleted_at', null),
    ]);
    if (currentMembershipsError) {
      throw new InternalServerErrorException(currentMembershipsError.message);
    }
    if (targetMembershipsError) {
      throw new InternalServerErrorException(targetMembershipsError.message);
    }

    const currentChannelIds = new Set(
      (currentMemberships ?? []).map((row) => row.channel_id as string),
    );
    const sharedChannelIds = (targetMemberships ?? [])
      .map((row) => row.channel_id as string)
      .filter((channelId) => currentChannelIds.has(channelId));
    if (sharedChannelIds.length) {
      // A tutor DM archived when its class ended is reopened (history intact)
      // once an active class connects the pair again.
      const { data: existingChannels, error: existingChannelsError } = await writeSupabase
        .from('channels')
        .select('id, status, updated_at')
        .eq('org_id', input.orgId)
        .eq('kind', 'dm')
        .in('status', tutorContactPair ? ['active', 'archived'] : ['active'])
        .in('id', sharedChannelIds)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false })
        .limit(10);
      if (existingChannelsError) {
        throw new InternalServerErrorException(existingChannelsError.message);
      }
      const channels = (existingChannels ?? []) as Array<{ id: string; status?: string }>;
      const activeChannel = channels.find((channel) => channel.status !== 'archived');
      if (activeChannel) {
        return buildDirectMessageChannelResult(activeChannel.id, targetProfile);
      }
      // Only a DM the class lifecycle archived is reopened. A DM an admin
      // archived by hand stays archived and opens as read-only history; the
      // dm_key is unique, so a second DM is never created beside it.
      for (const archivedChannel of channels) {
        const { data: reopened, error: reopenError } = await writeSupabase.rpc(
          'reopen_class_lifecycle_dm',
          {
            p_org_id: input.orgId,
            p_channel_id: archivedChannel.id,
            p_actor_profile_id: input.profileId,
          },
        );
        if (reopenError) throw new InternalServerErrorException(reopenError.message);
        if (reopened === true) {
          return buildDirectMessageChannelResult(archivedChannel.id, targetProfile);
        }
      }
      if (channels[0]) {
        return buildDirectMessageChannelResult(channels[0].id, targetProfile);
      }
    }

    // A new conversation: only with someone this person may message. Existing ones
    // stay open above.
    if (
      !(await mayStartDirectMessage(
        writeSupabase,
        input.orgId,
        currentProfile,
        targetProfile,
      ))
    ) {
      return null;
    }
    await assertMayOpenConversation(writeSupabase, input.orgId, currentProfile);

    const dmKey = `dm:${[input.profileId, input.otherProfileId].sort().join('-')}`;
    const now = new Date().toISOString();
    const channelId = randomUUID();
    const { error: channelError } = await writeSupabase.from('channels').insert({
      id: channelId,
      org_id: input.orgId,
      kind: 'dm',
      topic: 'Direct message',
      description: null,
      icon_key: null,
      visibility: 'private',
      purpose: 'general',
      status: 'active',
      dm_key: dmKey,
      posting_policy_kind: 'members-only',
      allow_threads: true,
      allow_reactions: true,
      ui_defaults: {
        messageUiThemeKey: 'classic',
        defaultRightPanelOpen: false,
        defaultRightPanelKey: 'channel_info',
        infoPanel: {
          showHeader: false,
          showDetails: false,
          showMedia: false,
          showMembers: false,
          showQuickActions: false,
          showHiddenQuickActions: false,
        },
      },
      created_by_profile_id: input.profileId,
      created_at: now,
      created_by: input.profileId,
      updated_at: now,
      updated_by: input.profileId,
    });

    if (channelError) {
      if (isDmChannelUniqueConflict(channelError)) {
        return this.findDirectMessageChannel(accessToken, input);
      }
      throw new InternalServerErrorException(channelError.message);
    }

    const memberRows = Array.from(new Set([input.profileId, input.otherProfileId])).map(
      (profileId) => ({
        id: randomUUID(),
        org_id: input.orgId,
        channel_id: channelId,
        profile_id: profileId,
        joined_at: now,
        role_in_channel: null,
        created_at: now,
        created_by: input.profileId,
        updated_at: now,
        updated_by: input.profileId,
      }),
    );
    const { error: memberError } = await writeSupabase
      .from('channel_members')
      .insert(memberRows);
    if (memberError) {
      throw new InternalServerErrorException(memberError.message);
    }

    return buildDirectMessageChannelResult(channelId, targetProfile);
  }

  async getDirectMessageChannelMeta(
    accessToken: string,
    input: { orgId: string; profileId: string; accountId: string; channelId: string },
  ): Promise<ChannelListItem | null> {
    if (!input.orgId || !input.profileId || !input.accountId || !input.channelId) {
      return null;
    }

    const directMessages = await this.getDirectMessages(accessToken, {
      orgId: input.orgId,
      profileId: input.profileId,
      accountId: input.accountId,
      channelId: input.channelId,
    });
    const directMatch = directMessages.find((channel) => channel.id === input.channelId);
    if (directMatch) {
      return directMatch;
    }

    const supervisedMessages = await this.getSupervisedDirectMessages(accessToken, {
      orgId: input.orgId,
      guardianAccountId: input.accountId,
      guardianProfileId: input.profileId,
      channelId: input.channelId,
    });
    return supervisedMessages.find((channel) => channel.id === input.channelId) ?? null;
  }

  async getChannelMeta(
    accessToken: string,
    input: { orgId: string; accountId: string; channelId: string },
  ): Promise<ChannelListItem | null> {
    if (!input.orgId || !input.accountId || !input.channelId) {
      return null;
    }

    const supabase = createSupabaseSessionClient(accessToken);
    const { data: channel, error: channelError } = await supabase
      .from('channels')
      .select(
        'id, org_id, topic, description, kind, updated_at, icon_key, ui_theme_key, ui_defaults, purpose',
      )
      .eq('org_id', input.orgId)
      .eq('id', input.channelId)
      .eq('kind', 'channel')
      .eq('status', 'active')
      .is('deleted_at', null)
      .maybeSingle<{
        id: string;
        org_id: string;
        topic: string | null;
        description: string | null;
        kind: string;
        updated_at: string;
        icon_key?: string | null;
        ui_theme_key?: string | null;
        ui_defaults?: unknown;
        purpose?: string | null;
      }>();
    if (channelError) throw new InternalServerErrorException(channelError.message);
    if (!channel) return null;

    const { data: spaceLink, error: spaceLinkError } = await supabase
      .from('learning_space_channels')
      .select(
        `
        learning_space_id,
        space:learning_spaces!learning_space_id(id, title, icon_key, subject, status, archived_at, deleted_at)
        `,
      )
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .maybeSingle<{
        learning_space_id: string;
        space: {
          id?: string | null;
          title?: string | null;
          icon_key?: string | null;
          subject?: string | null;
          status?: string | null;
          archived_at?: string | null;
          deleted_at?: string | null;
        } | null;
      }>();
    if (spaceLinkError) throw new InternalServerErrorException(spaceLinkError.message);

    const space =
      spaceLink?.space &&
      !spaceLink.space.deleted_at &&
      !spaceLink.space.archived_at &&
      (spaceLink.space.status === 'active' || spaceLink.space.status === 'paused')
        ? spaceLink.space
        : null;

    const participantProfiles: NonNullable<ChannelListItem['participant_profiles']> = [];
    const studentProfiles: NonNullable<ChannelListItem['student_profiles']> = [];
    if (space?.id) {
      const { data: participantRows, error: participantError } = await supabase
        .from('learning_space_participants')
        .select(
          `
          profile:profiles!profile_id(display_name, first_name, last_name, kind, ui_theme_key)
          `,
        )
        .eq('org_id', input.orgId)
        .eq('learning_space_id', space.id)
        .is('deleted_at', null);
      if (participantError)
        throw new InternalServerErrorException(participantError.message);

      for (const row of participantRows ?? []) {
        const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
        if (
          !profile ||
          (profile.kind !== 'educator' &&
            profile.kind !== 'guardian' &&
            profile.kind !== 'child' &&
            profile.kind !== 'staff' &&
            profile.kind !== 'system')
        ) {
          continue;
        }

        const displayName =
          profile.display_name?.trim() ||
          [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
        if (!displayName) continue;

        if (
          !participantProfiles.some(
            (participant) =>
              participant.name === displayName && participant.kind === profile.kind,
          )
        ) {
          participantProfiles.push({
            name: displayName,
            kind: profile.kind,
            themeKey: profile.ui_theme_key ?? null,
          });
        }

        if (
          profile.kind === 'child' &&
          !studentProfiles.some((student) => student.name === displayName)
        ) {
          studentProfiles.push({
            name: displayName,
            themeKey: profile.ui_theme_key ?? null,
          });
        }
      }
    }

    const { data: readState, error: readStateError } = await supabase
      .from('channel_read_state')
      .select('unread_count')
      .eq('account_id', input.accountId)
      .eq('channel_id', input.channelId)
      .is('thread_id', null)
      .is('deleted_at', null)
      .maybeSingle<{ unread_count: number | null }>();
    if (readStateError) throw new InternalServerErrorException(readStateError.message);

    return {
      id: channel.id,
      org_id: channel.org_id,
      topic: space?.title ?? channel.topic ?? null,
      description: space?.subject ?? channel.description ?? null,
      kind: channel.kind,
      updated_at: channel.updated_at,
      unread_count: Math.max(0, readState?.unread_count ?? 0),
      thread_unread_count: 0,
      last_message_text: null,
      last_message_at: null,
      last_message_sender: null,
      icon_key: space?.icon_key ?? channel.icon_key ?? null,
      themeKey: channel.ui_theme_key ?? null,
      messageUiThemeKey: resolveMessageUiThemeKey(channel.ui_defaults) ?? 'feed',
      ui_defaults: channel.ui_defaults ?? null,
      is_learning_space: Boolean(space),
      is_support: channel.purpose === 'support',
      student_profiles: studentProfiles,
      participant_profiles: participantProfiles,
    };
  }

  async getChannels(
    accessToken: string,
    input: { orgId: string; accountId: string },
  ): Promise<ChannelListItem[]> {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('channels')
      .select(
        `
        id, org_id, topic, description, kind, updated_at, ui_defaults,
        icon_key, ui_theme_key, purpose,
        channel_read_state!left(unread_count)
      `,
      )
      .eq('org_id', input.orgId)
      .eq('kind', 'channel')
      .eq('status', 'active')
      .is('deleted_at', null)
      .eq('channel_read_state.account_id', input.accountId)
      .is('channel_read_state.thread_id', null)
      .order('updated_at', { ascending: false });
    if (error) throw new InternalServerErrorException(error.message);
    if (!data?.length) return [];
    // ADR-040 §8: communities are hidden while the add-on is off.
    if (!(await addOnEnabled(input.orgId, 'community_channels')))
      return this.toChannelList(
        accessToken,
        data.filter((channel) => channel.purpose !== 'community'),
      );
    return this.toChannelList(accessToken, data);
  }

  private async toChannelList(
    accessToken: string,
    data: Array<{
      id: string;
      org_id: string;
      topic: string | null;
      description: string | null;
      kind: string;
      updated_at: string;
      ui_defaults: unknown;
      icon_key: string | null;
      ui_theme_key: string | null;
      purpose: string | null;
      channel_read_state: unknown;
    }>,
  ): Promise<ChannelListItem[]> {
    if (!data.length) return [];

    const lastMessages = await this.fetchLastMessages(
      accessToken,
      data.map((channel) => channel.id),
    );

    return data.map((channel) => {
      const readState = (
        channel.channel_read_state as Array<{ unread_count: number | null }> | null
      )?.[0];
      const last = lastMessages.get(channel.id);
      return {
        id: channel.id,
        org_id: channel.org_id,
        topic: channel.topic,
        description: channel.description,
        kind: channel.kind,
        updated_at: channel.updated_at,
        unread_count: readState?.unread_count ?? 0,
        thread_unread_count: 0,
        last_message_text: last?.text ?? null,
        last_message_at: last?.at ?? null,
        last_message_sender: last?.sender ?? null,
        last_message_is_mine: undefined,
        icon_key: channel.icon_key ?? null,
        themeKey: channel.ui_theme_key ?? null,
        messageUiThemeKey: resolveMessageUiThemeKey(channel.ui_defaults) ?? 'feed',
        purpose: channel.purpose ?? null,
        is_support: channel.purpose === 'support',
        is_learning_space: false,
      };
    });
  }

  getAccess(
    authUserId: string,
    input: { orgId: string; profileId: string; channelId: string },
  ): Promise<ConversationAccessVM> {
    requireIds(input);
    return resolveConversationAccess({
      supabase: createSupabaseServiceClient(),
      authUserId,
      ...input,
    });
  }

  /** Adds the caller to a channel they may join; joining twice changes nothing. */
  async join(
    authUserId: string,
    {
      agreedToRules,
      ...input
    }: { orgId: string; profileId: string; channelId: string; agreedToRules?: boolean },
  ): Promise<ConversationAccessVM> {
    requireIds(input);
    const target = {
      supabase: createSupabaseServiceClient(),
      authUserId,
      ...input,
    };
    const current = await resolveConversationAccess(target);
    if (current.isMember && !(current.needsAgreement && agreedToRules)) return current;
    if (!current.isMember) await assertConversationAccess(target, 'join');
    await this.agreeToCommunityRules(target, current, agreedToRules === true);
    if (current.isMember) return resolveConversationAccess(target);

    const now = new Date().toISOString();
    const { error } = await target.supabase.from('channel_members').upsert(
      {
        org_id: input.orgId,
        channel_id: input.channelId,
        profile_id: input.profileId,
        joined_at: now,
        created_by: input.profileId,
        updated_at: now,
        updated_by: input.profileId,
        deleted_at: null,
        deleted_by: null,
      },
      { onConflict: 'org_id,channel_id,profile_id' },
    );
    if (error) throw new InternalServerErrorException(error.message);
    return resolveConversationAccess(target);
  }

  /** A community is joined by agreeing to its rules, and only while it is switched on. */
  private async agreeToCommunityRules(
    target: {
      supabase: ReturnType<typeof createSupabaseServiceClient>;
      authUserId: string;
      orgId: string;
      profileId: string;
      channelId: string;
    },
    access: ConversationAccessVM,
    agreed: boolean,
  ): Promise<void> {
    const { supabase, orgId, profileId } = target;
    const { data: channel, error } = await supabase
      .from('channels')
      .select('purpose')
      .eq('id', target.channelId)
      .maybeSingle<{ purpose: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (channel?.purpose !== 'community') return;
    if (!access.needsAgreement) return;
    if (!agreed) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: CONVERSATION_REFUSAL_MESSAGES.agree_first,
        reason: 'agree_first',
      });
    }
    const { accountId } = await resolveActingProfile({
      supabase,
      authUserId: target.authUserId,
      orgId,
      profileId,
    });
    const { error: agreeError } = await supabase.from('community_agreements').insert({
      org_id: orgId,
      account_id: accountId,
      rules_version: COMMUNITY_RULES_VERSION,
    });
    // Agreeing twice, from two tabs, is still agreeing.
    if (agreeError && agreeError.code !== '23505') {
      throw new InternalServerErrorException(agreeError.message);
    }
  }

  /** Open channels the person may find (ADR-028 §8). */
  async directory(
    authUserId: string,
    input: { orgId: string; profileId: string },
  ): Promise<ChannelDirectoryEntryVM[]> {
    if (!input.orgId || !input.profileId) {
      throw new BadRequestException('orgId and profileId are required');
    }
    const supabase = createSupabaseServiceClient();
    const acting = await resolveActingProfile({ supabase, authUserId, ...input });
    const { data, error } = await supabase.rpc('channel_directory', {
      p_org_id: input.orgId,
      p_profile_id: acting.profile.id,
    });
    if (error) throw new InternalServerErrorException(error.message);
    let rows = (data ?? []) as Array<Record<string, unknown>>;
    // ADR-040 §8: communities can't be found while the add-on is off.
    if (
      rows.length &&
      !(await addOnEnabled(input.orgId, 'community_channels', supabase))
    ) {
      const { data: communities, error: communityError } = await supabase
        .from('channels')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('purpose', 'community')
        .returns<Array<{ id: string }>>();
      if (communityError) throw new InternalServerErrorException(communityError.message);
      const hidden = new Set((communities ?? []).map(({ id }) => id));
      rows = rows.filter((row) => !hidden.has(String(row.channel_id)));
    }
    return rows.map((row) => ({
      channelId: String(row.channel_id),
      topic: String(row.topic ?? ''),
      description: (row.description as string | null) ?? null,
      iconKey: (row.icon_key as string | null) ?? null,
      themeKey: (row.ui_theme_key as string | null) ?? null,
      audienceKinds: audienceOf(row.audience_kinds as string[] | null),
      memberCount: Number(row.member_count ?? 0),
      isMember: row.is_member === true,
    }));
  }

  /** Leaves an open channel; automatic channels are left by leaving their audience. */
  async leaveOpenChannel(
    authUserId: string,
    input: { orgId: string; profileId: string; channelId: string },
  ): Promise<{ left: true }> {
    requireIds(input);
    const supabase = createSupabaseServiceClient();
    await assertConversationAccess({ supabase, authUserId, ...input }, 'leave');
    const { data, error } = await supabase.rpc('leave_open_channel', {
      p_org_id: input.orgId,
      p_channel_id: input.channelId,
      p_profile_id: input.profileId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    if (data !== 'left') throw new NotFoundException('You are not in this channel.');
    return { left: true };
  }

  async getMembership(
    accessToken: string,
    input: { orgId: string; channelId: string; profileId: string },
  ) {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('channel_members')
      .select('channel_id')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('profile_id', input.profileId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(error.message);
    return { isMember: Boolean(data) };
  }

  async getChannelMembers(
    accessToken: string,
    input: { orgId: string; channelId: string; profileId: string },
  ): Promise<ChannelMemberProfileItem[]> {
    if (!input.orgId || !input.channelId || !input.profileId) return [];

    const sessionSupabase = createSupabaseSessionClient(accessToken);
    const serviceSupabase = createSupabaseServiceClient();

    const { data: spaceLink, error: spaceLinkError } = await serviceSupabase
      .from('learning_space_channels')
      .select('learning_space_id')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .maybeSingle<{ learning_space_id: string | null }>();
    if (spaceLinkError) throw new InternalServerErrorException(spaceLinkError.message);
    const learningSpaceId = spaceLink?.learning_space_id ?? null;

    const membership = await this.getMembership(accessToken, input);
    let isAuthorized = membership.isMember;

    if (!isAuthorized && learningSpaceId) {
      const { data: participant, error: participantError } = await sessionSupabase
        .from('learning_space_participants')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('learning_space_id', learningSpaceId)
        .eq('profile_id', input.profileId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (participantError)
        throw new InternalServerErrorException(participantError.message);
      isAuthorized = Boolean(participant);
    }

    if (!isAuthorized) {
      isAuthorized = await hasRosterReadRole({
        supabase: serviceSupabase,
        orgId: input.orgId,
        profileId: input.profileId,
      });
    }

    if (!isAuthorized) return [];

    const membersByProfileId = new Map<string, ChannelMemberProfileItem>();

    const { data: channelRows, error: channelMembersError } = await serviceSupabase
      .from('channel_members')
      .select(
        `
        profile_id,
        profile:profiles!profile_id(
          account_id,
          display_name,
          first_name,
          last_name,
          avatar_url,
          avatar_seed,
          kind,
          bio,
          timezone,
          ui_theme_key
        )
        `,
      )
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .is('deleted_at', null)
      .order('joined_at', { ascending: true });

    if (channelMembersError)
      throw new InternalServerErrorException(channelMembersError.message);
    addChannelMemberProfileRows(
      channelRows as ChannelMemberProfileRow[],
      membersByProfileId,
    );

    if (learningSpaceId) {
      const { data: participantRows, error: participantRowsError } = await serviceSupabase
        .from('learning_space_participants')
        .select(
          `
            profile_id,
            profile:profiles!profile_id(
              account_id,
              display_name,
              first_name,
              last_name,
              avatar_url,
              avatar_seed,
              kind,
              bio,
              timezone,
              ui_theme_key
            )
            `,
        )
        .eq('org_id', input.orgId)
        .eq('learning_space_id', learningSpaceId)
        .is('deleted_at', null);

      if (participantRowsError)
        throw new InternalServerErrorException(participantRowsError.message);
      addChannelMemberProfileRows(
        participantRows as ChannelMemberProfileRow[],
        membersByProfileId,
      );
    }

    return [...membersByProfileId.values()].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }

  async getReadState(
    accessToken: string,
    input: { channelId: string; accountId: string; threadId?: string | null },
  ) {
    const supabase = createSupabaseSessionClient(accessToken);
    let query = supabase
      .from('channel_read_state')
      .select(
        'channel_id, thread_id, last_read_message_id, last_read_at, unread_count, manually_marked_unread, manually_marked_unread_from_message_id',
      )
      .eq('channel_id', input.channelId)
      .eq('account_id', input.accountId)
      .is('deleted_at', null);
    query = input.threadId
      ? query.eq('thread_id', input.threadId)
      : query.is('thread_id', null);

    const { data, error } = await query.maybeSingle<{
      channel_id: string;
      thread_id: string | null;
      last_read_message_id: string | null;
      last_read_at: string | null;
      unread_count: number | null;
      manually_marked_unread: boolean | null;
      manually_marked_unread_from_message_id: string | null;
    }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!data) return null;
    return {
      channelId: data.channel_id,
      threadId: data.thread_id ?? null,
      lastReadMessageId: data.last_read_message_id ?? null,
      lastReadAt: data.last_read_at ?? null,
      unreadCount: data.unread_count ?? 0,
      isManuallyUnread: data.manually_marked_unread ?? false,
      manuallyUnreadFromMessageId: data.manually_marked_unread_from_message_id ?? null,
    };
  }

  async markUnread(
    accessToken: string,
    input: {
      orgId: string;
      accountId: string;
      profileId: string;
      channelId: string;
      fromMessageId?: string | null;
    },
  ) {
    const sessionSupabase = createSupabaseSessionClient(accessToken);
    const serviceSupabase = createSupabaseServiceClient();

    let resolvedAccountId: string | null = null;

    const membershipLookup = await sessionSupabase
      .from('channel_members')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('profile_id', input.profileId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (membershipLookup.error) {
      throw new InternalServerErrorException(membershipLookup.error.message);
    }

    if (!membershipLookup.data) {
      const { data: authUser, error: authError } = await sessionSupabase.auth.getUser();
      if (authError || !authUser?.user?.id) {
        throw new ForbiddenException('Not a member of this channel');
      }
      const authUserId = authUser.user.id;

      const { data: guardianAccount, error: guardianErr } = await serviceSupabase
        .from('accounts')
        .select('id')
        .eq('auth_user_id', authUserId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (guardianErr) throw new InternalServerErrorException(guardianErr.message);
      if (!guardianAccount) throw new ForbiddenException('Not a member of this channel');

      const { data: childProfile, error: profileErr } = await serviceSupabase
        .from('profiles')
        .select('account_id')
        .eq('id', input.profileId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ account_id: string }>();
      if (profileErr) throw new InternalServerErrorException(profileErr.message);
      if (!childProfile) throw new ForbiddenException('Not a member of this channel');

      const { data: familyLink, error: familyLinkErr } = await serviceSupabase
        .from('family_links')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('guardian_account_id', guardianAccount.id)
        .eq('child_account_id', childProfile.account_id)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (familyLinkErr) throw new InternalServerErrorException(familyLinkErr.message);
      if (!familyLink) throw new ForbiddenException('Not a member of this channel');

      const { data: serviceMembership, error: svcMemberErr } = await serviceSupabase
        .from('channel_members')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .eq('profile_id', input.profileId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (svcMemberErr) throw new InternalServerErrorException(svcMemberErr.message);
      if (!serviceMembership)
        throw new ForbiddenException('Not a member of this channel');

      resolvedAccountId = childProfile.account_id;
    }

    if (!resolvedAccountId) {
      const { data: profileRow, error: profileLookupErr } = await serviceSupabase
        .from('profiles')
        .select('account_id')
        .eq('id', input.profileId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ account_id: string }>();
      if (profileLookupErr)
        throw new InternalServerErrorException(profileLookupErr.message);
      if (!profileRow) throw new ForbiddenException('Not a member of this channel');
      resolvedAccountId = profileRow.account_id;
    }

    let resolvedFromMessageId: string | null = null;
    if (input.fromMessageId) {
      const { data: anchorMessage, error: anchorErr } = await serviceSupabase
        .from('messages')
        .select('id')
        .eq('id', input.fromMessageId)
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (anchorErr) throw new InternalServerErrorException(anchorErr.message);
      resolvedFromMessageId = anchorMessage?.id ?? null;
    }

    const { error } = await serviceSupabase.rpc('mark_channel_unread', {
      p_org_id: input.orgId,
      p_channel_id: input.channelId,
      p_account_id: resolvedAccountId,
      p_actor_profile_id: input.profileId,
      p_from_message_id: resolvedFromMessageId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    return { success: true };
  }

  async markReadState(
    accessToken: string,
    input: {
      orgId: string;
      accountId: string;
      profileId: string;
      channelId: string;
      threadId?: string | null;
      lastReadMessageId?: string | null;
    },
  ) {
    if (input.threadId) {
      return this.threadsService.markRead(accessToken, {
        ...input,
        threadId: input.threadId,
      });
    }

    return this.markRead(accessToken, {
      ...input,
      lastReadMessageId: input.lastReadMessageId ?? undefined,
    });
  }

  async markRead(
    accessToken: string,
    input: {
      orgId: string;
      accountId: string;
      profileId: string;
      channelId: string;
      lastReadMessageId?: string;
    },
  ) {
    const sessionSupabase = createSupabaseSessionClient(accessToken);
    const serviceSupabase = createSupabaseServiceClient();

    // Step 1: Try session-level membership check (works for direct profile owners).
    const membershipLookup = await sessionSupabase
      .from('channel_members')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('profile_id', input.profileId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (membershipLookup.error) {
      throw new InternalServerErrorException(membershipLookup.error.message);
    }

    // Step 2: If session can't see the membership (guardian acting as child via RLS),
    // verify authorization via family_links using the service client.
    if (!membershipLookup.data) {
      const { data: authUser, error: authError } = await sessionSupabase.auth.getUser();
      if (authError || !authUser?.user?.id) {
        return { unreadCount: 0 };
      }
      const authUserId = authUser.user.id;

      const { data: guardianAccount, error: guardianErr } = await serviceSupabase
        .from('accounts')
        .select('id')
        .eq('auth_user_id', authUserId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (guardianErr) throw new InternalServerErrorException(guardianErr.message);
      if (!guardianAccount) return { unreadCount: 0 };

      const { data: childProfile, error: profileErr } = await serviceSupabase
        .from('profiles')
        .select('account_id')
        .eq('id', input.profileId)
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ account_id: string }>();
      if (profileErr) throw new InternalServerErrorException(profileErr.message);
      if (!childProfile) return { unreadCount: 0 };

      const { data: familyLink, error: familyLinkErr } = await serviceSupabase
        .from('family_links')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('guardian_account_id', guardianAccount.id)
        .eq('child_account_id', childProfile.account_id)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (familyLinkErr) throw new InternalServerErrorException(familyLinkErr.message);
      if (!familyLink) return { unreadCount: 0 };

      // Confirm child is actually a member of the channel via service client.
      const { data: serviceMembership, error: svcMemberErr } = await serviceSupabase
        .from('channel_members')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .eq('profile_id', input.profileId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (svcMemberErr) throw new InternalServerErrorException(svcMemberErr.message);
      if (!serviceMembership) return { unreadCount: 0 };
    }

    // Use service client for message lookups — guardian's session is RLS-blocked from child's messages.
    let resolvedMessageId = input.lastReadMessageId;
    if (resolvedMessageId) {
      const messageLookup = await serviceSupabase
        .from('messages')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .eq('id', resolvedMessageId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>();
      if (messageLookup.error) {
        throw new InternalServerErrorException(messageLookup.error.message);
      }
    } else {
      const latestLookup = await serviceSupabase
        .from('messages')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (latestLookup.error) {
        throw new InternalServerErrorException(latestLookup.error.message);
      }
      resolvedMessageId = latestLookup.data?.id;
    }

    if (!resolvedMessageId) return { unreadCount: 0 };

    const { data, error } = await serviceSupabase.rpc(
      'recompute_unread_for_account_channel',
      {
        p_org_id: input.orgId,
        p_channel_id: input.channelId,
        p_account_id: input.accountId,
        p_last_read_message_id: resolvedMessageId,
        p_last_read_at: new Date().toISOString(),
        p_actor_profile_id: input.profileId,
      },
    );
    if (error) throw new InternalServerErrorException(error.message);
    return { unreadCount: typeof data === 'number' ? data : 0 };
  }

  /**
   * Archive a channel (staff/admin only). Sets the channel status to 'archived',
   * making it read-only history. The channel disappears from the active DM list.
   */
  /**
   * Staff archive from the conversation list. A class channel runs the full
   * class archive cascade (docs/operations/class-archive-lifecycle.md); a DM
   * becomes read-only history. Org-wide channels such as support are refused.
   */
  async archiveChannel(
    authUserId: string,
    input: { orgId: string; channelId: string },
  ): Promise<{ archived: boolean }> {
    if (!isUUID(input.orgId) || !isUUID(input.channelId)) {
      throw new BadRequestException('A valid orgId and channel id are required');
    }
    await requireAdminAccount(authUserId, input.orgId, 'channels.archive');
    const serviceSupabase = createSupabaseServiceClient();

    const { data: channel, error: channelError } = await serviceSupabase
      .from('channels')
      .select('id, kind, status')
      .eq('id', input.channelId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; kind: string; status: string }>();
    if (channelError) throw new InternalServerErrorException(channelError.message);
    if (!channel) throw new NotFoundException('Conversation not found');

    const { data: spaceLink, error: spaceLinkError } = await serviceSupabase
      .from('learning_space_channels')
      .select('learning_space_id')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .maybeSingle<{ learning_space_id: string | null }>();
    if (spaceLinkError) throw new InternalServerErrorException(spaceLinkError.message);

    if (spaceLink?.learning_space_id) {
      await this.learningSpaceLifecycle.run('archive', authUserId, {
        orgId: input.orgId,
        learningSpaceId: spaceLink.learning_space_id,
      });
      return { archived: true };
    }

    if (channel.kind !== 'dm') {
      throw new BadRequestException('Only classes and direct messages can be archived');
    }
    if (channel.status === 'archived') return { archived: true };

    const now = new Date().toISOString();
    const { error } = await serviceSupabase
      .from('channels')
      .update({ status: 'archived', archived_at: now, updated_at: now })
      .eq('id', input.channelId)
      .eq('org_id', input.orgId);
    if (error) throw new InternalServerErrorException(error.message);
    return { archived: true };
  }
}
