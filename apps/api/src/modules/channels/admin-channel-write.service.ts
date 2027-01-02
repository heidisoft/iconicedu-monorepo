import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  CONVERSATION_PRESETS,
  conversationSettingsProblem,
  conversationTypeOf,
  defaultMembership,
  type ChannelMembershipVM,
  type ChannelCreatePayload,
  type ChannelPurpose,
  type ChannelStatus,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import {
  defaultMessageUiThemeKeyForChannelKind,
  toStoredLiveSessionConfig,
  withInfoPanelDisabled,
} from '@iconicedu/utils';
import { requireActiveAccount } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { addOnEnabled } from '@iconicedu/api/lib/org/add-ons';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';

type ExistingChannel = {
  id: string;
  kind: string;
  topic: string;
  description: string | null;
  icon_key: string | null;
  visibility: string;
  purpose: ChannelPurpose;
  status: ChannelStatus;
  posting_policy_kind: string;
  allow_threads: boolean | null;
  allow_reactions: boolean | null;
  join_mode: ChannelMembershipVM['joinMode'];
  audience_kinds: string[] | null;
  slow_mode_seconds: number | null;
  approval_posts: number | null;
};

type Actor = { accountId: string; profileId: string };

function fail(error: { message: string } | null): void {
  if (error) throw new InternalServerErrorException(error.message);
}

const isDirect = (kind: string) => kind === 'dm' || kind === 'group_dm';

const sameAudience = (a: string[] | null, b: string[] | null) =>
  [...(a ?? [])].sort().join() === [...(b ?? [])].sort().join();

/**
 * Who is in a channel everyone in its audience belongs to is decided by the database
 * (ADR-028 §8), so a list from the form only marks managers among its members.
 */
function rolesOnly(
  participants: ChannelCreatePayload['participants'],
  members: Map<string, string | null>,
) {
  return participants.filter(
    (item) =>
      members.has(item.profileId) &&
      Boolean(item.roleInChannel) &&
      (members.get(item.profileId) ?? 'member') !== item.roleInChannel,
  );
}

/**
 * Creating, changing, archiving and deleting channels from the admin screens. The web app
 * used to write these tables itself under row-level security, which counted every tutor
 * as a manager. Here each action needs its own permission, everyone added has to belong
 * to the organization, and every change is in the audit log.
 */
