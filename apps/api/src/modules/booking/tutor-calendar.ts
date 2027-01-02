import { BadRequestException } from '@nestjs/common';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import {
  DAY_KEYS,
  type ClassScheduleVM,
  type TutorAwayPeriodInput,
  type TutorBusyHourVM,
  type TutorBusyKind,
  type TutorBusyPeriodVM,
} from '@iconicedu/shared-types';
import { getLocalDate, toUtcFromLocal } from '@iconicedu/utils';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest away period a tutor can enter at once. */
export const MAX_AWAY_DAYS = 180;

interface Interval {
  startAt: string;
  endAt: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function overlaps(left: Interval, right: Interval) {
  return (
    Date.parse(left.startAt) < Date.parse(right.endAt) &&
    Date.parse(right.startAt) < Date.parse(left.endAt)
  );
}

function localMidnight(date: string, timezone: string) {
  const iso = toUtcFromLocal(date, '00:00', timezone);
  if (!iso) throw new BadRequestException('Invalid date');
  return iso;
}

/** Monday of the week that contains `now` in the tutor's timezone. */
export function currentWeekStart(now: Date, timezone: string) {
  const today =
    getLocalDate(now.toISOString(), timezone) ?? now.toISOString().slice(0, 10);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, -((weekday + 6) % 7));
}

/** The week from local Monday midnight to the next Monday midnight, so DST weeks keep their real length. */
export function tutorWeekRange(weekStart: string, timezone: string) {
  if (!DATE.test(weekStart) || new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1) {
    throw new BadRequestException('The week must start on a Monday');
  }
  return {
    from: new Date(localMidnight(weekStart, timezone)),
    to: new Date(localMidnight(addDays(weekStart, 7), timezone)),
  };
}

/**
 * Resolves an away period entered in the tutor's local dates and times. An
 * all-day period runs from local midnight of the first day to local midnight
 * after the last day, so it covers whole days across daylight-saving changes.
 */
export function resolveAwayInterval(input: TutorAwayPeriodInput, timezone: string) {
  if (!DATE.test(input.startDate) || !DATE.test(input.endDate)) {
    throw new BadRequestException('Dates must be YYYY-MM-DD');
  }
  let startAt: string | null;
  let endAt: string | null;
  if (input.allDay) {
    startAt = toUtcFromLocal(input.startDate, '00:00', timezone);
    endAt = toUtcFromLocal(addDays(input.endDate, 1), '00:00', timezone);
  } else {
    if (
      !input.startTime ||
      !input.endTime ||
      !TIME.test(input.startTime) ||
      !TIME.test(input.endTime)
    ) {
      throw new BadRequestException(
        'Timed away periods need a start and end time (HH:mm)',
      );
    }
    startAt = toUtcFromLocal(input.startDate, input.startTime, timezone);
    endAt = toUtcFromLocal(input.endDate, input.endTime, timezone);
  }
  if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) {
    throw new BadRequestException('The away period must end after it starts');
  }
  if (
    Date.parse(endAt) - Date.parse(startAt) >
    MAX_AWAY_DAYS * DAY_MS + 2 * 60 * 60 * 1000
  ) {
    throw new BadRequestException(`Away periods can last at most ${MAX_AWAY_DAYS} days`);
  }
  return { startAt, endAt };
}

export interface TutorOccupancyInput {
  /** From `readBookingOccupancy(...).forTutor(...)`, the same rules slot search uses. */
  occupiedSchedules: ClassScheduleVM[];
  holdsAndBlocks: Interval[];
  closures: Interval[];
  /** Away period id per availability-block schedule the tutor owns. */
  awayPeriodIdBySchedule: ReadonlyMap<string, string>;
  from: Date;
  to: Date;
  timezone: string;
}

/**
 * The tutor's busy periods for a range. Lessons keep the title the tutor can
 * already see as a participant; holds and closures carry no family details.
 */
