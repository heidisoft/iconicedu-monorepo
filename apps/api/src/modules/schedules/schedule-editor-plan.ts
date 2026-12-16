import { BadRequestException } from '@nestjs/common';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import { proposedSchedule } from '@iconicedu/api/modules/booking/booking-conflict-guard';
import type { ScheduleRowInput } from './dto/replace-schedules.dto';
import {
  instantOf,
  localDate,
  shiftDate,
  type SeriesException,
  type SeriesOverride,
} from './series-edit';

/**
 * What saving the classroom editor does to each schedule. The editor sends a
 * schedule from its first session, so writing it as sent would also rewrite the
 * sessions already held, and attendance and charges are stored under their original
 * start. An edit that would change those ends the saved series before its next
 * session and starts the edited one from there.
 */

const DAY_MS = 86_400_000;
/** How far ahead two schedules are compared; a repeat pattern shows well within it. */
const HORIZON_MS = 400 * DAY_MS;

/** A schedule as it is saved. `timezone` is the one its dates are read in. */
export interface SavedSchedule {
  id: string;
  startAt: string;
  endAt: string;
  timezone: string;
  recurrenceId: string | null;
  recurrence: {
    frequency: string;
    interval: number | null;
    count: number | null;
    until: string | null;
    byday: string[] | null;
    exceptions: SeriesException[];
    overrides: SeriesOverride[];
  } | null;
}

/** Where a saved series ends: its sessions before `from` stay. */
export interface SeriesEnd {
  until: string;
  from: string;
  keptExceptions: SeriesException[];
  keptOverrides: SeriesOverride[];
}

/** One-off changes the edited series keeps from the saved one, under their new keys. */
interface Carried {
  carriedExceptions: SeriesException[];
  carriedOverrides: SeriesOverride[];
}

export type ScheduleUpdatePlan =
  | ({
      kind: 'inPlace';
      schedule: ScheduleRowInput;
      /** The carried changes need new keys, because the session time changed. */
      rekey: boolean;
    } & Carried)
  | ({
      kind: 'cut';
      /** Null when the saved schedule has no session to come, so it stays as it is. */
      end: SeriesEnd | null;
      /** The edited schedule from its first coming session; null when it has none. */
      schedule: ScheduleRowInput | null;
    } & Carried);

interface Session {
  startAt: string;
  endAt: string;
  date: string;
}

interface Timing {
  startAt: string;
  endAt: string;
  timezone: string;
  recurrence: {
    frequency: string;
    interval: number | null;
    count: number | null;
    until: string | null;
    byday: string[] | null;
  } | null;
}

/** The sessions a schedule's own rule gives, before any one-off change. */
function sessionsOf(timing: Timing, to: number): Session[] {
  const { recurrence } = timing;
  return expandRecurringEvents(
    [
      proposedSchedule({
        id: 'schedule',
        orgId: 'org',
        startAt: timing.startAt,
        endAt: timing.endAt,
        timezone: timing.timezone,
        recurrence: recurrence && {
          frequency: recurrence.frequency,
          interval: recurrence.interval,
          count: recurrence.count,
          until: recurrence.until,
          byday: recurrence.byday,
        },
      }),
    ],
    new Date(Date.parse(timing.startAt) - DAY_MS),
    new Date(to),
    'UTC',
  )
    .map(({ startAt, endAt }) => ({
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
      date: localDate(startAt, timing.timezone),
    }))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
}

const keyOf = (session: Session) => `${session.startAt}|${session.endAt}`;
const sameSessions = (left: Session[], right: Session[]) =>
  left.length === right.length &&
  left.every((session, index) => keyOf(session) === keyOf(right[index]!));
const includesAll = (all: Session[], some: Session[]) => {
  const keys = new Set(all.map(keyOf));
  return some.every((session) => keys.has(keyOf(session)));
};

const horizonOf = (now: Date, ...timings: Timing[]) =>
  Math.max(now.getTime(), ...timings.map(({ startAt }) => Date.parse(startAt))) +
  HORIZON_MS;

/** Patches written before the camelCase ones are still read by the calendar's loaders. */
const patchTimes = (patch: Record<string, unknown> | null) => ({
  startAt: patch?.startAt ?? patch?.start_at ?? null,
  endAt: patch?.endAt ?? patch?.end_at ?? null,
});
const sameInstant = (left: unknown, right: unknown) =>
  Date.parse(String(left)) === Date.parse(String(right));
