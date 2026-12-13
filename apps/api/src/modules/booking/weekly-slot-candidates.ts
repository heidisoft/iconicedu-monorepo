import {
  DAY_KEYS,
  type ClassScheduleVM,
  type DayAvailability,
  type WeekdayVM,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import { checkWeeklySlotCoverage } from './weekly-slot-coverage';

type CoverageInputs = Omit<Parameters<typeof checkWeeklySlotCoverage>[0], 'candidate'>;

interface CandidateInput extends CoverageInputs {
  orgId: string;
  tutorProfileId: string;
  tutorTimezone: string;
  recurrenceTimezone?: string;
  availability: DayAvailability;
  searchStart: Date;
  searchEnd: Date;
  durationMinutes: number;
}

export const WEEKDAYS: WeekdayVM[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** The weekly series a family would book, starting at one concrete first lesson. */
export function buildWeeklyCandidate(input: {
  orgId: string;
  tutorProfileId: string;
  tutorTimezone: string;
  recurrenceTimezone?: string;
  weekday: WeekdayVM;
  startAt: string;
  durationMinutes: number;
}): ClassScheduleVM {
  const { orgId, tutorProfileId, tutorTimezone, weekday, startAt } = input;
  const recurrenceTimezone = input.recurrenceTimezone ?? tutorTimezone;
  const ids = { id: `${tutorProfileId}:${startAt}`, orgId };
  return {
    ids,
    title: 'Proposed tutoring lesson',
    startAt,
    endAt: new Date(Date.parse(startAt) + input.durationMinutes * 60_000).toISOString(),
    timezone: recurrenceTimezone,
    status: 'scheduled',
    visibility: 'private',
    participants: [],
    source: { kind: 'availability_block', ownerUserId: tutorProfileId },
    recurrence: {
      ids,
      rule: {
        frequency: 'weekly',
        byWeekday: [weekday],
        timezone: recurrenceTimezone,
      },
    },
    audit: { createdAt: startAt, createdBy: tutorProfileId },
  };
}

/** Existing availability values identify whole tutor-local hours. */
export function findWeeklySlotCandidates(input: CandidateInput) {
  const { tutorTimezone, durationMinutes, searchStart, searchEnd } = input;
  const recurrenceTimezone = input.recurrenceTimezone ?? tutorTimezone;
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    !Number.isFinite(searchStart.getTime()) ||
    !Number.isFinite(searchEnd.getTime()) ||
    searchEnd <= searchStart
  )
    return [];
  const firstDay = getLocalDate(searchStart.toISOString(), tutorTimezone);
  const lastDay = getLocalDate(searchEnd.toISOString(), tutorTimezone);
  if (!firstDay || !lastDay) return [];

  const hours = DAY_KEYS.map(
    (day) =>
      new Set(
        (input.availability[day] ?? []).filter(
          (hour) => Number.isInteger(hour) && hour >= 0 && hour < 24,
        ),
      ),
  );
  const results: Array<{
    weekday: WeekdayVM;
    tutorLocalTime: string;
    tutorTimezone: string;
    recurrenceWeekday: WeekdayVM;
    recurrenceLocalTime: string;
    recurrenceTimezone: string;
    coverage: NonNullable<ReturnType<typeof checkWeeklySlotCoverage>>;
  }> = [];
  const cursor = new Date(`${firstDay}T00:00:00Z`);
  for (
    let day = firstDay;
    day <= lastDay;
    cursor.setUTCDate(cursor.getUTCDate() + 1), day = cursor.toISOString().slice(0, 10)
  ) {
    const weekdayIndex = (cursor.getUTCDay() + 6) % 7;
    const weekday = WEEKDAYS[weekdayIndex]!;
    const dayHours = hours[weekdayIndex]!;
    for (const hour of dayHours) {
      const endHour = hour + Math.ceil(durationMinutes / 60);
      if (
        endHour > 24 ||
        Array.from({ length: endHour - hour }, (_, index) => hour + index).some(
          (requiredHour) => !dayHours.has(requiredHour),
        )
      )
        continue;

      const tutorLocalTime = `${String(hour).padStart(2, '0')}:00`;
      const startAt = toUtcFromLocal(day, tutorLocalTime, tutorTimezone);
      if (!startAt || getLocalTime(startAt, tutorTimezone) !== tutorLocalTime) continue;
      const startMs = Date.parse(startAt);
      if (startMs < searchStart.getTime() || startMs >= searchEnd.getTime()) continue;
      const recurrenceDate = getLocalDate(startAt, recurrenceTimezone);
      const recurrenceLocalTime = getLocalTime(startAt, recurrenceTimezone);
      if (!recurrenceDate || !recurrenceLocalTime) continue;
      const recurrenceWeekday =
        WEEKDAYS[(new Date(`${recurrenceDate}T00:00:00Z`).getUTCDay() + 6) % 7]!;

      const candidate = buildWeeklyCandidate({
        orgId: input.orgId,
        tutorProfileId: input.tutorProfileId,
        tutorTimezone,
        recurrenceTimezone,
        weekday: recurrenceWeekday,
        startAt,
        durationMinutes,
      });
      const coverage = checkWeeklySlotCoverage({ ...input, candidate });
      if (!coverage || Date.parse(coverage.lessons[0]!.startAt) >= searchEnd.getTime())
        continue;
      if (
        !lessonsFitTutorAvailability(
          coverage.lessons,
          tutorTimezone,
          input.availability,
          durationMinutes,
        )
      )
        continue;
      results.push({
        weekday,
        tutorLocalTime,
        tutorTimezone,
        recurrenceWeekday,
        recurrenceLocalTime,
        recurrenceTimezone,
        coverage,
      });
    }
  }
  return results.sort((a, b) =>
    a.coverage.lessons[0]!.startAt.localeCompare(b.coverage.lessons[0]!.startAt),
  );
}

/** Every family-anchored occurrence must remain inside the tutor's local availability. */
export function lessonsFitTutorAvailability(
  lessons: readonly { startAt: string; endAt: string }[],
  tutorTimezone: string,
  availability: DayAvailability,
  durationMinutes: number,
) {
  const requiredHours = Math.ceil(durationMinutes / 60);
  return lessons.every((lesson) => {
    const localDate = getLocalDate(lesson.startAt, tutorTimezone);
    const localTime = getLocalTime(lesson.startAt, tutorTimezone);
    if (!localDate || !localTime) return false;
    const [hour, minute] = localTime.split(':').map(Number) as [number, number];
    if (minute !== 0) return false;
    const weekdayIndex = (new Date(`${localDate}T00:00:00Z`).getUTCDay() + 6) % 7;
    const available = new Set(availability[DAY_KEYS[weekdayIndex]!] ?? []);
    return Array.from({ length: requiredHours }, (_, index) => hour + index).every(
      (requiredHour) => requiredHour < 24 && available.has(requiredHour),
    );
  });
}
