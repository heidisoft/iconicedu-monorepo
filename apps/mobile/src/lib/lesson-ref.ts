import type { ArchiveAwareClassScheduleVM, MyLessonVM } from '@iconicedu/shared-types';

type Occurrence = Pick<ArchiveAwareClassScheduleVM, 'ids' | 'startAt' | 'uiState'>;

/**
 * `${baseScheduleId}|${epoch ms of the original start}` for one occurrence: a Postgres
 * `timestamptz` and a JS `.toISOString()` of the same moment give the same key.
 */
export function lessonRefOfSchedule(schedule: Occurrence): string | null {
  const [baseId, expandedKey] = schedule.ids.id.split('__');
  const epochMs = new Date(
    schedule.uiState?.originalStartAt ?? expandedKey ?? schedule.startAt,
  ).getTime();
  return Number.isFinite(epochMs) ? `${baseId}|${epochMs}` : null;
}

/** The same key for a booked lesson. */
export const lessonRefOf = (lesson: Pick<MyLessonVM, 'scheduleId' | 'occurrenceKey'>) =>
  `${lesson.scheduleId}|${Date.parse(lesson.occurrenceKey)}`;

/**
 * Around a clock change, a repeating session worked out on the device can be an hour or
 * so from the lesson's own start. Two lessons of one schedule are never this close.
 */
const CLOCK_CHANGE_MS = 2 * 60 * 60_000;

/** The booked lesson a session tile shows, if the viewer has it. */
export function findLesson(
  lessons: readonly MyLessonVM[],
  lessonRef: string | null | undefined,
): MyLessonVM | undefined {
  if (!lessonRef) return undefined;
  const exact = lessons.find((lesson) => lessonRefOf(lesson) === lessonRef);
  if (exact) return exact;
  const split = lessonRef.lastIndexOf('|');
  const scheduleId = lessonRef.slice(0, split);
  const at = Number(lessonRef.slice(split + 1));
  const gap = (lesson: MyLessonVM) => Math.abs(Date.parse(lesson.occurrenceKey) - at);
  return lessons
    .filter((lesson) => lesson.scheduleId === scheduleId && gap(lesson) < CLOCK_CHANGE_MS)
    .sort((left, right) => gap(left) - gap(right))[0];
}
