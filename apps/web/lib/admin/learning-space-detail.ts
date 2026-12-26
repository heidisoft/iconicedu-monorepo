import type {
  AdminClassroomDetailVM,
  ChannelLiveSessionConfigVM,
  ChannelUiDefaultsVM,
  ClassScheduleRecurrenceRow,
  LearningSpaceEditContextVM,
  ThemeKey,
  UserProfileVM,
} from '@iconicedu/shared-types';
import type {
  RecurrenceFormData,
  WeekdayVM,
} from '@iconicedu/ui-web/lib/recurrence-types';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { getAccountByAuthUserId } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import {
  buildCanonicalLearningSpaceScheduleFromExisting,
  createFormDateFromIsoInTimezone,
  getDateFromISOInTimezone,
  getTimeFromISOInTimezone,
  normalizeScheduleFormDate,
} from '@iconicedu/web/lib/admin/learning-space-schedule-hash';
import { buildUserProfileById } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import { getAdminLiveSessionConfig } from '@iconicedu/web/lib/admin/live-session-config';
import {
  AdminOrgContextError,
  requireAdminOrgContext,
  throwAdminOrgContextError,
} from '@iconicedu/web/lib/admin/require-admin-org-context';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';

export type LearningSpaceDetail = {
  ids: { id: string; orgId: string };
  basics: {
    kind: string;
    title: string;
    iconKey: string | null;
    subject: string | null;
    description: string | null;
  };
  settings: {
    themeKey: ThemeKey | null;
    uiDefaults?: ChannelUiDefaultsVM | null;
  };
  liveSession: ChannelLiveSessionConfigVM;
  participants: UserProfileVM[];
  schedules: RecurrenceFormData[];
};

export {
  createFormDateFromIsoInTimezone,
  getDateFromISOInTimezone,
  getTimeFromISOInTimezone,
} from '@iconicedu/web/lib/admin/learning-space-schedule-hash';

