import type {
  AdminClassroomListItemVM,
  AdminClassroomScheduleVM,
  StaffAssignmentSummaryVM,
  LearningSpaceRow,
  ThemeKey,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { resolveThemeKey } from '@iconicedu/web/lib/profile/derive';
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

/**
 * The admin Classrooms list. apps/api returns only the classrooms the person may see,
 * through their role or their teams (ADR-037), with the participants' names (ADR-038
 * 4f); this adds the schedule summaries.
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

  return items.map(
    ({
      classroom,
      participants,
      updatedByName,
      primaryChannelId,
      channelThemeKey,
      schedules,
    }) => {
      const ordered = [...schedules].sort(
        (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
      );
      return {
        ...classroom,
        themeKey: channelThemeKey ? resolveThemeKey(channelThemeKey) : null,
        participantNames: participants.map((person) => person.displayName),
        participantDetails: participants.map((person) => ({
          id: person.id,
          displayName: person.displayName,
          kind: person.kind,
          avatarUrl: person.avatarUrl,
          themeKey: resolveThemeKey(person.uiThemeKey),
        })),
        primaryChannelId,
        scheduleSummary: ordered.length
          ? formatScheduleHeadline(ordered[0]!.recurrence)
          : null,
        scheduleItems: ordered.length ? ordered.map(formatScheduleItem) : null,
        updatedByDisplayName: updatedByName,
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
