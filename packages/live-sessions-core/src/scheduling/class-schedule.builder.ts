import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ClassScheduleParticipantRow,
  ClassScheduleRecurrenceExceptionRow,
  ClassScheduleRecurrenceOverrideRow,
  ClassScheduleRecurrenceRow,
  ClassScheduleRow,
  ClassScheduleVM,
  RecurrenceVM,
} from '@iconicedu/shared-types';

import {
  mapClassScheduleParticipantRow,
  mapClassScheduleRecurrenceRow,
  mapClassScheduleRow,
} from './class-schedule.mapper';
import {
  getClassScheduleParticipantsByScheduleIds,
  getClassScheduleRecurrenceExceptionsByRecurrenceIds,
  getClassScheduleRecurrenceOverridesByRecurrenceIds,
  getClassScheduleRecurrencesByScheduleIds,
  getClassSchedulesByIds,
  getClassSchedulesByOrg,
} from './class-schedule.query';

export interface BuildClassSchedulesOptions {
  /**
   * Throw when any read fails instead of treating it as empty. Callers that use
   * the result to decide a time is free (booking, conflict checks) must set this:
   * a failed read is not the same as no schedules.
   */
  strict?: boolean;
}

type ReadResponse<T> = { data: T[] | null; error?: { message: string } | null };

function rowsOf<T>(
  response: ReadResponse<T>,
  label: string,
  options: BuildClassSchedulesOptions,
): T[] {
  if (options.strict && response.error) {
    throw new Error(`${label} could not be read: ${response.error.message}`);
  }
  return response.data ?? [];
}

export async function buildClassSchedulesByOrg(
  supabase: SupabaseClient,
  orgId: string,
  options: BuildClassSchedulesOptions = {},
): Promise<ClassScheduleVM[]> {
  const schedulesResponse = await getClassSchedulesByOrg(supabase, orgId);
  const scheduleRows = rowsOf(schedulesResponse, 'Class schedules', options);

  return buildClassSchedulesFromRows(supabase, orgId, scheduleRows, options);
}

export async function buildClassSchedulesByIds(
  supabase: SupabaseClient,
  orgId: string,
  scheduleIds: string[],
  options: BuildClassSchedulesOptions = {},
): Promise<ClassScheduleVM[]> {
  const schedulesResponse = await getClassSchedulesByIds(supabase, orgId, scheduleIds);
  const scheduleRows = rowsOf(schedulesResponse, 'Class schedules', options);

  return buildClassSchedulesFromRows(supabase, orgId, scheduleRows, options);
}

async function buildClassSchedulesFromRows(
  supabase: SupabaseClient,
  orgId: string,
  scheduleRows: ClassScheduleRow[],
  options: BuildClassSchedulesOptions,
): Promise<ClassScheduleVM[]> {
  if (!scheduleRows.length) {
    return [];
  }

  const scheduleIds = scheduleRows.map((row) => row.id);
  const [participantsResponse, recurrencesResponse, archiveMetadataBySpaceId] =
    await Promise.all([
      getClassScheduleParticipantsByScheduleIds(supabase, orgId, scheduleIds),
      getClassScheduleRecurrencesByScheduleIds(supabase, orgId, scheduleIds),
      loadLearningSpaceArchiveMetadata(supabase, orgId, scheduleRows, options),
    ]);

  const participantsBySchedule = groupParticipantsBySchedule(
    rowsOf(participantsResponse, 'Class schedule participants', options),
  );
  const recurrencesBySchedule = await loadRecurrencesBySchedule(
    supabase,
    orgId,
    rowsOf(recurrencesResponse, 'Class schedule recurrences', options),
    options,
  );

  return scheduleRows.map((row) => {
    const sourceLearningSpace = row.source_learning_space_id
      ? archiveMetadataBySpaceId.get(row.source_learning_space_id)
      : null;
    return mapClassScheduleRow(
      {
        ...row,
        source_learning_space: sourceLearningSpace ?? null,
      },
      {
        participants: participantsBySchedule.get(row.id) ?? [],
        recurrence: recurrencesBySchedule.get(row.id) ?? null,
      },
    );
  });
}

