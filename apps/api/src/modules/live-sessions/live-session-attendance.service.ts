import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  ChannelLiveSessionParticipantEventRow,
  ChannelLiveSessionParticipantRow,
  ChannelLiveSessionRow,
  ChannelRow,
  LearningSpaceChannelRow,
  LearningSpaceRow,
  LiveSessionAttendanceDetailVM,
  ProfileRow,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  assertMayHoldSomewhere,
  assertPermissionOn,
} from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { buildLiveSessionAttendanceDetailVM } from './live-session-attendance.builder';

/** What the attendance page shows of a person: never their contact details. */
const PROFILE_COLUMNS =
  'id, org_id, account_id, kind, display_name, first_name, last_name, bio, avatar_source, avatar_url, avatar_seed';

/**
 * Loads a live session for someone who may read its attendance: `classrooms.attendance`
 * from their role, or from a team that looks after the session's classroom (ADR-037).
 * Reads with the service role only after that check.
 */
export async function loadSessionForAttendance(
  accessToken: string,
  orgId: string,
  sessionId: string,
) {
  const auth = await createSupabaseSessionClient(accessToken).auth.getUser();
  if (auth.error || !auth.data.user) throw new ForbiddenException('Unauthorized');
  const access = await loadOrgAccess(auth.data.user.id, orgId);
  assertMayHoldSomewhere(access, 'classrooms.attendance');
  const db = createSupabaseServiceClient();
  const session = await db
    .from('channel_live_sessions')
    .select('*')
    .eq('id', sessionId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<ChannelLiveSessionRow>();
  if (session.error) throw new InternalServerErrorException('Unable to load meeting');
  if (!session.data) throw new NotFoundException('Live session not found');
  await assertPermissionOn(auth.data.user.id, access, 'classrooms.attendance', {
    channelId: session.data.channel_id,
  });
  return { db, session: session.data };
}

function must<T>(result: { data: T | null; error: { message: string } | null }) {
  if (result.error) throw new InternalServerErrorException('Unable to load attendance');
  return result.data;
}

@Injectable()
export class LiveSessionAttendanceService {
  /** One live session's attendance, for the admin attendance page. */
  async detail(
    accessToken: string,
    orgId: string,
    sessionId: string,
  ): Promise<LiveSessionAttendanceDetailVM> {
    const { db, session } = await loadSessionForAttendance(accessToken, orgId, sessionId);
    const [channel, link, participants, events] = await Promise.all([
      db
        .from('channels')
        .select('*')
        .eq('org_id', orgId)
        .eq('id', session.channel_id)
        .is('deleted_at', null)
        .maybeSingle<ChannelRow>(),
      db
        .from('learning_space_channels')
        .select('*')
        .eq('org_id', orgId)
        .eq('channel_id', session.channel_id)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle<LearningSpaceChannelRow>(),
      db
        .from('channel_live_session_participants')
        .select('*')
        .eq('org_id', orgId)
        .eq('live_session_id', sessionId)
        .is('deleted_at', null)
        .returns<ChannelLiveSessionParticipantRow[]>(),
      db
        .from('channel_live_session_participant_events')
        .select('*')
        .eq('org_id', orgId)
        .eq('live_session_id', sessionId)
        .is('deleted_at', null)
        .order('occurred_at', { ascending: true })
        .returns<ChannelLiveSessionParticipantEventRow[]>(),
    ]);
    const learningSpaceLink = must(link);
    const participantRows = must(participants) ?? [];
    const eventRows = must(events) ?? [];
    const profileIds = Array.from(
      new Set([
        session.started_by_profile_id,
        ...participantRows.map((row) => row.profile_id),
        ...eventRows
          .map((row) => row.profile_id)
          .filter((profileId): profileId is string => Boolean(profileId)),
      ]),
    );
    const [learningSpace, profiles] = await Promise.all([
      learningSpaceLink
        ? db
            .from('learning_spaces')
            .select('*')
            .eq('org_id', orgId)
            .eq('id', learningSpaceLink.learning_space_id)
            .is('deleted_at', null)
            .maybeSingle<LearningSpaceRow>()
        : Promise.resolve({ data: null, error: null }),
      db
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('org_id', orgId)
        .in('id', profileIds)
        .is('deleted_at', null)
        .returns<ProfileRow[]>(),
    ]);
    const profileRows = must(profiles) ?? [];
    return buildLiveSessionAttendanceDetailVM({
      session,
      channel: must(channel),
      learningSpaceLink,
      learningSpace: must(learningSpace),
      participants: participantRows,
      events: eventRows,
      profiles: profileRows,
      starterProfile:
        profileRows.find((profile) => profile.id === session.started_by_profile_id) ??
        null,
    });
  }
}