export function buildTutorBusyPeriods(input: TutorOccupancyInput): TutorBusyPeriodVM[] {
  const range = { startAt: input.from.toISOString(), endAt: input.to.toISOString() };
  const isOneOffBlock = (schedule: ClassScheduleVM) =>
    schedule.source.kind === 'availability_block' && !schedule.recurrence;

  const away = input.occupiedSchedules
    .filter((schedule) => isOneOffBlock(schedule) && schedule.status !== 'cancelled')
    .filter((schedule) => overlaps(schedule, range))
    .map<TutorBusyPeriodVM>((schedule) => ({
      kind: 'away',
      startAt: schedule.startAt,
      endAt: schedule.endAt,
      title: null,
      awayPeriodId: input.awayPeriodIdBySchedule.get(schedule.ids.id) ?? null,
    }));

  const lessons = expandRecurringEvents(
    input.occupiedSchedules.filter((schedule) => !isOneOffBlock(schedule)),
    new Date(input.from.getTime() - 2 * DAY_MS),
    input.to,
    input.timezone,
  )
    .filter((event) => event.status !== 'cancelled' && overlaps(event, range))
    .map<TutorBusyPeriodVM>((event) => ({
      kind: event.source.kind === 'availability_block' ? 'away' : 'lesson',
      startAt: event.startAt,
      endAt: event.endAt,
      title: event.source.kind === 'availability_block' ? null : event.title,
      awayPeriodId: null,
    }));

  const same = (left: Interval, right: Interval) =>
    Date.parse(left.startAt) === Date.parse(right.startAt) &&
    Date.parse(left.endAt) === Date.parse(right.endAt);
  // Blocks are passed to slot search as intervals too, and confirmed bookings keep
  // their claim after provisioning; show each time once.
  const holds = input.holdsAndBlocks
    .filter((hold) => overlaps(hold, range))
    .filter((hold) => !away.some((period) => same(period, hold)))
    .filter((hold) => !lessons.some((lesson) => same(lesson, hold)))
    .map<TutorBusyPeriodVM>((hold) => ({
      kind: 'hold',
      startAt: hold.startAt,
      endAt: hold.endAt,
      title: null,
      awayPeriodId: null,
    }));

  const closures = input.closures
    .filter((closure) => overlaps(closure, range))
    .map<TutorBusyPeriodVM>((closure) => ({
      kind: 'closure',
      startAt: closure.startAt,
      endAt: closure.endAt,
      title: null,
      awayPeriodId: null,
    }));

  return [...lessons, ...holds, ...away, ...closures].sort(
    (left, right) =>
      Date.parse(left.startAt) - Date.parse(right.startAt) ||
      left.kind.localeCompare(right.kind),
  );
}

/** The hours of the tutor's week each busy period touches, in the tutor's timezone. */
export function busyHoursForWeek(
  busy: readonly TutorBusyPeriodVM[],
  weekStart: string,
  timezone: string,
): TutorBusyHourVM[] {
  const hours: TutorBusyHourVM[] = [];
  if (!busy.length) return hours;
  for (let offset = 0; offset < 7; offset += 1) {
    const date = addDays(weekStart, offset);
    const day = DAY_KEYS[offset]!;
    for (let hour = 0; hour < 24; hour += 1) {
      const startAt = toUtcFromLocal(
        date,
        `${String(hour).padStart(2, '0')}:00`,
        timezone,
      );
      const endAt =
        hour === 23
          ? toUtcFromLocal(addDays(date, 1), '00:00', timezone)
          : toUtcFromLocal(date, `${String(hour + 1).padStart(2, '0')}:00`, timezone);
      if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) continue;
      // Skip the repeated wall-clock hour a DST change produces.
      if (getLocalDate(startAt, timezone) !== date) continue;
      const cell = { startAt, endAt };
      const kinds = [
        ...new Set(
          busy.filter((period) => overlaps(period, cell)).map((period) => period.kind),
        ),
      ] as TutorBusyKind[];
      if (kinds.length) hours.push({ date, day, hour, kinds });
    }
  }
  return hours;
}
