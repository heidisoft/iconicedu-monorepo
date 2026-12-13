import type { BookingLessonVM } from '@iconicedu/shared-types';
import { localDateOf } from './lesson-change-context';

const DAY_MS = 86_400_000;

export interface GuaranteeLesson {
  occurrenceKey: Date;
  startAt: Date;
  endAt: Date;
}

/** Lessons the introductory offer made free, by the key they keep when moved. */
export function introductoryLessonKeys(lessons: readonly BookingLessonVM[]) {
  return lessons
    .filter((lesson) => lesson.introductoryDiscountMinor !== undefined)
    .map((lesson) => Date.parse(lesson.startAt));
}

/**
 * The "not a fit" guarantee (ADR-017): open from the end of the first lesson
 * taught until the first paid lesson starts. Returns the billing date the class
 * ends from, or null when the guarantee does not apply.
 *
 * A lesson taught today must stay on the calendar, or its tutor would not be
 * paid, so the class then ends tomorrow. An upcoming lesson that date would
 * leave behind (one moved later, or a second lesson today) needs staff instead.
 */
export function introductoryGuarantee(input: {
  freeKeys: readonly number[];
  lessons: readonly GuaranteeLesson[];
  now: Date;
  timezone: string;
}): { effectiveFrom: string; paidFrom: Date | null } | null {
  if (!input.freeKeys.length) return null;
  const now = input.now.getTime();
  const free = new Set(input.freeKeys);
  const started = input.lessons.filter((lesson) => lesson.startAt.getTime() <= now);
  if (!started.some((lesson) => lesson.endAt.getTime() <= now)) return null;
  if (started.some((lesson) => lesson.endAt.getTime() > now)) return null;
  if (started.some((lesson) => !free.has(lesson.occurrenceKey.getTime()))) return null;

  const today = localDateOf(input.now, input.timezone);
  const keyDate = (lesson: GuaranteeLesson) =>
    localDateOf(lesson.occurrenceKey, input.timezone);
  const effectiveFrom = started.some((lesson) => keyDate(lesson) >= today)
    ? nextDate(today)
    : today;
  const upcoming = input.lessons.filter((lesson) => lesson.startAt.getTime() > now);
  if (started.some((lesson) => keyDate(lesson) >= effectiveFrom)) return null;
  if (upcoming.some((lesson) => keyDate(lesson) < effectiveFrom)) return null;
  const paid = upcoming
    .filter((lesson) => !free.has(lesson.occurrenceKey.getTime()))
    .sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
  return { effectiveFrom, paidFrom: paid[0]?.startAt ?? null };
}

function nextDate(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}
