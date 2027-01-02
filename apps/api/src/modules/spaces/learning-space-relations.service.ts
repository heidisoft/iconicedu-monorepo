import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  LearningSpaceByChannelVM,
  LearningSpaceChannelRow,
  LearningSpaceParticipantRow,
  LearningSpaceRelationsVM,
  LearningSpaceRow,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

type Db = ReturnType<typeof createSupabaseSessionClient>;

const SPACE_COLUMNS =
  'id, org_id, kind, status, title, icon_key, subject, description, created_at, created_by, updated_at, updated_by, archived_at, deleted_at, deleted_by';
const CHANNEL_LINK_COLUMNS =
  'id, org_id, learning_space_id, channel_id, is_primary, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';
const PARTICIPANT_COLUMNS =
  'id, org_id, learning_space_id, profile_id, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';

function rows<T>(result: { data: T[] | null; error: { message: string } | null }) {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** The channel links and participants of these classrooms. */
async function relationsOf(db: Db, orgId: string, spaceIds: string[]) {
  if (!spaceIds.length) return { channels: [], participants: [] };
  const [channels, participants] = await Promise.all([
    db
      .from('learning_space_channels')
      .select(CHANNEL_LINK_COLUMNS)
      .eq('org_id', orgId)
      .in('learning_space_id', spaceIds)
      .is('deleted_at', null)
      .returns<LearningSpaceChannelRow[]>(),
    db
      .from('learning_space_participants')
      .select(PARTICIPANT_COLUMNS)
      .eq('org_id', orgId)
      .in('learning_space_id', spaceIds)
      .is('deleted_at', null)
      .returns<LearningSpaceParticipantRow[]>(),
  ]);
  return { channels: rows(channels), participants: rows(participants) };
}

/**
 * Classrooms as web's sidebar and classroom page show them (ADR-038 phase 5d). Every read
 * uses the person's session, as web's did, so row-level security decides what they see.
 */
@Injectable()
export class LearningSpaceRelationsService {
  async list(accessToken: string, orgId: string): Promise<LearningSpaceRelationsVM> {
    const db = createSupabaseSessionClient(accessToken);
    const spaces = rows(
      await db
        .from('learning_spaces')
        .select(SPACE_COLUMNS)
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .returns<LearningSpaceRow[]>(),
    );
    return {
      spaces,
      ...(await relationsOf(
        db,
        orgId,
        spaces.map((space) => space.id),
      )),
    };
  }

  async byChannel(
    accessToken: string,
    orgId: string,
    channelId: string,
  ): Promise<LearningSpaceByChannelVM | null> {
    const db = createSupabaseSessionClient(accessToken);
    const link = rows(
      await db
        .from('learning_space_channels')
        .select('learning_space_id')
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .is('deleted_at', null)
        .limit(1)
        .returns<{ learning_space_id: string }[]>(),
    )[0];
    if (!link) return null;
    const spaceId = link.learning_space_id;
    const [space, next, relations] = await Promise.all([
      db
        .from('learning_spaces')
        .select(SPACE_COLUMNS)
        .eq('org_id', orgId)
        .eq('id', spaceId)
        .is('deleted_at', null)
        .maybeSingle<LearningSpaceRow>(),
      db
        .from('class_schedules')
        .select('id')
        .eq('org_id', orgId)
        .eq('source_learning_space_id', spaceId)
        .is('deleted_at', null)
        .gte('start_at', new Date().toISOString())
        .order('start_at', { ascending: true })
        .limit(1)
        .returns<{ id: string }[]>(),
      relationsOf(db, orgId, [spaceId]),
    ]);
    if (space.error) throw new InternalServerErrorException(space.error.message);
    if (!space.data) return null;
    return {
      space: space.data,
      ...relations,
      nextScheduleId: rows(next)[0]?.id ?? null,
    };
  }
}
