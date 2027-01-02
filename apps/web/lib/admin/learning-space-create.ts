import { requireAdminAuthContext } from '@iconicedu/web/lib/admin/_auth-context';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { toStoredLiveSessionConfig } from '@iconicedu/web/lib/admin/live-session-config';
import {
  FEED_MESSAGE_UI_THEME_KEY,
  withInfoPanelDisabled,
} from '@iconicedu/web/lib/channels/ui-defaults';
import {
  addMinutesToIso,
  buildRRuleFields,
  buildScheduleStart as sharedBuildScheduleStart,
  type RRuleFields,
  toOccurrenceKeyInTimezone,
} from '@iconicedu/web/lib/admin/learning-space-schedule-hash';
import type {
  ChannelUiDefaultsVM,
  LearningSpaceCreatePayload,
  LearningSpaceScheduleRowPayload,
  LearningSpaceScheduleRulePayload,
  LearningSpaceSchedulePayload,
  LearningSpaceWriteRequest,
  LearningSpaceWriteResult,
} from '@iconicedu/shared-types';

/**
 * The classroom write apps/api takes (`POST`/`PUT /admin/learning-spaces`), from
 * the admin form's payload. `schedules` null leaves an existing classroom's
 * schedules alone.
 */
export function buildLearningSpaceWriteRequest(
  payload: LearningSpaceCreatePayload,
  input: {
    orgId: string;
    uiDefaults: ChannelUiDefaultsVM;
    schedules: LearningSpaceWriteRequest['schedules'];
  },
): LearningSpaceWriteRequest {
  return {
    orgId: input.orgId,
    basics: {
      title: payload.basics.title,
      kind: payload.basics.kind,
      iconKey: payload.basics.iconKey ?? null,
      subject: payload.basics.subject ?? null,
      description: payload.basics.description ?? null,
    },
    channel: {
      themeKey: payload.settings?.themeKey ?? null,
      uiDefaults: input.uiDefaults,
      liveSessionConfig: toStoredLiveSessionConfig(payload.liveSession),
    },
    participants: payload.participants,
    schedules: input.schedules,
  };
}

/**
 * Creates a classroom through apps/api, which checks `classrooms.create` and that
 * every participant belongs to the organization (ADR-012).
 */
export async function createLearningSpaceFromPayload(
  payload: LearningSpaceCreatePayload,
  actorContext?: {
    orgId: string;
    actorProfileId: string;
  },
): Promise<LearningSpaceWriteResult> {
  const { supabase, orgId } = actorContext
    ? { supabase: await createSupabaseServerClient(), orgId: actorContext.orgId }
    : await requireAdminAuthContext();

  return createApiClient(supabase).post<LearningSpaceWriteResult>(
    '/admin/learning-spaces',
    buildLearningSpaceWriteRequest(payload, {
      orgId,
      uiDefaults: withInfoPanelDisabled({
        ...(payload.settings?.uiDefaults ?? {}),
        messageUiThemeKey:
          payload.settings?.uiDefaults?.messageUiThemeKey ?? FEED_MESSAGE_UI_THEME_KEY,
      }),
      schedules: {
        rows: buildScheduleRowsForApi(payload.schedules ?? []),
        removedScheduleIds: [],
      },
    }),
  );
}

export const buildScheduleStart = sharedBuildScheduleStart;

function buildRawRRule(rule: LearningSpaceScheduleRulePayload, fields: RRuleFields) {
  const parts: string[] = [`FREQ=${rule.frequency.toUpperCase()}`];

  if (rule.interval && rule.interval > 1) {
    parts.push(`INTERVAL=${rule.interval}`);
  }
  if (fields.bysecond?.length) {
    parts.push(`BYSECOND=${fields.bysecond.join(',')}`);
  }
  if (fields.byminute?.length) {
    parts.push(`BYMINUTE=${fields.byminute.join(',')}`);
  }
  if (fields.byhour?.length) {
    parts.push(`BYHOUR=${fields.byhour.join(',')}`);
  }
  if (fields.byday?.length) {
    parts.push(`BYDAY=${fields.byday.join(',')}`);
  }
  if (fields.bymonthday?.length) {
    parts.push(`BYMONTHDAY=${fields.bymonthday.join(',')}`);
  }
  if (fields.byyearday?.length) {
    parts.push(`BYYEARDAY=${fields.byyearday.join(',')}`);
  }
  if (fields.byweekno?.length) {
    parts.push(`BYWEEKNO=${fields.byweekno.join(',')}`);
  }
  if (fields.bymonth?.length) {
    parts.push(`BYMONTH=${fields.bymonth.join(',')}`);
  }
  if (fields.bysetpos?.length) {
    parts.push(`BYSETPOS=${fields.bysetpos.join(',')}`);
  }
  if (fields.wkst) {
    parts.push(`WKST=${fields.wkst}`);
  }
  if (rule.count) {
    parts.push(`COUNT=${rule.count}`);
  }
  if (rule.until) {
    parts.push(`UNTIL=${formatUtcDateTime(new Date(rule.until))}`);
  }

  return parts.join(';');
}