function getUtcDateFromISO(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

function getUtcTimeFromISO(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const hours = date.getUTCHours().toString().padStart(2, '0');
  const minutes = date.getUTCMinutes().toString().padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function isUtcNaiveStoredTimestamp(
  value: string,
  timezone: string,
  expectedLocalTime: string,
) {
  const localTime = getTimeFromISOInTimezone(value, timezone);
  const utcTime = getUtcTimeFromISO(value);
  return localTime !== expectedLocalTime && utcTime === expectedLocalTime;
}

export function resolveStoredOccurrenceDateForForm(
  value: string,
  timezone: string,
  expectedLocalTime: string,
) {
  const localDate = getDateFromISOInTimezone(value, timezone);
  const utcDate = getUtcDateFromISO(value);
  return isUtcNaiveStoredTimestamp(value, timezone, expectedLocalTime)
    ? (utcDate ?? localDate)
    : (localDate ?? utcDate);
}

export function resolveStoredScheduleDateTimeForForm(
  value: string,
  timezone: string,
  expectedLocalTime?: string | null,
) {
  const normalizedExpectedLocalTime =
    typeof expectedLocalTime === 'string' && expectedLocalTime.trim().length > 0
      ? expectedLocalTime
      : null;
  const useUtcNaiveInterpretation = normalizedExpectedLocalTime
    ? isUtcNaiveStoredTimestamp(value, timezone, normalizedExpectedLocalTime)
    : false;

  return {
    date: useUtcNaiveInterpretation
      ? (getUtcDateFromISO(value) ?? getDateFromISOInTimezone(value, timezone))
      : (getDateFromISOInTimezone(value, timezone) ?? getUtcDateFromISO(value)),
    time: useUtcNaiveInterpretation
      ? (getUtcTimeFromISO(value) ?? getTimeFromISOInTimezone(value, timezone))
      : (getTimeFromISOInTimezone(value, timezone) ?? getUtcTimeFromISO(value)),
    useUtcNaiveInterpretation,
  };
}

function parseOverridePatchForDetail(patch: Record<string, unknown> | null | undefined) {
  const parseString = (value: unknown) => (typeof value === 'string' ? value : null);
  const normalizeReason = (value: unknown) => {
    const text = parseString(value);
    if (!text) return null;
    const trimmed = text.trim();
    return trimmed.length ? trimmed : null;
  };

  if (!patch) {
    return { startAt: null, endAt: null, reason: null };
  }

  return {
    startAt: parseString(patch.startAt) ?? parseString(patch.start_at),
    endAt: parseString(patch.endAt) ?? parseString(patch.end_at),
    reason: normalizeReason(patch.reason) ?? normalizeReason(patch.description),
  };
}

/**
 * The admin classroom page. apps/api decides whether the person may see this classroom,
 * through their role or one of its teams (ADR-037), and returns what it holds; this
 * turns it into the form's shape.
 */
export async function getLearningSpaceDetail(learningSpaceId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Unauthorized');
  }

  const accountResponse = await getAccountByAuthUserId(supabase, user.id);
  if (!accountResponse.data) {
    throw new Error('Account not found');
  }

  const orgId = accountResponse.data.org_id;
  // Staff only; which classrooms is the API's call.
  const authContext = await requireAdminOrgContext(orgId);
  throwAdminOrgContextError(authContext);

  let detail: AdminClassroomDetailVM;
  try {
    detail = await createApiClient(supabase).get<AdminClassroomDetailVM>(
      `/admin/learning-spaces/${encodeURIComponent(learningSpaceId)}`,
      { orgId },
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 404) {
      throw new Error('Class not found');
    }
    if (error instanceof ApiHttpError && error.status === 403) {
      throw new AdminOrgContextError({ ok: false, status: 403, message: error.message });
    }
    throw error;
  }
  const { classroom: learningSpace, context } = detail;
  const channel = context.channel;

  const participantProfiles = await Promise.all(
    context.participantProfileIds.map((profileId) =>
      buildUserProfileById(supabase, profileId),
    ),
  );
  const participants = participantProfiles.filter((profile): profile is UserProfileVM =>
    Boolean(profile),
  );

  const schedules = buildSchedulesForForm(context);

  return {
    ids: { id: learningSpace.id, orgId },
    basics: {
      kind: learningSpace.kind,
      title: learningSpace.title,
      iconKey: learningSpace.icon_key ?? null,
      subject: learningSpace.subject ?? null,
      description: learningSpace.description ?? null,
    },
    settings: {
      themeKey: (channel?.themeKey ?? null) as ThemeKey | null,
      uiDefaults:
        channel?.uiDefaults && typeof channel.uiDefaults === 'object'
          ? (channel.uiDefaults as ChannelUiDefaultsVM)
          : null,
    },
    liveSession: getAdminLiveSessionConfig(channel?.liveSessionConfig ?? null),
    participants,
    schedules,
  } satisfies LearningSpaceDetail;
}

const VALID_WEEKDAYS: Set<WeekdayVM> = new Set([
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
]);

function isWeekday(value: string): value is WeekdayVM {
  return VALID_WEEKDAYS.has(value as WeekdayVM);
}

function buildSchedulesForForm(
  context: LearningSpaceEditContextVM,
): RecurrenceFormData[] {
  // In the row shapes the schedule helpers take.
  const schedules = context.schedules.map((schedule) => ({
    id: schedule.id,
    title: schedule.title,
    start_at: schedule.startAt,
    end_at: schedule.endAt,
    timezone: schedule.timezone,
  }));
  if (!schedules.length) {
    return [];
  }
  const recurrences = context.recurrences.map(
    (row): ClassScheduleRecurrenceRow =>
      ({
        id: row.id,
        schedule_id: row.scheduleId,
        frequency: row.frequency,
        interval: row.interval ?? null,
        count: row.count ?? null,
        until: row.until ?? null,
        timezone: row.timezone,
        bysecond: row.bySecond ?? null,
        byminute: row.byMinute ?? null,
        byhour: row.byHour ?? null,
        byday: row.byDay ?? null,
        bymonthday: row.byMonthDay ?? null,
        byyearday: row.byYearDay ?? null,
        byweekno: row.byWeekNo ?? null,
        bymonth: row.byMonth ?? null,
        bysetpos: row.bySetPos ?? null,
        wkst: row.wkst ?? null,
      }) as ClassScheduleRecurrenceRow,
  );
  const exceptionsResponse = {
    data: context.exceptions.map((row) => ({
      recurrence_id: row.recurrenceId,
      occurrence_key: row.occurrenceKey,
      reason: row.reason,
    })),
  };
  const overridesResponse = {
    data: context.overrides.map((row) => ({
      recurrence_id: row.recurrenceId,
      occurrence_key: row.occurrenceKey,
      patch: row.patch,
    })),
  };

  const exceptionsByRecurrence = groupBy(
    exceptionsResponse.data ?? [],
    (row) => row.recurrence_id,
  );
  const overridesByRecurrence = groupBy(
    overridesResponse.data ?? [],
    (row) => row.recurrence_id,
  );
  const recurrenceBySchedule = new Map(
    (recurrences ?? []).map((row) => [row.schedule_id, row]),
  );

  return schedules.map((schedule) => {
    const recurrence = recurrenceBySchedule.get(schedule.id);
    if (!recurrence) {
      const timezone = schedule.timezone ?? 'UTC';
      const startTime = getTimeFromISOInTimezone(schedule.start_at, timezone) ?? '09:00';
      const endTime = getTimeFromISOInTimezone(schedule.end_at, timezone) ?? '10:00';
      return {
        id: schedule.id,
        startDate: createFormDateFromIsoInTimezone(schedule.start_at, timezone),
        startTime,
        endTime,
        timezone,
        rule: undefined,
        exceptions: [],
        overrides: [],
      } satisfies RecurrenceFormData;
    }

    const canonical = buildCanonicalLearningSpaceScheduleFromExisting({
      id: schedule.id,
      title: schedule.title,
      startAt: schedule.start_at,
      endAt: schedule.end_at,
      timezone: schedule.timezone ?? null,
      recurrence,
      exceptions: (exceptionsByRecurrence.get(recurrence.id) ?? []).map((exception) => ({
        occurrenceKey: exception.occurrence_key,
        reason: exception.reason ?? null,
      })),
      overrides: (overridesByRecurrence.get(recurrence.id) ?? []).map((override) => ({
        occurrenceKey: override.occurrence_key,
        ...parseOverridePatchForDetail((override.patch ?? {}) as Record<string, unknown>),
      })),
    });
    const timezone = canonical.timezone;
    const expectedLocalStartTime =
      canonical.recurrence.weekdayTimes[0]?.time ?? canonical.displayTime;
    const resolvedCanonicalStart = resolveStoredScheduleDateTimeForForm(
      canonical.startAt,
      timezone,
      expectedLocalStartTime,
    );
    const resolvedCanonicalEnd = resolveStoredScheduleDateTimeForForm(
      canonical.endAt,
      timezone,
    );
    const byWeekday = canonical.recurrence.byday.filter(isWeekday) as WeekdayVM[];
    const rawExceptions = (exceptionsByRecurrence.get(recurrence.id) ?? []).map(
      (exception) => ({
        occurrenceKey: exception.occurrence_key,
        reason: exception.reason ?? null,
      }),
    );
    const rawOverrides = (overridesByRecurrence.get(recurrence.id) ?? []).map(
      (override) => ({
        occurrenceKey: override.occurrence_key,
        ...parseOverridePatchForDetail((override.patch ?? {}) as Record<string, unknown>),
      }),
    );

    return {
      id: schedule.id,
      startDate:
        normalizeScheduleFormDate(resolvedCanonicalStart.date, timezone) ??
        createFormDateFromIsoInTimezone(canonical.startAt, timezone),
      startTime: resolvedCanonicalStart.time ?? canonical.displayTime,
      endTime: resolvedCanonicalEnd.time ?? canonical.displayTime,
      timezone,
      rule: {
        frequency: canonical.recurrence.frequency as NonNullable<
          RecurrenceFormData['rule']
        >['frequency'],
        interval: canonical.recurrence.interval ?? undefined,
        byWeekday: byWeekday ?? undefined,
        weekdayTimes: canonical.recurrence.weekdayTimes.length
          ? canonical.recurrence.weekdayTimes.map((entry) => ({
              day: entry.day as WeekdayVM,
              time: entry.time,
            }))
          : undefined,
        count: canonical.recurrence.count ?? undefined,
        until: canonical.recurrence.until ?? undefined,
        timezone: canonical.recurrence.timezone ?? undefined,
        byMonthDay: canonical.recurrence.bymonthday.length
          ? [...canonical.recurrence.bymonthday]
          : undefined,
        bySetPos: canonical.recurrence.bysetpos.length
          ? [...canonical.recurrence.bysetpos]
          : undefined,
        byMonth: canonical.recurrence.bymonth.length
          ? [...canonical.recurrence.bymonth]
          : undefined,
        monthlyMode:
          canonical.recurrence.frequency === 'monthly'
            ? canonical.recurrence.bysetpos.length
              ? 'weekday_of_month'
              : 'day_of_month'
            : undefined,
        yearlyMode:
          canonical.recurrence.frequency === 'yearly'
            ? canonical.recurrence.bysetpos.length
              ? 'weekday_of_month'
              : 'date_of_month'
            : undefined,
      },
      exceptions: rawExceptions.map((exception, index) => ({
        id: `${schedule.id}:exception:${index}`,
        date:
          resolveStoredOccurrenceDateForForm(
            exception.occurrenceKey,
            timezone,
            canonical.displayTime,
          ) ?? exception.occurrenceKey.slice(0, 10),
        reason: exception.reason ?? undefined,
      })),
      overrides: rawOverrides.map((override, index) => {
        const resolvedOccurrence = resolveStoredScheduleDateTimeForForm(
          override.occurrenceKey,
          timezone,
          canonical.displayTime,
        );
        const originalDate =
          resolvedOccurrence.date ?? override.occurrenceKey.slice(0, 10);
        const newDate = (() => {
          if (!override.startAt) {
            return originalDate;
          }
          const resolvedStart = resolveStoredScheduleDateTimeForForm(
            override.startAt,
            timezone,
            canonical.displayTime,
          );
          return resolvedStart.date ?? override.occurrenceKey.slice(0, 10);
        })();
        const newTime = (() => {
          if (!override.startAt) {
            return canonical.displayTime;
          }
          const resolvedStart = resolveStoredScheduleDateTimeForForm(
            override.startAt,
            timezone,
            canonical.displayTime,
          );
          return resolvedStart.time ?? canonical.displayTime;
        })();
        const newEndTime = (() => {
          if (!override.endAt) {
            return (
              getTimeFromISOInTimezone(canonical.endAt, timezone) ?? canonical.displayTime
            );
          }
          const resolvedEnd = resolveStoredScheduleDateTimeForForm(
            override.endAt,
            timezone,
            canonical.displayTime,
          );
          return resolvedEnd.time ?? canonical.displayTime;
        })();

        return {
          id: `${schedule.id}:override:${index}`,
          originalDate,
          newDate,
          newTime,
          newEndTime,
          reason: override.reason ?? undefined,
        };
      }),
    } satisfies RecurrenceFormData;
  });
}

function groupBy<T, K extends string>(rows: T[], getKey: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  rows.forEach((row) => {
    const key = getKey(row);
    const bucket = map.get(key) ?? [];
    bucket.push(row);
    map.set(key, bucket);
  });
  return map;
}
