import { BadRequestException } from '@nestjs/common';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import {
  addDays,
  getDateDiffInDays,
  getWeekdayTokenFromDateKey,
  parseDateKey,
  toDateKey,
} from '@iconicedu/api/modules/reminders/schedule-expansion.util';

/**
 * Pure planning for the series-wide edits ("This and following", "All events").
 * A session is identified by its original start, and attendance and charges are
 * stored under that key, so a session that has started must keep its series: edits
 * cut the series at a coming session and only change what comes from there.
 */

export interface SeriesException {
  occurrence_key: string;
  reason: string | null;
  suppress_notifications: boolean | null;
}
export interface SeriesOverride {
  occurrence_key: string;
  patch: Record<string, unknown> | null;
  suppress_notifications: boolean | null;
}

/** A weekly series on one day. `timezone` is the one its dates are read in. */
export interface WeeklySeries {
  startAt: string;
  timezone: string;
  weekday: string;
  interval: number;
  until: string | null;
  count: number | null;
  exceptions: SeriesException[];
  overrides: SeriesOverride[];
}

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

export const shiftDate = (date: string, days: number) =>
  toDateKey(addDays(parseDateKey(date), days));

export const localDate = (instant: string, timezone: string) =>
  getLocalDate(instant, timezone) ?? instant.slice(0, 10);

export const instantOf = (date: string, time: string, timezone: string) =>
  toUtcFromLocal(date, time, timezone) ?? `${date}T${time}:00.000Z`;

/** Days between two sessions of the series. */
const periodOf = (series: WeeklySeries) => 7 * Math.max(1, series.interval);

/** The series' own dates, from its first, whether or not a session was cancelled. */
function* seriesDates(series: WeeklySeries) {
  const start = localDate(series.startAt, series.timezone);
  const toWeekday =
    WEEKDAYS.indexOf(series.weekday) -
    WEEKDAYS.indexOf(getWeekdayTokenFromDateKey(start));
  const until = series.until ? localDate(series.until, series.timezone) : null;
  const cancelled = new Set(
    series.exceptions.map((row) => localDate(row.occurrence_key, series.timezone)),
  );
  let held = 0;
  for (
    let date = shiftDate(start, (toWeekday + 7) % 7);
    !until || date <= until;
    date = shiftDate(date, periodOf(series))
  ) {
    // As the calendar counts: a cancelled session doesn't use up the count.
    if (!cancelled.has(date)) {
      if (series.count != null && held >= series.count) return;
      held += 1;
    }
    yield { date, cancelled: cancelled.has(date), held };
  }
}

export const firstDateOf = (series: WeeklySeries) =>
  seriesDates(series).next().value?.date ?? null;

/** When the session originally on `date` takes place now. */
export function startsAt(series: WeeklySeries, date: string) {
  const moved = series.overrides.find(
    (row) => localDate(row.occurrence_key, series.timezone) === date,
  )?.patch?.startAt;
  return typeof moved === 'string'
    ? moved
    : instantOf(
        date,
        getLocalTime(series.startAt, series.timezone) ?? '00:00',
        series.timezone,
      );
}

/** The date of the first session still to come; null when none is. */
export function nextSessionDate(series: WeeklySeries, now: Date): string | null {
  for (const { date, cancelled } of seriesDates(series)) {
    if (!cancelled && Date.parse(startsAt(series, date)) > now.getTime()) return date;
    // A series without an end, all of it cancelled, would never stop.
    if (Date.parse(`${date}T00:00:00Z`) > now.getTime() + 3 * 366 * 86_400_000)
      return null;
  }
  return null;
}

export const sessionDate = (series: WeeklySeries, occurrenceKey: string) =>
  localDate(occurrenceKey, series.timezone);

export const isCancelled = (series: WeeklySeries, date: string) =>
  series.exceptions.some(
    (row) => localDate(row.occurrence_key, series.timezone) === date,
  );

/** Where a series is cut: sessions before `date` stay, the rest change. */
export interface SeriesCut {
  date: string;
  /** No session comes before the cut, so the whole series changes in place. */
  wholeSeries: boolean;
  /** The last moment of the day before the cut. */
  until: string;
  /** The first moment of the cut's day. */
  from: string;
  keptExceptions: SeriesException[];
  keptOverrides: SeriesOverride[];
}