export const sameMove = (
  left: Record<string, unknown> | null,
  right: Record<string, unknown> | null,
) => {
  const [a, b] = [patchTimes(left), patchTimes(right)];
  return (
    sameInstant(a.startAt, b.startAt) &&
    (!a.endAt || !b.endAt || sameInstant(a.endAt, b.endAt))
  );
};

/**
 * Reads the saved sessions against the clock. History is every session that has
 * started: at its own time, or earlier because it was moved up.
 */
function readSaved(saved: SavedSchedule, now: Date, to: number) {
  const started = (instant: unknown) => Date.parse(String(instant)) <= now.getTime();
  const sessions = sessionsOf(saved, to);
  const lastHeld = [
    ...sessions.filter(({ startAt }) => started(startAt)).map(({ date }) => date),
    ...(saved.recurrence?.overrides ?? [])
      .filter(({ patch }) => started(patchTimes(patch).startAt))
      .map((row) => localDate(row.occurrence_key, saved.timezone)),
  ]
    .sort()
    .at(-1);
  const isHistory = (session: Session) =>
    started(session.startAt) || (lastHeld != null && session.date <= lastHeld);
  return {
    isHistory,
    lastHeld: lastHeld ?? null,
    history: sessions.filter(isHistory),
    coming: sessions.filter((session) => !isHistory(session)),
  };
}

function endBefore(saved: SavedSchedule, coming: Session[]): SeriesEnd | null {
  const next = coming[0];
  if (!saved.recurrence || !next) return null;
  const before = (row: { occurrence_key: string }) =>
    localDate(row.occurrence_key, saved.timezone) < next.date;
  return {
    until: instantOf(shiftDate(next.date, -1), '23:59', saved.timezone),
    from: instantOf(next.date, '00:00', saved.timezone),
    keptExceptions: saved.recurrence.exceptions.filter(before),
    keptOverrides: saved.recurrence.overrides.filter(before),
  };
}

/** Cancelled and moved sessions that were already saved, matched by date. */
function carry(saved: SavedSchedule, next: ScheduleRowInput) {
  const byDate = <Row extends { occurrence_key: string }>(rows: Row[] = []) =>
    new Map(rows.map((row) => [localDate(row.occurrence_key, saved.timezone), row]));
  const exceptions = byDate(saved.recurrence?.exceptions);
  const overrides = byDate(saved.recurrence?.overrides);
  let rekey = false;
  const carried: Carried = { carriedExceptions: [], carriedOverrides: [] };
  for (const { occurrenceKey, reason } of next.recurrence?.exceptions ?? []) {
    const row = exceptions.get(localDate(occurrenceKey, next.timezone));
    if (!row) continue;
    rekey ||= !sameInstant(row.occurrence_key, occurrenceKey);
    carried.carriedExceptions.push({ ...row, occurrence_key: occurrenceKey, reason });
  }
  for (const { occurrenceKey, patch } of next.recurrence?.overrides ?? []) {
    const row = overrides.get(localDate(occurrenceKey, next.timezone));
    if (!row || !sameMove(row.patch, patch)) continue;
    rekey ||= !sameInstant(row.occurrence_key, occurrenceKey);
    carried.carriedOverrides.push({ ...row, occurrence_key: occurrenceKey });
  }
  return { ...carried, rekey: rekey && saved.recurrence != null };
}

/** Drops coming one-off changes on dates that no longer have a session. */
function onSessions(
  schedule: ScheduleRowInput,
  sessions: Session[],
  range: { keepThrough: string | null; to: number },
): ScheduleRowInput {
  if (!schedule.recurrence) return schedule;
  const dates = new Set(sessions.map(({ date }) => date));
  const keep = ({ occurrenceKey }: { occurrenceKey: string }) => {
    const date = localDate(occurrenceKey, schedule.timezone);
    return (
      dates.has(date) ||
      (range.keepThrough != null && date <= range.keepThrough) ||
      // `sessions` stops there, so there is nothing to check against.
      Date.parse(occurrenceKey) > range.to
    );
  };
  return {
    ...schedule,
    recurrence: {
      ...schedule.recurrence,
      exceptions: schedule.recurrence.exceptions.filter(keep),
      overrides: schedule.recurrence.overrides.filter(keep),
    },
  };
}

