import { toUtcFromLocal } from '@iconicedu/utils';
import type { RecurrenceRowInput, ScheduleRowInput } from './dto/replace-schedules.dto';
import {
  keepsEverySession,
  planScheduleRemoval,
  planScheduleUpdate,
  sameMove,
  type SavedSchedule,
} from './schedule-editor-plan';

const NY = 'America/New_York';
const at = (date: string, time = '09:00') => toUtcFromLocal(date, time, NY)!;
// 2037 has the calendar of 2026: 2, 9, 16, 23 and 30 December are Wednesdays.
const NOW = new Date(at('2037-12-15', '10:00'));

type SavedRule = NonNullable<SavedSchedule['recurrence']>;
const saved = (
  rule: Partial<SavedRule> | null = {},
  start = '2037-12-02',
): SavedSchedule => ({
  id: 'schedule-1',
  startAt: at(start),
  endAt: at(start, '10:00'),
  timezone: NY,
  recurrenceId: rule && 'recurrence-1',
  recurrence: rule && {
    frequency: 'weekly',
    interval: 1,
    count: null,
    until: null,
    byday: ['WE'],
    exceptions: [],
    overrides: [],
    ...rule,
  },
});
const edited = (
  {
    date = '2037-12-02',
    from = '09:00',
    to = '10:00',
  }: { date?: string; from?: string; to?: string } = {},
  rule: Partial<RecurrenceRowInput> | null = {},
): ScheduleRowInput => ({
  id: 'schedule-1',
  startAt: at(date, from),
  endAt: at(date, to),
  timezone: NY,
  recurrence: rule && {
    frequency: 'weekly',
    interval: 1,
    count: null,
    until: null,
    timezone: NY,
    rawRrule: null,
    bysecond: null,
    byminute: null,
    byhour: null,
    byday: ['WE'],
    bymonthday: null,
    byyearday: null,
    byweekno: null,
    bymonth: null,
    bysetpos: null,
    wkst: null,
    exceptions: [],
    overrides: [],
    ...rule,
  },
});
const savedException = (date: string) => ({
  occurrence_key: at(date),
  reason: 'Holiday',
  suppress_notifications: true,
});
const plan = (before: SavedSchedule, next: ScheduleRowInput, hasAttendance = false) =>
  planScheduleUpdate(before, next, { now: NOW, hasAttendance });
const later = { from: '11:00', to: '12:00' };

