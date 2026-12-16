/**
 * Names one lesson of a weekly schedule as `${scheduleId}|${epochMs}` of its
 * original start, so a moved lesson keeps its name. The calendar, the classroom
 * Sessions tab and the app's lesson list (by schedule id and occurrence key)
 * all produce the same ref for the same lesson.
 */
/** The lesson ref of a displayed schedule occurrence, as the lesson-actions slot reads it. */
export function lessonRefOf(schedule: {
  ids: { id: string };
  startAt: string;
  uiState?: { originalStartAt?: string | null } | null;
}): string | null {
  // Expanded occurrences are `${scheduleId}__${occurrenceKey}` (skips add `__exception`).
  const [scheduleId = schedule.ids.id, suffixKey] = schedule.ids.id.split('__');
  const instant = schedule.uiState?.originalStartAt ?? suffixKey ?? schedule.startAt;
  const epochMs = new Date(instant).getTime();
  return Number.isFinite(epochMs) ? `${scheduleId}|${epochMs}` : null;
}

/** The same ref for a lesson the API names by schedule and occurrence key. */
export function lessonRefFor(scheduleId: string, occurrenceKey: string): string | null {
  const epochMs = new Date(occurrenceKey).getTime();
  return Number.isFinite(epochMs) ? `${scheduleId}|${epochMs}` : null;
}
