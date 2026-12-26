import { randomUUID } from 'crypto';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { LearningSpaceWriteResult } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import {
  assertPermissionOn,
  requireOrgPermissionOn,
} from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import type { LearningSpaceWriteInput } from './learning-space-write.dto';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const CHANNEL_CAPABILITIES = ['has_schedule', 'has_homework', 'has_summaries'] as const;

function fail(table: string, error: { message: string } | null): void {
  if (error) throw new InternalServerErrorException(`${table}: ${error.message}`);
}

/**
 * Admin classroom create and edit (ADR-012). The web form used to write these
 * tables itself under RLS, which knows nothing about custom roles; here each
 * action checks its own permission and every participant must belong to the org.
 * Schedules go through SchedulesService as a trusted caller.
 */
@Injectable()
export class LearningSpaceWriteService {
  constructor(private readonly schedules: SchedulesService) {}

  /** Needs `classrooms.create`; the first schedule is part of creating. */
  async create(
    authUserId: string,
    input: LearningSpaceWriteInput,
  ): Promise<LearningSpaceWriteResult> {
    const { accountId } = await requireOrgPermission(
      authUserId,
      input.orgId,
      'classrooms.create',
    );
    const supabase = createSupabaseServiceClient();
    const actor = await this.actorProfileId(supabase, input.orgId, accountId);
    await this.assertParticipantsInOrg(supabase, input);

    const orgId = input.orgId;
    const learningSpaceId = randomUUID();
    const channelId = randomUUID();
    const now = new Date().toISOString();
    const audit = {
      created_at: now,
      created_by: actor,
      updated_at: now,
      updated_by: actor,
    };

    fail(
      'learning_spaces',
      (
        await supabase.from('learning_spaces').insert({
          id: learningSpaceId,
          org_id: orgId,
          kind: input.basics.kind,
          status: 'active',
          title: input.basics.title,
          icon_key: input.basics.iconKey,
          subject: input.basics.subject,
          description: input.basics.description,
          ...audit,
        })
      ).error,
    );
    fail(
      'channels',
      (
        await supabase.from('channels').insert({
          id: channelId,
          org_id: orgId,
          kind: 'channel',
          topic: input.basics.title,
          icon_key: input.basics.iconKey,
          description: input.basics.description,
          visibility: 'private',
          purpose: 'learning-space',
          status: 'active',
          posting_policy_kind: 'members-only',
          allow_threads: true,
          allow_reactions: true,
          ui_theme_key: input.channel.themeKey,
          ui_defaults: input.channel.uiDefaults,
          live_session_config: input.channel.liveSessionConfig,
          primary_entity_kind: 'learning_space',
          primary_entity_id: learningSpaceId,
          created_by_profile_id: actor,
          ...audit,
        })
      ).error,
    );
    fail(
      'learning_space_channels',
      (
        await supabase.from('learning_space_channels').insert({
          id: randomUUID(),
          org_id: orgId,
          learning_space_id: learningSpaceId,
          channel_id: channelId,
          is_primary: true,
          ...audit,
        })
      ).error,
    );
    await this.insertMembers(supabase, input, { learningSpaceId, channelId, audit, now });
    fail(
      'channel_capabilities',
      (
        await supabase.from('channel_capabilities').insert(
          CHANNEL_CAPABILITIES.map((capability) => ({
            id: randomUUID(),
            org_id: orgId,
            channel_id: channelId,
            capability,
            ...audit,
          })),
        )
      ).error,
    );

    const { scheduleIds } = await this.schedules.replaceSchedulesForLearningSpaceAs(
      {
        orgId,
        learningSpaceId,
        channelId,
        createdBy: actor,
        title: input.basics.title,
        description: input.basics.description,
        themeKey: input.channel.themeKey,
        participants: input.scheduleParticipants,
        schedules: input.schedules?.rows ?? [],
        removedScheduleIds: [],
      },
      actor,
    );
    return { learningSpaceId, channelId, scheduleIds };
  }