async function loadLearningSpaceArchiveMetadata(
  supabase: SupabaseClient,
  orgId: string,
  scheduleRows: ClassScheduleRow[],
  options: BuildClassSchedulesOptions,
) {
  const learningSpaceIds = Array.from(
    new Set(
      scheduleRows
        .map((row) => row.source_learning_space_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  if (!learningSpaceIds.length) {
    return new Map<string, { status?: string | null; archived_at?: string | null }>();
  }

  const response = await supabase
    .from('learning_spaces')
    .select('id,status,archived_at')
    .eq('org_id', orgId)
    .in('id', learningSpaceIds)
    .returns<
      Array<{ id: string; status?: string | null; archived_at?: string | null }>
    >();

  return new Map(
    rowsOf(response, 'Learning spaces', options).map((row) => [row.id, row]),
  );
}

function groupParticipantsBySchedule(
  rows: ClassScheduleParticipantRow[],
): Map<string, ReturnType<typeof mapClassScheduleParticipantRow>[]> {
  const participantsBySchedule = new Map<
    string,
    ReturnType<typeof mapClassScheduleParticipantRow>[]
  >();

  rows.forEach((row) => {
    const scheduleId = row.schedule_id;
    const list = participantsBySchedule.get(scheduleId) ?? [];
    list.push(mapClassScheduleParticipantRow(row));
    participantsBySchedule.set(scheduleId, list);
  });

  return participantsBySchedule;
}

async function loadRecurrencesBySchedule(
  supabase: SupabaseClient,
  orgId: string,
  recurrenceRows: ClassScheduleRecurrenceRow[],
  options: BuildClassSchedulesOptions,
): Promise<Map<string, RecurrenceVM>> {
  if (!recurrenceRows.length) {
    return new Map();
  }

  const recurrenceIds = recurrenceRows.map((row) => row.id);
  const [exceptionsResponse, overridesResponse] = await Promise.all([
    getClassScheduleRecurrenceExceptionsByRecurrenceIds(supabase, orgId, recurrenceIds),
    getClassScheduleRecurrenceOverridesByRecurrenceIds(supabase, orgId, recurrenceIds),
  ]);

  const exceptionsByRecurrence = groupRecurrenceExceptions(
    rowsOf(exceptionsResponse, 'Recurrence exceptions', options),
  );
  const overridesByRecurrence = groupRecurrenceOverrides(
    rowsOf(overridesResponse, 'Recurrence overrides', options),
  );

  const recurrencesBySchedule = new Map<string, RecurrenceVM>();
  recurrenceRows.forEach((row) => {
    const recurrence = mapClassScheduleRecurrenceRow(row, {
      exceptions: exceptionsByRecurrence.get(row.id),
      overrides: overridesByRecurrence.get(row.id),
    });
    if (!recurrencesBySchedule.has(row.schedule_id)) {
      recurrencesBySchedule.set(row.schedule_id, recurrence);
    }
  });

  return recurrencesBySchedule;
}

function groupRecurrenceExceptions(
  rows: ClassScheduleRecurrenceExceptionRow[],
): Map<string, ClassScheduleRecurrenceExceptionRow[]> {
  const grouped = new Map<string, ClassScheduleRecurrenceExceptionRow[]>();
  rows.forEach((row) => {
    const list = grouped.get(row.recurrence_id) ?? [];
    list.push(row);
    grouped.set(row.recurrence_id, list);
  });
  return grouped;
}

function groupRecurrenceOverrides(
  rows: ClassScheduleRecurrenceOverrideRow[],
): Map<string, ClassScheduleRecurrenceOverrideRow[]> {
  const grouped = new Map<string, ClassScheduleRecurrenceOverrideRow[]>();
  rows.forEach((row) => {
    const list = grouped.get(row.recurrence_id) ?? [];
    list.push(row);
    grouped.set(row.recurrence_id, list);
  });
  return grouped;
}