export function cutSeries(series: WeeklySeries, date: string): SeriesCut {
  const before = (row: { occurrence_key: string }) =>
    localDate(row.occurrence_key, series.timezone) < date;
  const first = firstDateOf(series);
  return {
    date,
    wholeSeries: first === null || date <= first,
    until: instantOf(shiftDate(date, -1), '23:59', series.timezone),
    from: instantOf(date, '00:00', series.timezone),
    keptExceptions: series.exceptions.filter(before),
    keptOverrides: series.overrides.filter(before),
  };
}

export interface SeriesMove extends SeriesCut {
  /** Cancelled and moved sessions the moved series keeps, under their new keys. */
  carriedExceptions: SeriesException[];
  carriedOverrides: SeriesOverride[];
  droppedExceptionCount: number;
  droppedOverrideCount: number;
  /** How many sessions the moved series still has, when it is limited by count. */
  count: number | null;
}

/**
 * Moves the sessions from `date` on to a series starting at `newStartAt`.
 * When they keep their dates, so do cancelled and moved sessions: a cancelled
 * holiday must not come back because the class now starts an hour later. On new
 * dates those no longer match a session and are counted as dropped.
 */
export function moveSeries(
  series: WeeklySeries,
  input: {
    date: string;
    newStartAt: string;
    newTimezone: string;
    /** False when the caller has already accounted for every later session. */
    carryOneOffs: boolean;
    /** The session being edited: its own earlier move gives way to this one. */
    editedDate?: string | null;
  },
): SeriesMove {
  const cut = cutSeries(series, input.date);
  const newDate = localDate(input.newStartAt, input.newTimezone);
  const shift = getDateDiffInDays(newDate, input.date);
  const period = periodOf(series);
  // Up to the session before: Wednesday to Monday of the same week is fine.
  if (!cut.wholeSeries && shift <= -period)
    throw new BadRequestException(
      'The new day falls on or before an earlier session of this series. Pick a later date.',
    );
  if (series.until && newDate > localDate(series.until, series.timezone))
    throw new BadRequestException(
      'The new day is after this series ends. Pick an earlier date, or change the end date in the full schedule.',
    );

  const newTime = getLocalTime(input.newStartAt, input.newTimezone) ?? '00:00';
  const carries = input.carryOneOffs && shift % period === 0;
  const split = <Row extends { occurrence_key: string }>(rows: Row[]) => {
    const carried: Row[] = [];
    let dropped = 0;
    for (const row of rows) {
      const date = localDate(row.occurrence_key, series.timezone);
      if (date < input.date) continue;
      if (carries && date >= newDate)
        carried.push({
          ...row,
          occurrence_key: instantOf(date, newTime, input.newTimezone),
        });
      else dropped += 1;
    }
    return { carried, dropped };
  };
  const exceptions = split(series.exceptions);
  const overrides = split(
    series.overrides.filter(
      (row) => localDate(row.occurrence_key, series.timezone) !== input.editedDate,
    ),
  );

  let count = series.count;
  if (count != null)
    for (const entry of seriesDates(series)) {
      if (entry.date >= input.date) break;
      count = series.count! - entry.held;
    }

  return {
    ...cut,
    carriedExceptions: exceptions.carried,
    carriedOverrides: overrides.carried,
    droppedExceptionCount: exceptions.dropped,
    droppedOverrideCount: overrides.dropped,
    count,
  };
}

/**
 * "All events": the edit was made on one session, so every coming session moves by
 * as much as that one did. Returns the first of them at its new time.
 */
export function firstMovedSession(
  series: WeeklySeries,
  input: {
    /** The first session still to come. */
    nextDate: string;
    editedDate: string | null;
    newStartAt: string;
    newEndAt: string;
    newTimezone: string;
    now: Date;
  },
) {
  const newDate = localDate(input.newStartAt, input.newTimezone);
  const period = periodOf(series);
  const shift = input.editedDate
    ? getDateDiffInDays(newDate, input.editedDate) % period
    : WEEKDAYS.indexOf(getWeekdayTokenFromDateKey(newDate)) -
      WEEKDAYS.indexOf(series.weekday);
  const time = getLocalTime(input.newStartAt, input.newTimezone) ?? '00:00';
  const at = (date: string) => instantOf(date, time, input.newTimezone);
  let date = shiftDate(input.nextDate, shift);
  // Wednesday to Monday, on a Tuesday: this week's Monday is gone.
  while (Date.parse(at(date)) <= input.now.getTime()) date = shiftDate(date, period);
  const startAt = at(date);
  const length = Date.parse(input.newEndAt) - Date.parse(input.newStartAt);
  return {
    startAt,
    endAt: new Date(Date.parse(startAt) + length).toISOString(),
  };
}
