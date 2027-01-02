import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChannelVM,
  ClassScheduleVM,
  LearningSpaceVM,
  UserProfileVM,
} from '@iconicedu/shared-types';
import type {
  LearningSpaceRow,
  LearningSpaceChannelRow,
  LearningSpaceParticipantRow,
} from '@iconicedu/shared-types';
import { groupBy } from '@iconicedu/utils';

import {
  getLearningSpaceByChannel,
  getLearningSpaceRelations,
} from '@iconicedu/web/lib/api/learning-spaces';
import { mapLearningSpaceRowToVM } from '@iconicedu/web/lib/spaces/mappers/learning-space.mapper';
import { buildChannelById } from '@iconicedu/web/lib/channels/builders/channel.builder';
import { buildUserProfilesByIds } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import { buildClassScheduleById } from '@iconicedu/web/lib/schedules/builders/class-schedule.builder';

type LearningSpaceRelations = {
  channels: LearningSpaceChannelRow[];
  participants: LearningSpaceParticipantRow[];
};

type BuildLearningSpaceOptions = {
  accountId?: string | null;
};

async function resolveChannels(
  supabase: SupabaseClient,
  orgId: string,
  rows: LearningSpaceChannelRow[],
  options: BuildLearningSpaceOptions = {},
): Promise<{ primaryChannel: ChannelVM | null; relatedChannels: ChannelVM[] }> {
  const channels = (
    await Promise.all(
      rows.map((row) =>
        buildChannelById(supabase, orgId, row.channel_id, {
          accountId: options.accountId ?? undefined,
        }),
      ),
    )
  ).filter((channel): channel is ChannelVM => Boolean(channel));

  const primaryRow = rows.find((row) => row.is_primary);
  const primaryChannel =
    channels.find((channel) => channel.ids.id === primaryRow?.channel_id) ??
    channels[0] ??
    null;

  const relatedChannels = primaryChannel
    ? channels.filter((channel) => channel.ids.id !== primaryChannel.ids.id)
    : channels;

  return { primaryChannel, relatedChannels };
}

async function resolveParticipants(
  supabase: SupabaseClient,
  orgId: string,
  rows: LearningSpaceParticipantRow[],
): Promise<UserProfileVM[]> {
  const profilesById = await buildUserProfilesByIds(
    supabase,
    orgId,
    rows.map((row) => row.profile_id),
  );
  return rows
    .map((row) => profilesById.get(row.profile_id))
    .filter((profile): profile is UserProfileVM => Boolean(profile));
}

async function resolveSchedule(
  supabase: SupabaseClient,
  orgId: string,
  scheduleId?: string | null,
): Promise<ClassScheduleVM | null> {
  return scheduleId ? buildClassScheduleById(supabase, orgId, scheduleId) : null;
}

async function buildLearningSpaceFromRow(
  supabase: SupabaseClient,
  row: LearningSpaceRow,
  relations: LearningSpaceRelations,
  scheduleId?: string | null,
  options: BuildLearningSpaceOptions = {},
): Promise<LearningSpaceVM | null> {
  const { primaryChannel, relatedChannels } = await resolveChannels(
    supabase,
    row.org_id,
    relations.channels,
    options,
  );
  if (!primaryChannel) {
    return null;
  }

  const participants = await resolveParticipants(
    supabase,
    row.org_id,
    relations.participants,
  );

  const scheduleSeries = await resolveSchedule(supabase, row.org_id, scheduleId);

  return mapLearningSpaceRowToVM(row, {
    channels: {
      primaryChannel,
      relatedChannels: relatedChannels.length ? relatedChannels : undefined,
    },
    participants,
    scheduleSeries,
  });
}

// Sidebar-only classroom list: instead of resolving each
// learning space's channels via `buildChannelById` (one query set per channel, plus a
// full thread/message/media/file rebuild each caller already paid for once via
// `buildChannelsSidebarProjection`), it looks channels up from a shared map built by
// the caller. It also batches participant profile hydration across every space in one
// call instead of once per space. No schedule series is resolved (sidebar rendering
// doesn't need it).
export async function buildLearningSpacesSidebarProjection(
  supabase: SupabaseClient,
  orgId: string,
  channelsById: Map<string, ChannelVM>,
): Promise<LearningSpaceVM[]> {
  const {
    spaces: learningSpaces,
    channels: channelRelations,
    participants: participantRelations,
  } = await getLearningSpaceRelations(supabase, orgId);
  if (!learningSpaces.length) {
    return [];
  }

  const channelRowsBySpace = groupBy(channelRelations, (row) => row.learning_space_id);
  const participantRowsBySpace = groupBy(
    participantRelations,
    (row) => row.learning_space_id,
  );

  const allParticipantProfileIds = Array.from(
    new Set(participantRelations.map((row) => row.profile_id)),
  );
  const profilesById = await buildUserProfilesByIds(
    supabase,
    orgId,
    allParticipantProfileIds,
  );

  const results = learningSpaces.map((space) => {
    const channelRows = channelRowsBySpace.get(space.id) ?? [];
    const channels = channelRows
      .map((row) => channelsById.get(row.channel_id))
      .filter((channel): channel is ChannelVM => Boolean(channel));

    const primaryRow = channelRows.find((row) => row.is_primary);
    const primaryChannel =
      channels.find((channel) => channel.ids.id === primaryRow?.channel_id) ??
      channels[0] ??
      null;
    if (!primaryChannel) {
      return null;
    }

    const relatedChannels = channels.filter(
      (channel) => channel.ids.id !== primaryChannel.ids.id,
    );
    const participants = (participantRowsBySpace.get(space.id) ?? [])
      .map((row) => profilesById.get(row.profile_id))
      .filter((profile): profile is NonNullable<typeof profile> => Boolean(profile));

    return mapLearningSpaceRowToVM(space, {
      channels: {
        primaryChannel,
        relatedChannels: relatedChannels.length ? relatedChannels : undefined,
      },
      participants,
      scheduleSeries: null,
    });
  });

  return results.filter((space): space is LearningSpaceVM => Boolean(space));
}

export async function buildLearningSpaceByChannelId(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  options: BuildLearningSpaceOptions = {},
): Promise<LearningSpaceVM | null> {
  const found = await getLearningSpaceByChannel(supabase, orgId, channelId);
  if (!found) {
    return null;
  }

  return buildLearningSpaceFromRow(
    supabase,
    found.space,
    { channels: found.channels, participants: found.participants },
    found.nextScheduleId,
    options,
  );
}
