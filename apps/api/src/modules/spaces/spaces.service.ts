import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { permissionScope } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import type {
  SpaceChannelMetaVM,
  SpaceChannelParticipantVM,
} from '@iconicedu/shared-types';

const STAFF_ENGAGEMENT_PAGE_SIZE = 1000;

function resolveMessageUiThemeKey(uiDefaults: unknown): 'classic' | 'feed' | null {
  if (!uiDefaults || typeof uiDefaults !== 'object' || Array.isArray(uiDefaults)) {
    return null;
  }
  const value = (uiDefaults as { messageUiThemeKey?: unknown }).messageUiThemeKey;
  return value === 'classic' || value === 'feed' ? value : null;
}

const PARTICIPANT_KINDS = new Set<SpaceChannelParticipantVM['kind']>([
  'educator',
  'guardian',
  'child',
  'staff',
  'system',
]);
const LIVE_PROVIDERS = new Set(['daily', 'zoom', 'jitsi', 'custom']);

type MetaParticipantProfile = {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  kind: string | null;
  ui_theme_key: string | null;
};

/** A channel's live-session config, when it is turned on with a known provider. */
export function liveSessionFromConfig(value: unknown): SpaceChannelMetaVM['liveSession'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const config = value as Record<string, unknown>;
  if (config.enabled !== true || typeof config.provider !== 'string') return null;
  if (!LIVE_PROVIDERS.has(config.provider)) return null;
  const joinUrl = typeof config.joinUrl === 'string' ? config.joinUrl.trim() : '';
  return {
    enabled: true,
    provider: config.provider as NonNullable<
      SpaceChannelMetaVM['liveSession']
    >['provider'],
    mode: config.mode === 'video' || config.mode === 'audio' ? config.mode : null,
    joinUrl: joinUrl || null,
  };
}

