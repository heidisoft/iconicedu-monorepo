import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  AdminClassroomDetailVM,
  AdminClassroomListItemVM,
  AdminClassroomPersonVM,
  LearningSpaceRow,
} from '@iconicedu/shared-types';
import {
  requireOrgPermissionOn,
  requireOrgPermissionScope,
} from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';

const CLASSROOM_COLUMNS =
  'id, org_id, kind, status, title, icon_key, subject, description, created_at, created_by, updated_at, updated_by, archived_at, deleted_at, deleted_by';
const PAGE = 500;
// Keeps each `in` filter well inside a URL.
const CHUNK = 200;

type Page<T> = { data: T[] | null; error: { message: string } | null };

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < values.length; at += CHUNK)
    out.push(values.slice(at, at + CHUNK));
  return out;
}

/** Every row, a page at a time, so nothing is cut off at the Data API's row limit. */
async function allRows<T>(read: (from: number, to: number) => PromiseLike<Page<T>>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new InternalServerErrorException(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * The admin Classrooms list and page (ADR-037 step 2). Read here, not by the web app, so
 * each person sees the classrooms their role or their teams let them see.
 */
type PersonData = {
  id: string;
  kind: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  ui_theme_key: string | null;
};

/** The name the admin Classrooms list shows: display name, else first name and initial. */
function personName(row: PersonData): string {
  const display = row.display_name?.trim() ?? '';
  if (display) return display;
  const first = row.first_name?.trim() ?? '';
  const last = row.last_name?.trim() ?? '';
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first || 'Unknown';
}

function toPerson(row: PersonData): AdminClassroomPersonVM {
  return {
    id: row.id,
    displayName: personName(row),
    kind: row.kind,
    avatarUrl: row.avatar_url ?? null,
    uiThemeKey: row.ui_theme_key ?? null,
  };
}

@Injectable()
export class AdminClassroomsReadService {
  constructor(private readonly schedules: SchedulesService) {}

  /** Needs `classrooms.view`: every classroom from the role, or the teams' classrooms. */
  async list(authUserId: string, orgId: string): Promise<AdminClassroomListItemVM[]> {
    const { scope } = await requireOrgPermissionScope(
      authUserId,
      orgId,
      'classrooms.view',
      'classroom',
    );
    if (!scope.all && !scope.ids.length) return [];
    const db = createSupabaseServiceClient();

    const classrooms = scope.all
      ? await allRows<LearningSpaceRow>((from, to) =>
          db
            .from('learning_spaces')
            .select(CLASSROOM_COLUMNS)
            .eq('org_id', orgId)
            .is('deleted_at', null)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to)
            .returns<LearningSpaceRow[]>(),
        )
      : (
          await Promise.all(
            chunks(scope.ids).map((ids) =>
              allRows<LearningSpaceRow>((from, to) =>
                db
                  .from('learning_spaces')
                  .select(CLASSROOM_COLUMNS)
                  .eq('org_id', orgId)
                  .in('id', ids)
                  .is('deleted_at', null)
                  .order('id')
                  .range(from, to)
                  .returns<LearningSpaceRow[]>(),
              ),
            ),
          )
        )
          .flat()
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (!classrooms.length) return [];

    const spaceIds = classrooms.map((row) => row.id);
    const byChunk = async <T>(
      read: (ids: string[]) => (from: number, to: number) => PromiseLike<Page<T>>,
      ids: string[],
    ) => (await Promise.all(chunks(ids).map((part) => allRows<T>(read(part))))).flat();

    const [participants, links, schedules] = await Promise.all([
      byChunk<{ learning_space_id: string; profile_id: string }>(
        (ids) => (from, to) =>
          db
            .from('learning_space_participants')
            .select('learning_space_id, profile_id')
            .eq('org_id', orgId)
            .in('learning_space_id', ids)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        spaceIds,
      ),
      byChunk<{ learning_space_id: string; channel_id: string }>(
        (ids) => (from, to) =>
          db
            .from('learning_space_channels')
            .select('learning_space_id, channel_id')
            .eq('org_id', orgId)
            .in('learning_space_id', ids)
            .eq('is_primary', true)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        spaceIds,
      ),
      byChunk<{
        id: string;
        source_learning_space_id: string;
        start_at: string;
        end_at: string;
        timezone: string | null;
      }>(
        (ids) => (from, to) =>
          db
            .from('class_schedules')
            .select('id, source_learning_space_id, start_at, end_at, timezone')
            .eq('org_id', orgId)
            .in('source_learning_space_id', ids)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        spaceIds,
      ),
    ]);

    const channelIds = [...new Set(links.map((row) => row.channel_id))];
    const scheduleIds = schedules.map((row) => row.id);
    // Names for the participants and whoever last changed each classroom.
    const profileIds = [
      ...new Set([
        ...participants.map((row) => row.profile_id),
        ...classrooms
          .map((row) => row.updated_by)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ]),
    ];
    const [channels, recurrences, profiles] = await Promise.all([
      byChunk<{ id: string; ui_theme_key: string | null }>(
        (ids) => (from, to) =>
          db
            .from('channels')
            .select('id, ui_theme_key')
            .eq('org_id', orgId)
            .in('id', ids)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        channelIds,
      ),
      byChunk<{
        schedule_id: string;
        frequency: string;
        byday: string[] | null;
        timezone: string | null;
      }>(
        (ids) => (from, to) =>
          db
            .from('class_schedule_recurrence')
            .select('schedule_id, frequency, byday, timezone')
            .eq('org_id', orgId)
            .in('schedule_id', ids)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        scheduleIds,
      ),
      byChunk<PersonData>(
        (ids) => (from, to) =>
          db
            .from('profiles')
            .select(
              'id, kind, display_name, first_name, last_name, avatar_url, ui_theme_key',
            )
            .eq('org_id', orgId)
            .in('id', ids)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
        profileIds,
      ),
    ]);
    const profileById = new Map(profiles.map((row) => [row.id, row]));

    const group = <T, K>(rows: T[], key: (row: T) => K) => {
      const map = new Map<K, T[]>();
      rows.forEach((row) => map.set(key(row), [...(map.get(key(row)) ?? []), row]));
      return map;
    };
    const participantsBySpace = group(participants, (row) => row.learning_space_id);
    const schedulesBySpace = group(schedules, (row) => row.source_learning_space_id);
    const channelBySpace = new Map(
      links.map((row) => [row.learning_space_id, row.channel_id]),
    );
    const themeByChannel = new Map(channels.map((row) => [row.id, row.ui_theme_key]));
    const recurrenceBySchedule = new Map(
      recurrences.map((row) => [row.schedule_id, row]),
    );

    return classrooms.map((classroom) => {
      const primaryChannelId = channelBySpace.get(classroom.id) ?? null;
      const updatedBy = classroom.updated_by
        ? profileById.get(classroom.updated_by)
        : undefined;
      return {
        classroom,
        participantProfileIds: (participantsBySpace.get(classroom.id) ?? []).map(
          (row) => row.profile_id,
        ),
        participants: (participantsBySpace.get(classroom.id) ?? []).flatMap((row) => {
          const person = profileById.get(row.profile_id);
          return person ? [toPerson(person)] : [];
        }),
        updatedByName: updatedBy ? personName(updatedBy) : null,
        primaryChannelId,
        channelThemeKey: primaryChannelId
          ? (themeByChannel.get(primaryChannelId) ?? null)
          : null,
        schedules: (schedulesBySpace.get(classroom.id) ?? []).map((schedule) => {
          const recurrence = recurrenceBySchedule.get(schedule.id);
          return {
            id: schedule.id,
            startAt: schedule.start_at,
            endAt: schedule.end_at,
            timezone: schedule.timezone,
            recurrence: recurrence
              ? {
                  frequency: recurrence.frequency,
                  byDay: recurrence.byday,
                  timezone: recurrence.timezone,
                }
              : null,
          };
        }),
      };
    });
  }

  /** Needs `classrooms.view` on this classroom, from the role or one of its teams. */
  async detail(
    authUserId: string,
    accessToken: string,
    orgId: string,
    learningSpaceId: string,
  ): Promise<AdminClassroomDetailVM> {
    await requireOrgPermissionOn(authUserId, orgId, 'classrooms.view', {
      classroomId: learningSpaceId,
    });
    const db = createSupabaseServiceClient();
    const [classroom, link] = await Promise.all([
      db
        .from('learning_spaces')
        .select(CLASSROOM_COLUMNS)
        .eq('org_id', orgId)
        .eq('id', learningSpaceId)
        .is('deleted_at', null)
        .maybeSingle<LearningSpaceRow>(),
      db
        .from('learning_space_channels')
        .select('channel_id')
        .eq('org_id', orgId)
        .eq('learning_space_id', learningSpaceId)
        .eq('is_primary', true)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle<{ channel_id: string }>(),
    ]);
    if (classroom.error) throw new InternalServerErrorException(classroom.error.message);
    if (link.error) throw new InternalServerErrorException(link.error.message);
    if (!classroom.data) throw new NotFoundException('Classroom not found');
    const primaryChannelId = link.data?.channel_id ?? null;
    return {
      classroom: classroom.data,
      primaryChannelId,
      context: await this.schedules.getLearningSpaceEditContext(accessToken, {
        orgId,
        learningSpaceId,
        channelId: primaryChannelId,
      }),
    };
  }
}