  /**
   * Needs `classrooms.update`, and `classrooms.schedule` as well when the
   * request changes the schedules (`input.schedules` is sent).
   */
  async update(
    authUserId: string,
    learningSpaceId: string,
    input: LearningSpaceWriteInput,
  ): Promise<LearningSpaceWriteResult> {
    // ADR-037: the role, or a team that looks after this classroom.
    const target = { classroomId: learningSpaceId };
    const access = await requireOrgPermissionOn(
      authUserId,
      input.orgId,
      'classrooms.update',
      target,
    );
    if (input.schedules)
      await assertPermissionOn(authUserId, access, 'classrooms.schedule', target);
    const supabase = createSupabaseServiceClient();
    const orgId = input.orgId;
    const actor = await this.actorProfileId(supabase, orgId, access.accountId);
    const channelId = await this.primaryChannelId(supabase, orgId, learningSpaceId);
    await this.assertParticipantsInOrg(supabase, input);
    const schedules = input.schedules && {
      orgId,
      learningSpaceId,
      channelId,
      createdBy: actor,
      title: input.basics.title,
      description: input.basics.description,
      themeKey: input.channel.themeKey,
      participants: input.scheduleParticipants,
      schedules: input.schedules.rows,
      removedScheduleIds: input.schedules.removedScheduleIds,
    };
    // Schedules are saved last, so a refusal must come before anything is.
    if (schedules) await this.schedules.assertSchedulesCanChange(schedules);
    const now = new Date().toISOString();
    const audit = {
      created_at: now,
      created_by: actor,
      updated_at: now,
      updated_by: actor,
    };

    fail(
      'learning_spaces',
      (
        await supabase
          .from('learning_spaces')
          .update({
            title: input.basics.title,
            kind: input.basics.kind,
            icon_key: input.basics.iconKey,
            subject: input.basics.subject,
            description: input.basics.description,
            updated_at: now,
            updated_by: actor,
          })
          .eq('org_id', orgId)
          .eq('id', learningSpaceId)
          .is('deleted_at', null)
      ).error,
    );
    fail(
      'channels',
      (
        await supabase
          .from('channels')
          .update({
            topic: input.basics.title,
            description: input.basics.description,
            icon_key: input.basics.iconKey,
            ui_theme_key: input.channel.themeKey,
            ui_defaults: input.channel.uiDefaults,
            live_session_config: input.channel.liveSessionConfig,
            updated_at: now,
            updated_by: actor,
          })
          .eq('org_id', orgId)
          .eq('id', channelId)
          .is('deleted_at', null)
      ).error,
    );
    fail(
      'learning_space_participants',
      (
        await supabase
          .from('learning_space_participants')
          .delete()
          .eq('org_id', orgId)
          .eq('learning_space_id', learningSpaceId)
      ).error,
    );
    fail(
      'channel_members',
      (
        await supabase
          .from('channel_members')
          .delete()
          .eq('org_id', orgId)
          .eq('channel_id', channelId)
      ).error,
    );
    await this.insertMembers(supabase, input, { learningSpaceId, channelId, audit, now });

    const { scheduleIds } = schedules
      ? await this.schedules.replaceSchedulesForLearningSpaceAs(schedules, actor)
      : { scheduleIds: [] };
    return { learningSpaceId, channelId, scheduleIds };
  }

  private async insertMembers(
    supabase: ServiceClient,
    input: LearningSpaceWriteInput,
    target: {
      learningSpaceId: string;
      channelId: string;
      audit: Record<string, string>;
      now: string;
    },
  ) {
    fail(
      'learning_space_participants',
      (
        await supabase.from('learning_space_participants').insert(
          input.participants.map(({ profileId }) => ({
            id: randomUUID(),
            org_id: input.orgId,
            learning_space_id: target.learningSpaceId,
            profile_id: profileId,
            ...target.audit,
          })),
        )
      ).error,
    );
    fail(
      'channel_members',
      (
        await supabase.from('channel_members').insert(
          input.participants.map(({ profileId }) => ({
            id: randomUUID(),
            org_id: input.orgId,
            channel_id: target.channelId,
            profile_id: profileId,
            joined_at: target.now,
            role_in_channel: null,
            ...target.audit,
          })),
        )
      ).error,
    );
  }

  /** The service role bypasses RLS, so every member must be checked against the org. */
  private async assertParticipantsInOrg(
    supabase: ServiceClient,
    input: LearningSpaceWriteInput,
  ) {
    const ids = input.participants.map(({ profileId }) => profileId);
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .eq('org_id', input.orgId)
      .in('id', ids)
      .is('deleted_at', null)
      .returns<Array<{ id: string }>>();
    fail('profiles', error);
    const found = new Set((data ?? []).map(({ id }) => id));
    if (ids.some((id) => !found.has(id))) {
      throw new BadRequestException('Every participant must belong to this organization');
    }
  }

  private async primaryChannelId(
    supabase: ServiceClient,
    orgId: string,
    learningSpaceId: string,
  ): Promise<string> {
    const { data: space, error: spaceError } = await supabase
      .from('learning_spaces')
      .select('id')
      .eq('org_id', orgId)
      .eq('id', learningSpaceId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    fail('learning_spaces', spaceError);
    if (!space) throw new NotFoundException('Class not found');
    const { data, error } = await supabase
      .from('learning_space_channels')
      .select('channel_id')
      .eq('org_id', orgId)
      .eq('learning_space_id', learningSpaceId)
      .eq('is_primary', true)
      .is('deleted_at', null)
      .maybeSingle<{ channel_id: string }>();
    fail('learning_space_channels', error);
    if (!data?.channel_id) throw new NotFoundException('Primary channel not found');
    return data.channel_id;
  }

  /** The caller's staff profile (or first profile) in the org, for audit columns. */
  private async actorProfileId(
    supabase: ServiceClient,
    orgId: string,
    accountId: string,
  ): Promise<string> {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, kind')
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .returns<Array<{ id: string; kind: string | null }>>();
    fail('profiles', error);
    const profiles = data ?? [];
    const profile = profiles.find(({ kind }) => kind === 'staff') ?? profiles[0];
    if (!profile) throw new BadRequestException('No profile in this organization');
    return profile.id;
  }
}