@Injectable()
export class AdminChannelWriteService {
  async create(
    authUserId: string,
    orgId: string,
    payload: ChannelCreatePayload,
  ): Promise<{ channelId: string }> {
    const supabase = createSupabaseServiceClient();
    const actor = await this.authorize(supabase, authUserId, orgId, 'channels.create');
    if (isDirect(payload.basics.kind)) {
      throw new BadRequestException(
        'Direct messages are started by the people in them, not created here',
      );
    }
    const type = conversationTypeOf(payload.basics.kind, payload.basics.purpose);
    if (!CONVERSATION_PRESETS[type].createdInAdmin) {
      throw new BadRequestException(
        'A class’s channel is created with its classroom, not here',
      );
    }
    // ADR-040 §8: a community needs the Community channels add-on.
    if (
      type === 'community' &&
      !(await addOnEnabled(orgId, 'community_channels', supabase))
    )
      throw new NotFoundException('Community channels are not switched on');
    const membership =
      payload.membership ?? defaultMembership(type, payload.basics.visibility);
    this.assertAllowed(payload, membership);
    await this.assertInOrg(
      supabase,
      orgId,
      payload.participants.map((participant) => participant.profileId),
    );

    const channelId = randomUUID();
    const now = new Date().toISOString();
    const { error } = await supabase.from('channels').insert({
      id: channelId,
      org_id: orgId,
      ...this.settings(payload),
      ...this.communitySettings(payload),
      join_mode: membership.joinMode,
      audience_kinds: membership.audienceKinds,
      kind: payload.basics.kind,
      ui_defaults: withInfoPanelDisabled(this.uiDefaults(payload)),
      status: payload.lifecycle?.status ?? 'active',
      archived_at: payload.lifecycle?.status === 'archived' ? now : null,
      created_by_profile_id: actor.profileId,
      created_at: now,
      created_by: actor.profileId,
      updated_at: now,
      updated_by: actor.profileId,
    });
    fail(error);
    if (type === 'community') {
      // Nobody is put into a community: people join by agreeing to its rules.
    } else if (membership.joinMode === 'automatic') {
      const members = await this.members(supabase, orgId, channelId);
      await this.saveMembers(
        supabase,
        orgId,
        channelId,
        actor,
        rolesOnly(payload.participants, members),
        now,
        members,
      );
    } else {
      await this.saveMembers(
        supabase,
        orgId,
        channelId,
        actor,
        payload.participants,
        now,
      );
    }
    await this.saveCapabilities(supabase, orgId, channelId, actor, payload, now);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'channel.created',
      targetType: 'channel',
      targetId: channelId,
      details: {
        topic: payload.basics.topic,
        purpose: payload.basics.purpose,
        joinMode: membership.joinMode,
        audienceKinds: membership.audienceKinds,
      },
    });
    return { channelId };
  }

  async update(
    authUserId: string,
    orgId: string,
    channelId: string,
    payload: ChannelCreatePayload,
  ): Promise<{ success: true }> {
    const supabase = createSupabaseServiceClient();
    const actor = await this.authorize(supabase, authUserId, orgId, 'channels.update');
    const channel = await this.load(supabase, orgId, channelId);
    const members = await this.members(supabase, orgId, channelId);

    const status = payload.lifecycle?.status ?? channel.status;
    if (status !== channel.status) {
      await requireOrgPermission(authUserId, orgId, 'channels.archive');
    }
    const before: ChannelMembershipVM = channel.join_mode
      ? {
          joinMode: channel.join_mode,
          audienceKinds: channel.audience_kinds as ChannelMembershipVM['audienceKinds'],
        }
      : defaultMembership(
          conversationTypeOf(
            channel.kind as ChannelCreatePayload['basics']['kind'],
            channel.purpose,
          ),
          channel.visibility as ChannelCreatePayload['basics']['visibility'],
        );
    const membership = payload.membership ?? before;
    const automatic = membership.joinMode === 'automatic';
    const wanted = new Set(payload.participants.map((item) => item.profileId));
    // People join and leave a community themselves; the form only marks managers.
    const joinsThemselves = automatic || channel.purpose === 'community';
    const added = joinsThemselves ? [] : [...wanted].filter((id) => !members.has(id));
    const removed = joinsThemselves
      ? []
      : [...members.keys()].filter((id) => !wanted.has(id));
    const settings = this.settings(payload);
    const community = this.communitySettings(payload);
    const changed = Object.entries({
      topic: channel.topic !== settings.topic,
      description: (channel.description ?? null) !== settings.description,
      icon: (channel.icon_key ?? null) !== settings.icon_key,
      visibility: channel.visibility !== settings.visibility,
      purpose: channel.purpose !== settings.purpose,
      kind: channel.kind !== payload.basics.kind,
      posting: channel.posting_policy_kind !== settings.posting_policy_kind,
      threads: (channel.allow_threads ?? true) !== settings.allow_threads,
      reactions: (channel.allow_reactions ?? true) !== settings.allow_reactions,
      slowMode:
        'slow_mode_seconds' in community &&
        community.slow_mode_seconds !== channel.slow_mode_seconds,
      approval:
        'approval_posts' in community &&
        community.approval_posts !== channel.approval_posts,
      members: added.length > 0 || removed.length > 0,
      membership:
        before.joinMode !== membership.joinMode ||
        !sameAudience(before.audienceKinds, membership.audienceKinds),
    })
      .filter(([, value]) => value)
      .map(([name]) => name);

    if (
      changed.includes('kind') ||
      conversationTypeOf(payload.basics.kind, payload.basics.purpose) !==
        conversationTypeOf(payload.basics.kind, channel.purpose)
    ) {
      throw new BadRequestException('A conversation cannot become another type');
    }
    if (isDirect(channel.kind) && changed.length) {
      throw new BadRequestException(
        'A direct message belongs to the people in it. It can only be archived or restored',
      );
    }
    // Settings saved before types had rules stay as they are until someone changes them.
    if (
      ['visibility', 'posting', 'threads', 'reactions', 'membership'].some((name) =>
        changed.includes(name),
      )
    ) {
      this.assertAllowed(payload, membership);
    }
    await this.assertInOrg(supabase, orgId, added);

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('channels')
      .update({
        ...settings,
        ...community,
        join_mode: membership.joinMode,
        audience_kinds: membership.audienceKinds,
        ui_defaults: this.uiDefaults(payload),
        status,
        ...(status !== channel.status
          ? { archived_at: status === 'archived' ? now : null }
          : {}),
        updated_at: now,
        updated_by: actor.profileId,
      })
      .eq('org_id', orgId)
      .eq('id', channelId)
      .is('deleted_at', null);
    fail(error);

    // Saving an automatic channel has just made its members match the audience.
    const current = automatic ? await this.members(supabase, orgId, channelId) : members;
    // Only the difference is written, so people keep the date they joined and what
    // they have read.
    await this.saveMembers(
      supabase,
      orgId,
      channelId,
      actor,
      joinsThemselves
        ? rolesOnly(payload.participants, current)
        : payload.participants.filter((item) => {
            if (!members.has(item.profileId)) return true;
            // No role sent means "leave it": a class tutor stays a manager.
            return (
              Boolean(item.roleInChannel) &&
              (members.get(item.profileId) ?? 'member') !== item.roleInChannel
            );
          }),
      now,
      current,
    );
    if (removed.length) {
      const { error: removeError } = await supabase
        .from('channel_members')
        .update({
          deleted_at: now,
          deleted_by: actor.profileId,
          updated_at: now,
          updated_by: actor.profileId,
        })
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .in('profile_id', removed);
      fail(removeError);
    }
    await this.saveCapabilities(supabase, orgId, channelId, actor, payload, now);

    if (changed.length || status !== channel.status) {
      await recordOrgAuditEvent(supabase, {
        orgId,
        actorAccountId: actor.accountId,
        action: 'channel.updated',
        targetType: 'channel',
        targetId: channelId,
        details: {
          topic: settings.topic,
          changed: status !== channel.status ? [...changed, 'status'] : changed,
          ...(added.length ? { addedProfileIds: added } : {}),
          ...(removed.length ? { removedProfileIds: removed } : {}),
          ...(changed.includes('posting')
            ? { posting: [channel.posting_policy_kind, settings.posting_policy_kind] }
            : {}),
          ...(changed.includes('approval') && 'approval_posts' in community
            ? { approvalPosts: [channel.approval_posts, community.approval_posts] }
            : {}),
          ...(changed.includes('slowMode') && 'slow_mode_seconds' in community
            ? { slowMode: [channel.slow_mode_seconds, community.slow_mode_seconds] }
            : {}),
          ...(changed.includes('visibility')
            ? { visibility: [channel.visibility, settings.visibility] }
            : {}),
          ...(changed.includes('membership')
            ? {
                joinMode: [before.joinMode, membership.joinMode],
                audienceKinds: [before.audienceKinds, membership.audienceKinds],
              }
            : {}),
        },
      });
    }
    return { success: true };
  }

  async setStatus(
    authUserId: string,
    orgId: string,
    channelId: string,
    status: ChannelStatus,
  ): Promise<{ success: true }> {
    const supabase = createSupabaseServiceClient();
    const actor = await this.authorize(supabase, authUserId, orgId, 'channels.archive');
    const channel = await this.load(supabase, orgId, channelId);
    if (channel.status === status) return { success: true };
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('channels')
      .update({
        status,
        archived_at: status === 'archived' ? now : null,
        updated_at: now,
        updated_by: actor.profileId,
      })
      .eq('org_id', orgId)
      .eq('id', channelId);
    fail(error);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: status === 'archived' ? 'channel.archived' : 'channel.restored',
      targetType: 'channel',
      targetId: channelId,
      details: { topic: channel.topic },
    });
    return { success: true };
  }

  async remove(
    authUserId: string,
    orgId: string,
    channelId: string,
  ): Promise<{ success: true }> {
    const supabase = createSupabaseServiceClient();
    const actor = await this.authorize(supabase, authUserId, orgId, 'channels.archive');
    const channel = await this.load(supabase, orgId, channelId);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('channels')
      .update({
        deleted_at: now,
        deleted_by: actor.profileId,
        updated_at: now,
        updated_by: actor.profileId,
      })
      .eq('org_id', orgId)
      .eq('id', channelId);
    fail(error);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'channel.deleted',
      targetType: 'channel',
      targetId: channelId,
      details: { topic: channel.topic },
    });
    return { success: true };
  }

  /** The caller's account and own profile, with `permission` and an active account. */
  private async authorize(
    supabase: SupabaseServiceClient,
    authUserId: string,
    orgId: string,
    permission: OrgPermissionKey,
  ): Promise<Actor> {
    const { accountId } = await requireOrgPermission(authUserId, orgId, permission);
    await requireActiveAccount(supabase, authUserId, orgId);
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();
    fail(error);
    if (!data) throw new BadRequestException('Finish setting up your profile first');
    return { accountId, profileId: data.id };
  }

  private async load(
    supabase: SupabaseServiceClient,
    orgId: string,
    channelId: string,
  ): Promise<ExistingChannel> {
    const { data, error } = await supabase
      .from('channels')
      .select(
        'id, kind, topic, description, icon_key, visibility, purpose, status, posting_policy_kind, allow_threads, allow_reactions, join_mode, audience_kinds, slow_mode_seconds, approval_posts',
      )
      .eq('org_id', orgId)
      .eq('id', channelId)
      .is('deleted_at', null)
      .maybeSingle<ExistingChannel>();
    fail(error);
    if (!data) throw new NotFoundException('Channel not found');
    return data;
  }

  /** Current members and how each is marked in the channel. */
  private async members(
    supabase: SupabaseServiceClient,
    orgId: string,
    channelId: string,
  ): Promise<Map<string, string | null>> {
    const { data, error } = await supabase
      .from('channel_members')
      .select('profile_id, role_in_channel')
      .eq('org_id', orgId)
      .eq('channel_id', channelId)
      .is('deleted_at', null)
      .returns<Array<{ profile_id: string; role_in_channel: string | null }>>();
    fail(error);
    return new Map((data ?? []).map((row) => [row.profile_id, row.role_in_channel]));
  }

  private async assertInOrg(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileIds: string[],
  ) {
    const ids = [...new Set(profileIds)];
    if (!ids.length) return;
    // In pages, so a long list neither overflows the URL nor hits the row limit.
    for (let start = 0; start < ids.length; start += 200) {
      const page = ids.slice(start, start + 200);
      const { data, error } = await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .in('id', page)
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>();
      fail(error);
      if ((data ?? []).length !== page.length) {
        throw new BadRequestException('Someone you added is not in this organization');
      }
    }
  }

  /** The settings have to be ones this type of conversation offers (ADR-028 §1). */
  private assertAllowed(
    { basics, postingPolicy }: ChannelCreatePayload,
    membership: ChannelMembershipVM,
  ) {
    const problem = conversationSettingsProblem({
      membership,
      type: conversationTypeOf(basics.kind, basics.purpose),
      visibility: basics.visibility,
      postingPolicy: postingPolicy.kind,
      allowThreads: postingPolicy.allowThreads,
      allowReactions: postingPolicy.allowReactions,
    });
    if (problem) throw new BadRequestException(problem);
  }

  private settings(payload: ChannelCreatePayload) {
    return {
      topic: payload.basics.topic.trim(),
      description: payload.basics.description ?? null,
      icon_key: payload.basics.iconKey ?? null,
      visibility: payload.basics.visibility,
      purpose: payload.basics.purpose,
      ui_theme_key: payload.ui?.themeKey ?? 'teal',
      live_session_config: toStoredLiveSessionConfig(payload.liveSession),
      posting_policy_kind: payload.postingPolicy.kind,
      allow_threads: payload.postingPolicy.allowThreads ?? true,
      allow_reactions: payload.postingPolicy.allowReactions ?? true,
    };
  }

  /** Written only when sent, so an older form leaves them as they are. */
  private communitySettings({ basics, community }: ChannelCreatePayload) {
    if (basics.purpose !== 'community' || !community) return {};
    return {
      slow_mode_seconds: community.slowModeSeconds,
      approval_posts: community.approvalPosts,
    };
  }

  private uiDefaults(payload: ChannelCreatePayload) {
    return {
      ...(payload.ui ?? {}),
      messageUiThemeKey:
        payload.ui?.messageUiThemeKey ??
        defaultMessageUiThemeKeyForChannelKind(payload.basics.kind),
    };
  }

  /** Adds or re-adds people, and changes how existing members are marked. */
  private async saveMembers(
    supabase: SupabaseServiceClient,
    orgId: string,
    channelId: string,
    actor: Actor,
    participants: ChannelCreatePayload['participants'],
    now: string,
    existing: ReadonlyMap<string, string | null> = new Map(),
  ) {
    const role = (value: string | null | undefined) =>
      value === 'manager' ? 'manager' : null;
    const joining = participants.filter((item) => !existing.has(item.profileId));
    if (joining.length) {
      const { error } = await supabase.from('channel_members').upsert(
        joining.map((item) => ({
          org_id: orgId,
          channel_id: channelId,
          profile_id: item.profileId,
          role_in_channel: role(item.roleInChannel),
          joined_at: now,
          created_by: actor.profileId,
          updated_at: now,
          updated_by: actor.profileId,
          deleted_at: null,
          deleted_by: null,
        })),
        { onConflict: 'org_id,channel_id,profile_id' },
      );
      fail(error);
    }
    for (const item of participants.filter((entry) => existing.has(entry.profileId))) {
      const { error } = await supabase
        .from('channel_members')
        .update({
          role_in_channel: role(item.roleInChannel),
          updated_at: now,
          updated_by: actor.profileId,
        })
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .eq('profile_id', item.profileId);
      fail(error);
    }
  }

  private async saveCapabilities(
    supabase: SupabaseServiceClient,
    orgId: string,
    channelId: string,
    actor: Actor,
    payload: ChannelCreatePayload,
    now: string,
  ) {
    const { error: clearError } = await supabase
      .from('channel_capabilities')
      .delete()
      .eq('org_id', orgId)
      .eq('channel_id', channelId);
    fail(clearError);
    const capabilities = [...new Set(payload.capabilities ?? [])];
    if (!capabilities.length) return;
    const { error } = await supabase.from('channel_capabilities').insert(
      capabilities.map((capability) => ({
        org_id: orgId,
        channel_id: channelId,
        capability,
        created_at: now,
        created_by: actor.profileId,
        updated_at: now,
        updated_by: actor.profileId,
      })),
    );
    fail(error);
  }
}
