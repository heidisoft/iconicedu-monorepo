import type {
  AdminClassroomListItemVM,
  AdminClassroomScheduleVM,
  StaffAssignmentSummaryVM,
  LearningSpaceRow,
  ProfileRow,
  ThemeKey,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { resolveThemeKey } from '@iconicedu/web/lib/profile/derive';
import { getProfilesByIds } from '@iconicedu/web/lib/profile/queries/profiles.query';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export type AdminLearningSpaceRow = LearningSpaceRow & {
  themeKey?: ThemeKey | null;
  participantNames: string[];
  participantDetails: {
    id: string;
    displayName: string;
    kind: string;
    avatarUrl?: string | null;
    themeKey?: ThemeKey | null;
  }[];
  primaryChannelId?: string | null;
  scheduleSummary?: string | null;
  scheduleItems?: AdminLearningSpaceScheduleItem[] | null;
  updatedByDisplayName?: string | null;
  /** Who leads it: null for nobody, undefined when not asked for or unknown. */
  staff?: StaffAssignmentSummaryVM | null;
};

export type AdminLearningSpaceScheduleItem = {
  kind: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  summary: string;
};

function getProfileDisplayName(profile: ProfileRow) {
  const display = profile.display_name?.trim() ?? '';
  if (display) return display;
  const first = profile.first_name?.trim() ?? '';
  const last = profile.last_name?.trim() ?? '';
  if (first && last) {
    return `${first} ${last.charAt(0).toUpperCase()}.`;
  }
  if (first) {
    return first;
  }
  return 'Unknown';
}

/**
 * The admin Classrooms list. apps/api returns only the classrooms the person may see,
 * through their role or their teams (ADR-037); this adds names and schedule summaries.
 */
export async function getAdminLearningSpaceRows(
  orgId: string,
): Promise<AdminLearningSpaceRow[]> {
  if (!orgId) {
    return [];
  }

  const supabase = await createSupabaseServerClient();
  const items = await createApiClient(supabase).get<AdminClassroomListItemVM[]>(
    '/admin/learning-spaces',
    { orgId },
    { cache: 'no-store' },
  );
  if (!items?.length) {
    return [];
  }

  const profileIds = Array.from(
    new Set([
      ...items.flatMap((item) => item.participantProfileIds),
      ...items
        .map((item) => item.classroom.updated_by)
        .filter(
          (value): value is string => typeof value === 'string' && value.length > 0,
        ),
    ]),
  );
  const { data: profiles } = await getProfilesByIds(supabase, orgId, profileIds);
  const profilesById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));

  return items.map(
    ({
      classroom,
      participantProfileIds,
      primaryChannelId,
      channelThemeKey,
      schedules,
    }) => {
      const people = participantProfileIds
        .map((id) => profilesById.get(id))
        .filter((profile): profile is ProfileRow => Boolean(profile));
      const updatedByProfile = classroom.updated_by
        ? profilesById.get(classroom.updated_by)
        : null;
      const ordered = [...schedules].sort(
        (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
      );
      return {
        ...classroom,
        themeKey: channelThemeKey ? resolveThemeKey(channelThemeKey) : null,
        participantNames: people.map(getProfileDisplayName),
        participantDetails: people.map((profile) => ({
          id: profile.id,
          displayName: getProfileDisplayName(profile),
          kind: profile.kind,
          avatarUrl: profile.avatar_url ?? null,
          themeKey: resolveThemeKey(profile.ui_theme_key ?? null),
        })),
        primaryChannelId,
        scheduleSummary: ordered.length
          ? formatScheduleHeadline(ordered[0]!.recurrence)
          : null,
        scheduleItems: ordered.length ? ordered.map(formatScheduleItem) : null,
        updatedByDisplayName: updatedByProfile
          ? getProfileDisplayName(updatedByProfile)
          : null,
      };
    },
  );
}

function formatScheduleHeadline(recurrence: AdminClassroomScheduleVM['recurrence']) {
  if (!recurrence?.frequency) return 'One-time';
  return `${recurrence.frequency.charAt(0).toUpperCase()}${recurrence.frequency.slice(1)}`;
}

function formatScheduleItem(
  schedule: AdminClassroomScheduleVM,
): AdminLearningSpaceScheduleItem {
  return buildAdminScheduleSummary(
    { startAt: new Date(schedule.startAt), endAt: new Date(schedule.endAt) },
    {
      frequency: schedule.recurrence?.frequency,
      byday: schedule.recurrence?.byDay ?? null,
      timezone: schedule.recurrence?.timezone ?? schedule.timezone ?? undefined,
    },
  );
}

function formatTimeShort(date: Date, timezone?: string) {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone ?? undefined,
  }).format(date);
}

const WEEKDAY_FULL_LABELS: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};

function formatWeeklySummary(byday?: string[] | null) {
  const labels = (byday ?? [])
    .map((day) => WEEKDAY_FULL_LABELS[day] ?? day)
    .filter(Boolean);
  if (!labels.length) return 'Weekly';
  return `Weekly · Every ${labels.join(', ')}`;
}

export function buildAdminScheduleSummary(
  schedule: {
    startAt: Date;
    endAt: Date;
  },
  recurrence?: {
    frequency?: string | null;
    byday?: string[] | null;
    timezone?: string | null;
  } | null,
): AdminLearningSpaceScheduleItem {
  const timezone = recurrence?.timezone ?? undefined;
  const timeRange = `${formatTimeShort(schedule.startAt, timezone)} - ${formatTimeShort(schedule.endAt, timezone)}`;
  const frequency = recurrence?.frequency?.toLowerCase();

  if (frequency === 'weekly') {
    return {
      kind: 'weekly',
      summary: `${formatWeeklySummary(recurrence?.byday)} · ${timeRange}`,
    };
  }

  if (frequency === 'daily') {
    return {
      kind: 'daily',
      summary: `Daily · Every day · ${timeRange}`,
    };
  }

  if (frequency === 'monthly') {
    return {
      kind: 'monthly',
      summary: `Monthly · Every month · ${timeRange}`,
    };
  }

  if (frequency === 'yearly') {
    return {
      kind: 'yearly',
      summary: `Yearly · Every year · ${timeRange}`,
    };
  }

  return {
    kind: 'none',
    summary: `No repeat · ${timeRange}`,
  };
}