export function planScheduleUpdate(
  saved: SavedSchedule,
  next: ScheduleRowInput,
  input: {
    now: Date;
    /** Someone recorded attendance, or will be asked to, for a session of it. */
    hasAttendance: boolean;
  },
): ScheduleUpdatePlan {
  const to = horizonOf(input.now, saved, next);
  const { history, coming, isHistory, lastHeld } = readSaved(saved, input.now, to);
  const nextSessions = sessionsOf(next, to);
  const nextHistory = nextSessions.filter(isHistory);
  const nextComing = nextSessions.filter((session) => !isHistory(session));
  const sameComing = sameSessions(coming, nextComing) && sameEnd(saved, next);

  const inPlace = (schedule: ScheduleRowInput): ScheduleUpdatePlan => ({
    kind: 'inPlace',
    schedule,
    ...carry(saved, schedule),
  });
  if (
    !history.length ||
    // A single session nobody attended can simply be moved, as on the calendar.
    (!saved.recurrence && !input.hasAttendance) ||
    sameSessions(history, nextHistory) ||
    // Starting the class earlier, or repeating a single session, adds to history
    // without touching what is there.
    (includesAll(nextHistory, history) && (!saved.recurrence || sameComing))
  )
    return inPlace(
      sameComing ? next : onSessions(next, nextSessions, { keepThrough: lastHeld, to }),
    );

  if (sameComing)
    throw new BadRequestException(
      'This change only affects sessions that have already taken place, and those stay as they were.',
    );

  const end = endBefore(saved, coming);
  const schedule = fromFirstComing(saved, next, { isHistory, history, to });
  return schedule
    ? { kind: 'cut', end, schedule, ...carry(saved, schedule) }
    : { kind: 'cut', end, schedule, carriedExceptions: [], carriedOverrides: [] };
}

/** The edited schedule, starting at its first coming session instead of its original one. */
function fromFirstComing(
  saved: SavedSchedule,
  next: ScheduleRowInput,
  {
    isHistory,
    history,
    to,
  }: { isHistory: (session: Session) => boolean; history: Session[]; to: number },
): ScheduleRowInput | null {
  const uncounted = {
    ...next,
    recurrence: next.recurrence && { ...next.recurrence, count: null },
  };
  const sessions = sessionsOf(uncounted, to).filter((session) => !isHistory(session));
  const first = sessions[0];
  if (!first) return null;
  const start = { startAt: first.startAt, endAt: first.endAt };
  if (!next.recurrence) return { ...next, ...start };

  // "Every 2 weeks" counts from the first session, so on several days a week a later
  // start can land the days in different weeks.
  if (!sameSessions(sessionsOf({ ...uncounted, ...start }, to), sessions))
    throw new BadRequestException(
      'A class on several days every few weeks can’t change partway through a cycle. Add an end date to this schedule, then add a new schedule for the new times.',
    );

  let { count, rawRrule } = next.recurrence;
  if (count != null) {
    // The total the editor shows includes the sessions already held.
    const cancelled = new Set(
      saved.recurrence?.exceptions.map((row) =>
        localDate(row.occurrence_key, saved.timezone),
      ),
    );
    count -= history.filter(({ date }) => !cancelled.has(date)).length;
    if (count <= 0) return null;
    rawRrule = rawRrule?.replace(/COUNT=\d+/, `COUNT=${count}`) ?? null;
  }
  return onSessions(
    { ...next, ...start, recurrence: { ...next.recurrence, count, rawRrule } },
    sessions,
    { keepThrough: null, to },
  );
}

const sameEnd = (saved: SavedSchedule, next: ScheduleRowInput) => {
  const end = ({ recurrence, timezone }: Timing) =>
    recurrence?.until ? localDate(recurrence.until, timezone) : null;
  return (
    end(saved) === end(next) &&
    (saved.recurrence?.count ?? null) === (next.recurrence?.count ?? null)
  );
};

/** Taking a schedule off the classroom: null when it can go, else where it ends. */
export function planScheduleRemoval(saved: SavedSchedule, now: Date): SeriesEnd | null {
  const { history, coming } = readSaved(saved, now, horizonOf(now, saved));
  return history.length ? endBefore(saved, coming) : null;
}

/** Whether saving `next` leaves every session, cancelled and moved ones included, as it is. */
export function keepsEverySession(
  saved: SavedSchedule,
  next: ScheduleRowInput,
  now: Date,
): boolean {
  const to = horizonOf(now, saved, next);
  const { carriedExceptions, carriedOverrides } = carry(saved, next);
  return (
    sameSessions(sessionsOf(saved, to), sessionsOf(next, to)) &&
    sameEnd(saved, next) &&
    [saved.recurrence, next.recurrence].every(
      (recurrence) =>
        (recurrence?.exceptions.length ?? 0) === carriedExceptions.length &&
        (recurrence?.overrides.length ?? 0) === carriedOverrides.length,
    )
  );
}
