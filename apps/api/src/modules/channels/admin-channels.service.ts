import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  ADMIN_CHANNEL_LIST_PAGE_SIZE,
  CHANNEL_AUDIENCE_KINDS,
  COMMUNITY_APPROVAL_POSTS_DEFAULT,
  type AdminChannelDetail,
  type AdminChannelListQuery,
  type AdminChannelListResponse,
  type AdminChannelListRow,
  type AdminChannelParticipantVM,
  type ChannelAudienceKind,
  type ChannelRow,
} from '@iconicedu/shared-types';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';

const CHANNEL_COLUMNS = [
  'id',
  'org_id',
  'kind',
  'topic',
  'icon_key',
  'description',
  'visibility',
  'purpose',
  'status',
  'dm_key',
  'posting_policy_kind',
  'allow_threads',
  'allow_reactions',
  'primary_entity_kind',
  'primary_entity_id',
  'ui_theme_key',
  'created_by_profile_id',
  'created_at',
  'archived_at',
  'created_by',
  'updated_at',
  'updated_by',
  'deleted_at',
  'deleted_by',
].join(',');

const AVATAR_BUCKET = 'public-avatars';
const AVATAR_SIGNED_URL_TTL = 60 * 60;
// Name matches beyond this many channels fall back to topic-only search; it
// keeps the `id.in.(…)` filter inside a sensible URL length.
const MAX_NAME_MATCH_CHANNELS = 200;

type ProfileSummary = {
  id: string;
  kind: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_source: string | null;
  avatar_url: string | null;
  ui_theme_key: string | null;
};

const EMPTY_PAGE = (page: number): AdminChannelListResponse => ({
  rows: [],
  total: 0,
  page,
  pageSize: ADMIN_CHANNEL_LIST_PAGE_SIZE,
  pageCount: 1,
});

/**
 * Text safe to embed in a PostgREST filter: drops the characters that delimit
 * `or(…)` lists or act as `ilike` wildcards, so a search is always literal.
 */
