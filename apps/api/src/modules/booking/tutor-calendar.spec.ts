import type { ClassScheduleVM } from '@iconicedu/shared-types';
import {
  buildTutorBusyPeriods,
  busyHoursForWeek,
  currentWeekStart,
  resolveAwayInterval,
  tutorWeekRange,
} from './tutor-calendar';

function schedule(
  id: string,
  startAt: string,
  endAt: string,
  overrides: Partial<ClassScheduleVM> = {},
): ClassScheduleVM {
  return {
    ids: { id, orgId: 'org' },
    title: `Lesson ${id}`,
    startAt,
    endAt,
    timezone: 'UTC',
    status: 'scheduled',
    visibility: 'private',
    participants: [],
    source: { kind: 'class_session', learningSpaceId: 'space', channelId: 'channel' },
    audit: { createdAt: startAt, createdBy: 'staff' },
    ...overrides,
  } as ClassScheduleVM;
}

describe('resolveAwayInterval', () => {
  it('covers whole local days for an all-day period across a DST change', () => {
    // Clocks go forward on 8 March 2026 in New York: that day is 23 hours long.
    const interval = resolveAwayInterval(
      { allDay: true, startDate: '2026-03-07', endDate: '2026-03-08' },
      'America/New_York',
    );
    expect(interval).toEqual({
      startAt: '2026-03-07T05:00:00.000Z',
      endAt: '2026-03-09T04:00:00.000Z',
    });
  });

  it('reads a timed period in the tutor timezone', () => {
    expect(
      resolveAwayInterval(
        {
          allDay: false,
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          startTime: '09:00',
          endTime: '11:30',
        },
        'Asia/Colombo',
      ),
    ).toEqual({ startAt: '2026-12-10T03:30:00.000Z', endAt: '2026-12-10T06:00:00.000Z' });
  });

  it.each([
    [
      {
        allDay: false,
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        startTime: '10:00',
        endTime: '09:00',
      },
    ],
    [{ allDay: false, startDate: '2026-12-10', endDate: '2026-12-10' }],
    [{ allDay: true, startDate: '2026-12-10', endDate: '2026-12-09' }],
    [{ allDay: true, startDate: '2026-01-01', endDate: '2026-12-31' }],
    [{ allDay: true, startDate: '10/12/2026', endDate: '2026-12-10' }],
  ])('rejects an invalid period %#', (input) => {
    expect(() => resolveAwayInterval(input, 'UTC')).toThrow();
  });
});

describe('tutor week', () => {
  it('starts weeks on the local Monday and keeps DST weeks their real length', () => {
    expect(currentWeekStart(new Date('2026-12-06T23:30:00Z'), 'Asia/Colombo')).toBe(
      '2026-12-07',
    );
    expect(currentWeekStart(new Date('2026-12-06T23:30:00Z'), 'UTC')).toBe('2026-11-30');
    const { from, to } = tutorWeekRange('2026-03-02', 'America/New_York');
    // The week holding 8 March loses an hour to daylight saving.
    expect(to.getTime() - from.getTime()).toBe((7 * 24 - 1) * 3_600_000);
    const dst = tutorWeekRange('2026-03-09', 'America/New_York');
    expect(dst.from.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    expect(() => tutorWeekRange('2026-03-10', 'UTC')).toThrow('Monday');
  });
});

describe('buildTutorBusyPeriods', () => {
  const from = new Date('2026-12-07T00:00:00Z');
  const to = new Date('2026-12-14T00:00:00Z');

  it('lists lessons, holds, away periods and closures once each', () => {
    const lesson = schedule('lesson', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', {
      recurrence: {
        ids: { id: 'lesson', orgId: 'org' },
        rule: { frequency: 'weekly', interval: 1, timezone: 'UTC', byWeekday: ['TU'] },
        exceptions: [],
        overrides: [],
      },
    } as Partial<ClassScheduleVM>);
    const cancelled = schedule(
      'cancelled',
      '2026-12-09T10:00:00Z',
      '2026-12-09T11:00:00Z',
      {
        status: 'cancelled',
      },
    );
    // A two-week vacation that started the week before still covers this week.
    const away = schedule('block', '2026-11-30T00:00:00Z', '2026-12-10T00:00:00Z', {
      title: 'Away',
      source: { kind: 'availability_block', ownerUserId: 'tutor-user' },
    });
    const busy = buildTutorBusyPeriods({
      occupiedSchedules: [lesson, cancelled, away],
      holdsAndBlocks: [
        { startAt: away.startAt, endAt: away.endAt },
        // The confirmed booking behind the lesson keeps its claim.
        { startAt: '2026-12-08T10:00:00.000Z', endAt: '2026-12-08T11:00:00.000Z' },
        { startAt: '2026-12-11T15:00:00.000Z', endAt: '2026-12-11T16:00:00.000Z' },
      ],
      closures: [
        { startAt: '2026-12-12T00:00:00.000Z', endAt: '2026-12-13T00:00:00.000Z' },
      ],
      awayPeriodIdBySchedule: new Map([['block', 'away-1']]),
      from,
      to,
      timezone: 'UTC',
    });
    expect(busy).toEqual([
      expect.objectContaining({ kind: 'away', awayPeriodId: 'away-1', title: null }),
      expect.objectContaining({
        kind: 'lesson',
        title: 'Lesson lesson',
        startAt: '2026-12-08T10:00:00.000Z',
      }),
      expect.objectContaining({
        kind: 'hold',
        title: null,
        startAt: '2026-12-11T15:00:00.000Z',
      }),
      expect.objectContaining({ kind: 'closure', title: null }),
    ]);
  });
});

describe('busyHoursForWeek', () => {
  it('marks each local hour a busy period touches', () => {
    const cells = busyHoursForWeek(
      [
        {
          kind: 'lesson',
          startAt: '2026-12-08T10:30:00Z',
          endAt: '2026-12-08T11:30:00Z',
          title: 'Algebra',
          awayPeriodId: null,
        },
      ],
      '2026-12-07',
      'Asia/Colombo',
    );
    // 16:00-17:00 local in Colombo (UTC+5:30), touching the 16:00 and 17:00 hours.
    expect(cells).toEqual([
      { date: '2026-12-08', day: 'Tue', hour: 16, kinds: ['lesson'] },
    ]);
  });

  it('gives an all-day away period on a 23-hour DST day every real hour', () => {
    const interval = resolveAwayInterval(
      { allDay: true, startDate: '2026-03-08', endDate: '2026-03-08' },
      'America/New_York',
    );
    const cells = busyHoursForWeek(
      [{ kind: 'away', ...interval, title: null, awayPeriodId: 'a' }],
      '2026-03-02',
      'America/New_York',
    );
    expect(cells.every((cell) => cell.date === '2026-03-08' && cell.day === 'Sun')).toBe(
      true,
    );
    expect(cells.length).toBeGreaterThanOrEqual(23);
  });
});
