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
  weekday: WeekdayVM;
  startAt: string;
  durationMinutes: number;
}): ClassScheduleVM {
  const { orgId, tutorProfileId, tutorTimezone, weekday, startAt } = input;
  const ids = { id: `${tutorProfileId}:${startAt}`, orgId };
  return {
    ids,
    title: 'Proposed tutoring lesson',
    startAt,
    endAt: new Date(Date.parse(startAt) + input.durationMinutes * 60_000).toISOString(),
    timezone: tutorTimezone,
    status: 'scheduled',
    visibility: 'private',
    participants: [],
    source: { kind: 'availability_block', ownerUserId: tutorProfileId },
    recurrence: { ids, rule: { frequency: 'weekly', byWeekday: [weekday] } },
    audit: { createdAt: startAt, createdBy: tutorProfileId },
  };
}

/** Existing availability values identify whole tutor-local hours. */
export function findWeeklySlotCandidates(input: CandidateInput) {
  const { tutorTimezone, durationMinutes, searchStart, searchEnd } = input;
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

      const candidate = buildWeeklyCandidate({
        orgId: input.orgId,
        tutorProfileId: input.tutorProfileId,
        tutorTimezone,
        weekday,
        startAt,
        durationMinutes,
      });
      const coverage = checkWeeklySlotCoverage({ ...input, candidate });
      if (!coverage || Date.parse(coverage.lessons[0]!.startAt) >= searchEnd.getTime())
        continue;
      if (
        coverage.lessons.some(
          (lesson) => getLocalTime(lesson.startAt, tutorTimezone) !== tutorLocalTime,
        )
      )
        continue;
      results.push({ weekday, tutorLocalTime, tutorTimezone, coverage });
    }
  }
  return results.sort((a, b) =>
    a.coverage.lessons[0]!.startAt.localeCompare(b.coverage.lessons[0]!.startAt),
  );
}