export function toSearchTerm(search: string | undefined): string | null {
  const term = (search ?? '')
    .replace(/[%_,()*"'\\:.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return term || null;
}

/** "Maya", "Maya C." or the display name, matching the web admin lists. */
export function participantDisplayName(
  profile: Pick<ProfileSummary, 'display_name' | 'first_name' | 'last_name'>,
): string {
  const display = profile.display_name?.trim();
  if (display) return display;
  const first = profile.first_name?.trim() ?? '';
  const last = profile.last_name?.trim() ?? '';
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first || 'User';
}

/**
 * The storage path to sign for an uploaded avatar, or the URL to use as is.
 * Older mobile builds saved the private bucket's `/object/public/` URL.
 */
function avatarTarget(
  profile: ProfileSummary,
): { kind: 'url'; url: string | null } | { kind: 'sign'; path: string } {
  const url = profile.avatar_url;
  if (!url) return { kind: 'url', url: null };
  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`;
  const index = url.indexOf(marker);
  const path =
    index !== -1 && /^https?:\/\//i.test(url)
      ? decodeURIComponent(url.slice(index + marker.length).split('?')[0]!)
      : url;
  if (/^https?:\/\//i.test(path)) return { kind: 'url', url: path };
  if (profile.avatar_source !== 'upload') return { kind: 'url', url: path };
  return { kind: 'sign', path };
}

type ChannelDetailRow = {
  kind: AdminChannelDetail['basics']['kind'];
  purpose: AdminChannelDetail['basics']['purpose'];
  topic: string;
  icon_key: string | null;
  description: string | null;
  visibility: AdminChannelDetail['basics']['visibility'];
  status: AdminChannelDetail['status'];
  posting_policy_kind: AdminChannelDetail['postingPolicy']['kind'] | null;
  allow_threads: boolean | null;
  allow_reactions: boolean | null;
  join_mode: AdminChannelDetail['membership']['joinMode'];
  audience_kinds: string[] | null;
  slow_mode_seconds: number | null;
  approval_posts: number | null;
  ui_theme_key: string | null;
  ui_defaults: AdminChannelDetail['ui'];
  live_session_config: unknown;
};

/** Stored kinds the form knows; a stored audience of none is read as everyone. */
export function audienceOf(kinds: string[] | null): ChannelAudienceKind[] | null {
  const known = (kinds ?? []).filter((kind): kind is ChannelAudienceKind =>
    (CHANNEL_AUDIENCE_KINDS as readonly string[]).includes(kind),
  );
  return known.length ? known : null;
}

@Injectable()
export class AdminChannelsService {
  /** One channel's settings and members. Its messages are never part of this. */
  async detail(
    authUserId: string,
    orgId: string,
    channelId: string,
  ): Promise<AdminChannelDetail> {
    await requireAdminAccount(authUserId, orgId, 'channels.view');
    const supabase = createSupabaseServiceClient();
    const [channel, members, capabilities] = await Promise.all([
      supabase
        .from('channels')
        .select(
          'kind, purpose, topic, icon_key, description, visibility, status, posting_policy_kind, allow_threads, allow_reactions, join_mode, audience_kinds, slow_mode_seconds, approval_posts, ui_theme_key, ui_defaults, live_session_config',
        )
        .eq('org_id', orgId)
        .eq('id', channelId)
        .is('deleted_at', null)
        .maybeSingle<ChannelDetailRow>(),
      supabase
        .from('channel_members')
        .select('profile_id, role_in_channel')
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .is('deleted_at', null)
        .order('joined_at', { ascending: true })
        .returns<Array<{ profile_id: string; role_in_channel: string | null }>>(),
      supabase
        .from('channel_capabilities')
        .select('capability')
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .is('deleted_at', null)
        .returns<Array<{ capability: AdminChannelDetail['capabilities'][number] }>>(),
    ]);
    const error = channel.error ?? members.error ?? capabilities.error;
    if (error) throw new InternalServerErrorException(error.message);
    const row = channel.data;
    if (!row) throw new NotFoundException('Channel not found');
    return {
      id: channelId,
      orgId,
      basics: {
        kind: row.kind,
        purpose: row.purpose,
        topic: row.topic,
        iconKey: row.icon_key,
        description: row.description,
        visibility: row.visibility,
      },
      ui: {
        ...(row.ui_defaults ?? {}),
        themeKey: (row.ui_theme_key ?? row.ui_defaults?.themeKey ?? null) as NonNullable<
          AdminChannelDetail['ui']
        >['themeKey'],
      },
      postingPolicy: {
        kind: row.posting_policy_kind ?? 'members-only',
        allowThreads: row.allow_threads ?? true,
        allowReactions: row.allow_reactions ?? true,
      },
      membership: {
        joinMode: row.join_mode ?? 'invite',
        audienceKinds: audienceOf(row.audience_kinds),
      },
      community:
        row.purpose === 'community'
          ? {
              slowModeSeconds: row.slow_mode_seconds ?? 0,
              approvalPosts: row.approval_posts ?? COMMUNITY_APPROVAL_POSTS_DEFAULT,
            }
          : null,
      liveSession: row.live_session_config,
      status: row.status === 'archived' ? 'archived' : 'active',
      members: (members.data ?? []).map((member) => ({
        profileId: member.profile_id,
        roleInChannel: member.role_in_channel === 'manager' ? 'manager' : null,
      })),
      capabilities: (capabilities.data ?? []).map((item) => item.capability),
    };
  }

  /** One page of the org's channels for the admin list, filtered in the database. */
  async list(
    authUserId: string,
    orgId: string,
    query: AdminChannelListQuery,
  ): Promise<AdminChannelListResponse> {
    await requireAdminAccount(authUserId, orgId, 'channels.view');
    const supabase = createSupabaseServiceClient();
    const page = query.page ?? 1;
    const term = toSearchTerm(query.search);

    const [memberChannelIds, nameMatchChannelIds] = await Promise.all([
      query.participantId
        ? this.channelIdsForProfiles(supabase, orgId, [query.participantId])
        : Promise.resolve(null),
      term ? this.channelIdsForNameSearch(supabase, orgId, term) : Promise.resolve([]),
    ]);
    if (memberChannelIds && memberChannelIds.length === 0) return EMPTY_PAGE(page);

    let request = supabase
      .from('channels')
      .select(CHANNEL_COLUMNS, { count: 'exact' })
      .eq('org_id', orgId)
      .is('deleted_at', null);
    if (query.kind && query.kind !== 'all') request = request.eq('kind', query.kind);
    if (query.status && query.status !== 'all')
      request = request.eq('status', query.status);
    if (query.purpose && query.purpose !== 'all' && query.purpose !== 'learning-space')
      request = request.eq('purpose', query.purpose);
    if (memberChannelIds) request = request.in('id', memberChannelIds);

    // Conditions that need OR go into one filter: two separate `or` params on one
    // request are not reliably combined, so several groups are AND-ed explicitly.
    const anyOf: string[] = [];
    if (query.purpose === 'learning-space')
      anyOf.push('purpose.eq.learning-space,primary_entity_kind.eq.learning_space');
    if (term) {
      const like = `%${term}%`;
      const nameMatches = nameMatchChannelIds.length
        ? `,id.in.(${nameMatchChannelIds.join(',')})`
        : '';
      anyOf.push(
        `topic.ilike.${like},purpose.ilike.${like},kind.ilike.${like}${nameMatches}`,
      );
    }
    if (anyOf.length === 1) request = request.or(anyOf[0]!);
    else if (anyOf.length > 1)
      request = request.or(`and(${anyOf.map((group) => `or(${group})`).join(',')})`);

    const from = (page - 1) * ADMIN_CHANNEL_LIST_PAGE_SIZE;
    const { data, count, error } = await request
      .order('topic', { ascending: true })
      .order('created_at', { ascending: false })
      .range(from, from + ADMIN_CHANNEL_LIST_PAGE_SIZE - 1)
      .returns<ChannelRow[]>();
    if (error) throw new InternalServerErrorException('Unable to load channels');

    const total = count ?? 0;
    const rows = await this.withParticipants(supabase, orgId, data ?? []);
    return {
      rows,
      total,
      page,
      pageSize: ADMIN_CHANNEL_LIST_PAGE_SIZE,
      pageCount: Math.max(1, Math.ceil(total / ADMIN_CHANNEL_LIST_PAGE_SIZE)),
    };
  }

  private async channelIdsForProfiles(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileIds: string[],
  ): Promise<string[]> {
    if (!profileIds.length) return [];
    const { data, error } = await supabase
      .from('channel_members')
      .select('channel_id')
      .eq('org_id', orgId)
      .in('profile_id', profileIds)
      .is('deleted_at', null)
      .returns<{ channel_id: string }[]>();
    if (error) throw new InternalServerErrorException('Unable to load channel members');
    return [...new Set((data ?? []).map((row) => row.channel_id))];
  }

  /** Channels whose members' names match the search. */
  private async channelIdsForNameSearch(
    supabase: SupabaseServiceClient,
    orgId: string,
    term: string,
  ): Promise<string[]> {
    const like = `%${term}%`;
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .or(`display_name.ilike.${like},first_name.ilike.${like},last_name.ilike.${like}`)
      .limit(100)
      .returns<{ id: string }[]>();
    if (error) throw new InternalServerErrorException('Unable to search members');
    const ids = await this.channelIdsForProfiles(
      supabase,
      orgId,
      (data ?? []).map((row) => row.id),
    );
    return ids.slice(0, MAX_NAME_MATCH_CHANNELS);
  }

  /** Adds member counts and summaries to one page of channels. */
  private async withParticipants(
    supabase: SupabaseServiceClient,
    orgId: string,
    channels: ChannelRow[],
  ): Promise<AdminChannelListRow[]> {
    if (!channels.length) return [];
    const { data: members, error } = await supabase
      .from('channel_members')
      .select('channel_id, profile_id')
      .eq('org_id', orgId)
      .in(
        'channel_id',
        channels.map((channel) => channel.id),
      )
      .is('deleted_at', null)
      .returns<{ channel_id: string; profile_id: string }[]>();
    if (error) throw new InternalServerErrorException('Unable to load channel members');

    const profileIds = [...new Set((members ?? []).map((row) => row.profile_id))];
    const { data: profiles, error: profilesError } = profileIds.length
      ? await supabase
          .from('profiles')
          .select(
            'id, kind, display_name, first_name, last_name, avatar_source, avatar_url, ui_theme_key',
          )
          .eq('org_id', orgId)
          .in('id', profileIds)
          .is('deleted_at', null)
          .returns<ProfileSummary[]>()
      : { data: [] as ProfileSummary[], error: null };
    if (profilesError) throw new InternalServerErrorException('Unable to load members');

    const avatars = await this.resolveAvatars(supabase, profiles ?? []);
    const participantById = new Map<string, AdminChannelParticipantVM>(
      (profiles ?? []).map((profile) => [
        profile.id,
        {
          id: profile.id,
          displayName: participantDisplayName(profile),
          kind: profile.kind,
          avatarUrl: avatars.get(profile.id) ?? null,
          themeKey: profile.ui_theme_key ?? null,
        },
      ]),
    );

    const membersByChannel = new Map<string, string[]>();
    for (const member of members ?? []) {
      const bucket = membersByChannel.get(member.channel_id);
      if (bucket) bucket.push(member.profile_id);
      else membersByChannel.set(member.channel_id, [member.profile_id]);
    }

    return channels.map((channel) => {
      const memberIds = membersByChannel.get(channel.id) ?? [];
      return {
        ...channel,
        participantCount: memberIds.length,
        participantDetails: memberIds
          .map((id) => participantById.get(id))
          .filter((participant): participant is AdminChannelParticipantVM =>
            Boolean(participant),
          ),
      };
    });
  }

  /** Display URLs for each profile's avatar, signing every upload in one request. */
  private async resolveAvatars(
    supabase: SupabaseServiceClient,
    profiles: ProfileSummary[],
  ): Promise<Map<string, string | null>> {
    const urls = new Map<string, string | null>();
    const toSign: { id: string; path: string }[] = [];
    for (const profile of profiles) {
      const target = avatarTarget(profile);
      if (target.kind === 'url') urls.set(profile.id, target.url);
      else toSign.push({ id: profile.id, path: target.path });
    }
    if (!toSign.length) return urls;

    const { data } = await supabase.storage.from(AVATAR_BUCKET).createSignedUrls(
      toSign.map((item) => item.path),
      AVATAR_SIGNED_URL_TTL,
    );
    const signedByPath = new Map(
      (data ?? [])
        .filter((item) => item.signedUrl && item.path)
        .map((item) => [item.path as string, item.signedUrl]),
    );
    for (const { id, path } of toSign) urls.set(id, signedByPath.get(path) ?? null);
    return urls;
  }
}