describe('planScheduleUpdate', () => {
  it('changes a class that has not started in place', () => {
    const next = edited({ date: '2037-12-16', ...later });
    expect(plan(saved({}, '2037-12-16'), next)).toMatchObject({
      kind: 'inPlace',
      schedule: next,
      rekey: false,
    });
  });

  it('saves in place when nothing or only the end date changed', () => {
    expect(plan(saved(), edited())).toMatchObject({ kind: 'inPlace', rekey: false });
    expect(plan(saved(), edited({}, { until: at('2037-12-30', '23:59') }))).toMatchObject(
      { kind: 'inPlace' },
    );
  });

  it('ends the saved series and starts the new time from the next session', () => {
    expect(plan(saved(), edited(later))).toMatchObject({
      kind: 'cut',
      end: { until: at('2037-12-15', '23:59'), from: at('2037-12-16', '00:00') },
      schedule: {
        startAt: at('2037-12-16', '11:00'),
        endAt: at('2037-12-16', '12:00'),
      },
    });
  });

  it('keeps a held session’s cancellation and carries a coming one to the new time', () => {
    const result = plan(
      saved({ exceptions: [savedException('2037-12-09'), savedException('2037-12-23')] }),
      edited(later, {
        exceptions: ['2037-12-09', '2037-12-23'].map((date) => ({
          occurrenceKey: at(date, '11:00'),
          reason: 'Holiday',
        })),
      }),
    );
    expect(result).toMatchObject({
      kind: 'cut',
      end: { keptExceptions: [savedException('2037-12-09')] },
      carriedExceptions: [
        { ...savedException('2037-12-23'), occurrence_key: at('2037-12-23', '11:00') },
      ],
      schedule: {
        recurrence: { exceptions: [{ occurrenceKey: at('2037-12-23', '11:00') }] },
      },
    });
  });

  it('drops a coming cancellation when the new day has no session then', () => {
    const result = plan(
      saved({ exceptions: [savedException('2037-12-23')] }),
      edited(
        { date: '2037-12-03' },
        {
          byday: ['TH'],
          exceptions: [{ occurrenceKey: at('2037-12-23'), reason: 'Holiday' }],
        },
      ),
    );
    expect(result).toMatchObject({
      kind: 'cut',
      carriedExceptions: [],
      schedule: { startAt: at('2037-12-17'), recurrence: { exceptions: [] } },
    });
  });

  it('takes the sessions already held off a total, in the rule text as well', () => {
    const rule = (exceptions: SavedRule['exceptions'] = []) =>
      plan(
        saved({ count: 5, exceptions }),
        edited(later, { count: 5, rawRrule: 'FREQ=WEEKLY;COUNT=5' }),
      );
    expect(rule()).toMatchObject({
      schedule: { recurrence: { count: 3, rawRrule: 'FREQ=WEEKLY;COUNT=3' } },
    });
    // A cancelled session was not held.
    expect(rule([savedException('2037-12-09')])).toMatchObject({
      schedule: { recurrence: { count: 4, rawRrule: 'FREQ=WEEKLY;COUNT=4' } },
    });
  });

  it('has nothing to start when every session of the total was held', () => {
    expect(plan(saved({ count: 5 }), edited(later, { count: 2 }))).toMatchObject({
      kind: 'cut',
      schedule: null,
      carriedExceptions: [],
      carriedOverrides: [],
    });
  });

  it('refuses a change that only touches sessions already held', () => {
    expect(() =>
      plan(
        saved({ until: at('2037-12-10') }),
        edited(later, { until: at('2037-12-10') }),
      ),
    ).toThrow('only affects sessions that have already taken place');
  });

  it('changes several days every other week only where a cycle starts', () => {
    const everyOther = { interval: 2, byday: ['MO', 'WE'] };
    const change = (start: string) =>
      plan(saved(everyOther, start), edited({ date: start, ...later }, everyOther));
    // From Monday 30 November, the next session is the second of its cycle.
    expect(() => change('2037-11-30')).toThrow('partway through a cycle');
    // From Wednesday 2 December, it is the first.
    expect(change('2037-12-02')).toMatchObject({
      kind: 'cut',
      schedule: { startAt: at('2037-12-16', '11:00') },
    });
  });

  describe('a single past session', () => {
    const before = saved(null);
    const next = edited({ date: '2037-12-18' }, null);

    it('moves when nobody attended it', () => {
      expect(plan(before, next)).toMatchObject({ kind: 'inPlace', schedule: next });
    });

    it('stays when it has attendance, and the new time is added', () => {
      expect(plan(before, next, true)).toMatchObject({
        kind: 'cut',
        end: null,
        schedule: { startAt: at('2037-12-18') },
      });
    });
  });
});

describe('planScheduleRemoval', () => {
  it('lets a class that has not started go', () => {
    expect(planScheduleRemoval(saved({}, '2037-12-16'), NOW)).toBeNull();
  });

  it('ends one with past sessions before its next session', () => {
    expect(planScheduleRemoval(saved(), NOW)).toMatchObject({
      until: at('2037-12-15', '23:59'),
    });
  });
});

describe('keepsEverySession', () => {
  it('holds for the same schedule and not for another time, end or cancellation', () => {
    expect(keepsEverySession(saved(), edited(), NOW)).toBe(true);
    expect(keepsEverySession(saved(), edited(later), NOW)).toBe(false);
    expect(keepsEverySession(saved(), edited({}, { count: 50 }), NOW)).toBe(false);
    expect(
      keepsEverySession(
        saved({ exceptions: [savedException('2037-12-23')] }),
        edited(),
        NOW,
      ),
    ).toBe(false);
  });
});

describe('sameMove', () => {
  const start = '2037-12-16T14:00:00.000Z';
  it('reads old and new patch keys, comparing instants', () => {
    expect(sameMove({ start_at: '2037-12-16T09:00:00-05:00' }, { startAt: start })).toBe(
      true,
    );
    expect(sameMove({ startAt: start }, { startAt: '2037-12-16T15:00:00Z' })).toBe(false);
  });

  it('compares the ends only when both are known', () => {
    const end = (endAt: string) => ({ startAt: start, endAt });
    expect(sameMove(end('2037-12-16T15:00:00Z'), end('2037-12-16T16:00:00Z'))).toBe(
      false,
    );
    expect(sameMove({ startAt: start }, end('2037-12-16T16:00:00Z'))).toBe(true);
  });
});