function formatUtcDateTime(date: Date) {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(
    date.getUTCDate(),
  )}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(
    date.getUTCSeconds(),
  )}Z`;
}

function pad2(value: number) {
  return value.toString().padStart(2, '0');
}

export function buildScheduleRowsForApi(
  schedules: LearningSpaceSchedulePayload[],
): LearningSpaceScheduleRowPayload[] {
  return schedules.map((schedule) => {
    const expanded = buildScheduleStart(schedule);
    const timezone = schedule.timezone ?? schedule.rule?.timezone ?? 'UTC';

    if (!schedule.rule) {
      return {
        startAt: expanded.startAt,
        endAt: expanded.endAt,
        timezone,
        recurrence: null,
      };
    }

    const rruleFields = buildRRuleFields(schedule.rule, schedule.startDate, timezone);
    const rawRrule = buildRawRRule(schedule.rule, rruleFields);

    const exceptions = (schedule.exceptions ?? []).map((exc) => ({
      occurrenceKey: toOccurrenceKeyInTimezone(exc.date, expanded.time, timezone),
      reason: exc.reason ?? null,
    }));

    // Compute base duration for overrides (same logic as insertClassScheduleRecurrenceOverrides)
    const [baseStartHour, baseStartMinute] = expanded.time
      .split(':')
      .map((v) => Number(v));
    const baseStartMinutes = (baseStartHour ?? 0) * 60 + (baseStartMinute ?? 0);
    const endTimeStr = schedule.endTime ?? expanded.time;
    const [baseEndHour, baseEndMinute] = endTimeStr.split(':').map((v) => Number(v));
    let baseEndMinutes = (baseEndHour ?? 0) * 60 + (baseEndMinute ?? 0);
    if (baseEndMinutes <= baseStartMinutes) baseEndMinutes += 24 * 60;
    const baseDurationMinutes = Math.max(1, baseEndMinutes - baseStartMinutes);

    const overrides = (schedule.overrides ?? []).map((ov) => {
      const time = ov.newTime ?? expanded.time;
      const startAt = toOccurrenceKeyInTimezone(ov.newDate, time, timezone);
      const endAt =
        ov.newEndTime != null
          ? toOccurrenceKeyInTimezone(ov.newDate, ov.newEndTime, timezone)
          : addMinutesToIso(startAt, baseDurationMinutes);
      const occurrenceKey = toOccurrenceKeyInTimezone(
        ov.originalDate,
        expanded.time,
        timezone,
      );
      return {
        occurrenceKey,
        patch: { startAt, endAt, reason: ov.reason ?? null },
      };
    });

    return {
      startAt: expanded.startAt,
      endAt: expanded.endAt,
      timezone,
      recurrence: {
        frequency: schedule.rule.frequency,
        interval: schedule.rule.interval ?? null,
        count: schedule.rule.count ?? null,
        until: schedule.rule.until ?? null,
        timezone: timezone ?? null,
        rawRrule,
        bysecond: rruleFields.bysecond,
        byminute: rruleFields.byminute,
        byhour: rruleFields.byhour,
        byday: rruleFields.byday,
        bymonthday: rruleFields.bymonthday,
        byyearday: rruleFields.byyearday,
        byweekno: rruleFields.byweekno,
        bymonth: rruleFields.bymonth,
        bysetpos: rruleFields.bysetpos,
        wkst: rruleFields.wkst,
        exceptions,
        overrides,
      },
    };
  });
}