/** Names each participant once per kind, and each child once as a student. */
export function channelMetaPeople(profiles: Array<MetaParticipantProfile | null>) {
  const studentProfiles: SpaceChannelMetaVM['studentProfiles'] = [];
  const participantProfiles: SpaceChannelParticipantVM[] = [];
  for (const profile of profiles) {
    const kind = profile?.kind as SpaceChannelParticipantVM['kind'] | undefined;
    if (!profile || !kind || !PARTICIPANT_KINDS.has(kind)) continue;
    const name =
      profile.display_name?.trim() ||
      [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
    if (!name) continue;
    const themeKey = profile.ui_theme_key ?? null;
    if (!participantProfiles.some((p) => p.name === name && p.kind === kind)) {
      participantProfiles.push({ name, kind, themeKey });
    }
    if (kind === 'child' && !studentProfiles.some((s) => s.name === name)) {
      studentProfiles.push({ name, themeKey });
    }
  }
  return { studentProfiles, participantProfiles };
}

@Injectable()
export class SpacesService {
  async list(accessToken: string, orgId: string) {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('learning_spaces')
      .select(
        `
        id, org_id, kind, status, title, icon_key, subject, description, updated_at,
        learning_space_channels(channel_id, is_primary, channel:channels!channel_id(*))
      `,
      )
      .eq('org_id', orgId)
      .in('status', ['active', 'paused'])
      .is('deleted_at', null)
      .order('updated_at', { ascending: false });
    if (error) throw new InternalServerErrorException(error.message);
    return data ?? [];
  }

  /**
   * Who is looking at the classroom list. Someone whose role has `classrooms.view` sees
   * every current classroom; everyone else sees the ones they joined.
   */
  private async classroomViewer(
    supabase: ReturnType<typeof createSupabaseSessionClient>,
    orgId: string,
  ): Promise<{ accountId: string; staff: boolean; teamSpaceIds: string[] }> {
    const auth = await supabase.auth.getUser();
    if (auth.error || !auth.data.user)
      throw new ForbiddenException('Authentication required');
    const access = await loadOrgAccess(auth.data.user.id, orgId);
    // ADR-037: the classrooms the person's teams look after, as well as their own.
    const scope = await permissionScope(
      auth.data.user.id,
      access,
      'classrooms.view',
      'classroom',
    );
    return {
      accountId: access.accountId,
      staff: scope.all,
      teamSpaceIds: scope.all ? [] : scope.ids,
    };
  }

  async channels(
    accessToken: string,
    orgId: string,
    profileId: string,
    accountId: string,
  ) {
    const supabase = createSupabaseSessionClient(accessToken);
    const viewer = await this.classroomViewer(supabase, orgId);
    // Watching classrooms they may not be in: their own read state, as staff.
    const observer = viewer.staff || viewer.teamSpaceIds.length > 0;
    let userSpaceIds: string[] = [];
    if (!viewer.staff) {
      const { data: mySpaces, error: spError } = await supabase
        .from('learning_space_participants')
        .select('learning_space_id')
        .eq('profile_id', profileId)
        .eq('org_id', orgId)
        .is('deleted_at', null);
      if (spError) throw new InternalServerErrorException(spError.message);
      userSpaceIds = [
        ...new Set([
          ...(mySpaces ?? []).map((space) => space.learning_space_id),
          ...viewer.teamSpaceIds,
        ]),
      ];
      if (!userSpaceIds.length) return [];
    }
    // Staff read state belongs to the authenticated account, never a query-supplied account.
    const readAccountId = observer ? viewer.accountId : accountId;
    let query = supabase
      .from('learning_space_channels')
      .select(
        `
        channel_id,
        space:learning_spaces!learning_space_id(id, title, icon_key, subject, status, archived_at, deleted_at),
        channel:channels!channel_id(id, org_id, ui_theme_key, ui_defaults, updated_at, status, deleted_at)
        `,
      )
      .eq('org_id', orgId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .order('channel_id');
    if (!viewer.staff) query = query.in('learning_space_id', userSpaceIds);
    // Staff directories can exceed PostgREST's row limit.
    const data: NonNullable<Awaited<typeof query>['data']> = [];
    for (let offset = 0; ; offset += 500) {
      const page = await query.range(offset, offset + 499);
      if (page.error) throw new InternalServerErrorException(page.error.message);
      data.push(...(page.data ?? []));
      if (!page.data || page.data.length < 500) break;
    }

    const learningSpaceIds = (data ?? [])
      .map((row) => (row.space as { id?: string | null } | null)?.id ?? null)
      .filter(Boolean) as string[];
    const { data: participantRows, error: participantError } = learningSpaceIds.length
      ? await supabase
          .from('learning_space_participants')
          .select(
            `
            learning_space_id,
            profile_id,
            profile:profiles!profile_id(display_name, first_name, last_name, kind, ui_theme_key)
            `,
          )
          .in('learning_space_id', learningSpaceIds)
          .eq('org_id', orgId)
          .is('deleted_at', null)
      : { data: [], error: null };
    if (participantError)
      throw new InternalServerErrorException(participantError.message);

    const channelIds = (data ?? [])
      .map((row) => (row.channel as { id?: string | null } | null)?.id ?? null)
      .filter(Boolean) as string[];
    const [
      { data: readStateRows, error: readError },
      { data: threadReadStateRows, error: threadReadError },
    ] = channelIds.length
      ? await Promise.all([
          supabase
            .from('channel_read_state')
            .select('channel_id, unread_count, manually_marked_unread')
            .eq('account_id', readAccountId)
            .in('channel_id', channelIds)
            .is('thread_id', null)
            .is('deleted_at', null),
          supabase
            .from('channel_read_state')
            .select('channel_id, unread_count')
            .eq('account_id', readAccountId)
            .in('channel_id', channelIds)
            .not('thread_id', 'is', null)
            .is('deleted_at', null),
        ])
      : [
          { data: [], error: null },
          { data: [], error: null },
        ];
    if (readError) throw new InternalServerErrorException(readError.message);
    if (threadReadError) throw new InternalServerErrorException(threadReadError.message);
    // Staff see every classroom (or their teams'); mark the ones they take part in.
    const engagedChannelIds = observer
      ? await this.staffEngagedChannelIds(supabase, {
          orgId,
          accountId: viewer.accountId,
          channelIds,
          participantRows: participantRows ?? [],
          channelIdBySpaceId: new Map(
            (data ?? []).flatMap((row) => {
              const spaceId = (row.space as { id?: string | null } | null)?.id;
              const channelId = (row.channel as { id?: string | null } | null)?.id;
              return spaceId && channelId ? [[spaceId, channelId] as const] : [];
            }),
          ),
        })
      : null;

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
    const studentProfilesBySpaceId = new Map<
      string,
      Array<{ name: string; themeKey?: string | null }>
    >();
    const participantProfilesBySpaceId = new Map<
      string,
      Array<{
        name: string;
        kind: 'educator' | 'guardian' | 'child' | 'staff' | 'system';
        themeKey?: string | null;
      }>
    >();
    for (const row of participantRows ?? []) {
      const spaceId = row.learning_space_id as string | null;
      const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
      if (
        !spaceId ||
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

      const existingParticipants = participantProfilesBySpaceId.get(spaceId) ?? [];
      if (
        !existingParticipants.some(
          (participant) =>
            participant.name === displayName && participant.kind === profile.kind,
        )
      ) {
        existingParticipants.push({
          name: displayName,
          kind: profile.kind,
          themeKey: profile.ui_theme_key ?? null,
        });
        participantProfilesBySpaceId.set(spaceId, existingParticipants);
      }

      if (profile.kind !== 'child') continue;

      const existing = studentProfilesBySpaceId.get(spaceId) ?? [];
      if (existing.some((student) => student.name === displayName)) continue;

      existing.push({
        name: displayName,
        themeKey: profile.ui_theme_key ?? null,
      });
      studentProfilesBySpaceId.set(spaceId, existing);
    }

    return (data ?? [])
      .filter((row) => {
        const space = row.space as {
          id?: string | null;
          status?: string | null;
          archived_at?: string | null;
          deleted_at?: string | null;
        } | null;
        const channel = row.channel as {
          status?: string;
          deleted_at?: string | null;
        } | null;
        return (
          channel &&
          channel.status === 'active' &&
          !channel.deleted_at &&
          space &&
          !space.deleted_at &&
          !space.archived_at &&
          (space.status === 'active' || space.status === 'paused')
        );
      })
      .map((row) => {
        const space = row.space as {
          id?: string | null;
          title?: string | null;
          icon_key?: string | null;
          subject?: string | null;
        };
        const channel = row.channel as unknown as {
          id: string;
          org_id: string;
          updated_at: string;
          ui_theme_key?: string | null;
          ui_defaults?: unknown;
        };
        return {
          id: channel.id,
          org_id: channel.org_id,
          topic: space.title ?? null,
          description: space.subject ?? null,
          kind: 'channel',
          is_learning_space: true,
          viewer_engaged: engagedChannelIds?.has(channel.id) ?? true,
          updated_at: channel.updated_at,
          unread_count: Math.max(0, readStateByChannelId.get(channel.id) ?? 0),
          thread_unread_count: Math.max(0, threadUnreadByChannelId.get(channel.id) ?? 0),
          is_manually_unread: manuallyUnreadByChannelId.get(channel.id) ?? false,
          last_message_text: null,
          last_message_at: null,
          last_message_sender: null,
          icon_key: space.icon_key ?? null,
          themeKey: channel.ui_theme_key ?? null,
          messageUiThemeKey: resolveMessageUiThemeKey(channel.ui_defaults) ?? 'feed',
          student_profiles: space.id
            ? (studentProfilesBySpaceId.get(space.id) ?? [])
            : [],
          participant_profiles: space.id
            ? (participantProfilesBySpaceId.get(space.id) ?? [])
            : [],
        };
      });
  }

  /** Classrooms a staff member belongs to or has posted in (messages or thread replies). */
  private async staffEngagedChannelIds(
    supabase: ReturnType<typeof createSupabaseSessionClient>,
    input: {
      orgId: string;
      accountId: string;
      channelIds: string[];
      participantRows: Array<{ learning_space_id: unknown; profile_id?: unknown }>;
      channelIdBySpaceId: Map<string, string>;
    },
  ): Promise<Set<string>> {
    const engaged = new Set<string>();
    if (!input.channelIds.length) return engaged;
    const { data: ownProfiles, error: profileError } = await supabase
      .from('profiles')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('account_id', input.accountId)
      .is('deleted_at', null);
    if (profileError) throw new InternalServerErrorException(profileError.message);
    const ownProfileIds = (ownProfiles ?? []).map((profile) => profile.id as string);
    if (!ownProfileIds.length) return engaged;
    const own = new Set(ownProfileIds);
    for (const row of input.participantRows) {
      const channelId = input.channelIdBySpaceId.get(row.learning_space_id as string);
      if (channelId && own.has(row.profile_id as string)) engaged.add(channelId);
    }
    const remaining = input.channelIds.filter((id) => !engaged.has(id));
    // Bounded batches keep the channel filter inside URL limits. Each round only
    // asks about classrooms not yet found, so heavy posters don't page every message.
    for (let start = 0; start < remaining.length; start += 100) {
      let unknown = remaining.slice(start, start + 100);
      while (unknown.length) {
        const { data: posted, error } = await supabase
          .from('messages')
          .select('channel_id')
          .eq('org_id', input.orgId)
          .in('channel_id', unknown)
          .in('sender_profile_id', ownProfileIds)
          .is('deleted_at', null)
          .limit(STAFF_ENGAGEMENT_PAGE_SIZE);
        if (error) throw new InternalServerErrorException(error.message);
        for (const row of posted ?? []) engaged.add(row.channel_id as string);
        if (!posted || posted.length < STAFF_ENGAGEMENT_PAGE_SIZE) break;
        unknown = unknown.filter((id) => !engaged.has(id));
      }
    }
    return engaged;
  }

  async participants(accessToken: string, orgId: string, spaceId: string) {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('learning_space_participants')
      .select(
        `
        learning_space_id,
        profile:profiles!profile_id(id, display_name, first_name, last_name, kind, ui_theme_key)
      `,
      )
      .eq('org_id', orgId)
      .eq('learning_space_id', spaceId)
      .is('deleted_at', null);
    if (error) throw new InternalServerErrorException(error.message);
    return data ?? [];
  }

  /**
   * The header of a classroom's primary channel. Reads with the caller's
   * session, so a channel they cannot see comes back as null.
   */
  async channelMeta(
    accessToken: string,
    channelId: string,
  ): Promise<SpaceChannelMetaVM | null> {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('learning_space_channels')
      .select(
        `
        space:learning_spaces!learning_space_id(id, title, subject, icon_key, description, deleted_at),
        channel:channels!channel_id(ui_theme_key, ui_defaults, live_session_config)
      `,
      )
      .eq('channel_id', channelId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(error.message);

    const one = <T>(value: T | T[] | null | undefined) =>
      (Array.isArray(value) ? value[0] : value) ?? null;
    const space = one(
      data?.space as unknown as {
        id: string;
        title: string | null;
        subject: string | null;
        icon_key: string | null;
        description: string | null;
        deleted_at: string | null;
      } | null,
    );
    const channel = one(
      data?.channel as unknown as {
        ui_theme_key: string | null;
        ui_defaults: unknown;
        live_session_config: unknown;
      } | null,
    );
    if (!space || space.deleted_at) return null;

    const participants = await supabase
      .from('learning_space_participants')
      .select(
        'profile:profiles!profile_id(display_name, first_name, last_name, kind, ui_theme_key)',
      )
      .eq('learning_space_id', space.id)
      .is('deleted_at', null);
    if (participants.error) {
      throw new InternalServerErrorException(participants.error.message);
    }

    return {
      title: space.title ?? null,
      subtitle: space.subject ?? null,
      iconKey: space.icon_key ?? null,
      themeKey: channel?.ui_theme_key ?? null,
      description: space.description ?? null,
      messageUiThemeKey: resolveMessageUiThemeKey(channel?.ui_defaults) ?? 'feed',
      liveSession: liveSessionFromConfig(channel?.live_session_config),
      ...channelMetaPeople(
        (participants.data ?? []).map((row) =>
          one(row.profile as unknown as MetaParticipantProfile | null),
        ),
      ),
    };
  }

  async supportChannel(accessToken: string, orgId: string) {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('channels')
      .select('id, topic, description, icon_key, ui_theme_key, ui_defaults, updated_at')
      .eq('org_id', orgId)
      .eq('purpose', 'support')
      .eq('status', 'active')
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(error.message);
    return data;
  }
}
