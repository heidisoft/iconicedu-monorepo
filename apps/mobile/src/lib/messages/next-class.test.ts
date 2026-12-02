import type { ClassScheduleVM } from '@iconicedu/shared-types';
import {
  findNextClass,
  findNextClassInSchedules,
  formatNextClassTime,
} from './next-class';

// Local-time fixtures so the day maths holds in any test time zone.
const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();
const iso = (time: number) => new Date(time).toISOString();
const session = (start: number, minutes = 60, status = 'scheduled') => ({
  startAt: iso(start),
  endAt: iso(start + minutes * 60_000),
  status: status as 'scheduled' | 'cancelled',
});

describe('findNextClass', () => {
  const now = at(2026, 12, 2, 10, 0);

  it('returns the soonest upcoming class', () => {
    const later = session(at(2026, 12, 4, 16));
    const sooner = session(at(2026, 12, 3, 9));
    expect(findNextClass([later, sooner], now)).toEqual({
      startAt: sooner.startAt,
      endAt: sooner.endAt,
      isLive: false,
    });
  });

  it('prefers a class that is live now', () => {
    const live = session(at(2026, 12, 2, 9, 30));
    expect(findNextClass([session(at(2026, 12, 2, 11)), live], now)).toMatchObject({
      startAt: live.startAt,
      isLive: true,
    });
  });

  it('skips cancelled and finished classes', () => {
    expect(
      findNextClass(
        [session(at(2026, 12, 3, 9), 60, 'cancelled'), session(at(2026, 12, 1, 9))],
        now,
      ),
    ).toBeNull();
  });
});

describe('formatNextClassTime', () => {
  const now = at(2026, 12, 2, 10, 0); // Wednesday

  it.each([
    [at(2026, 12, 2, 16), 'Today 4:00 PM'],
    [at(2026, 12, 3, 9, 30), 'Tomorrow 9:30 AM'],
    [at(2026, 12, 4, 16), 'Fri 4:00 PM'],
    [at(2026, 12, 12, 16), 'Dec 12 4:00 PM'],
  ])('labels %s as %s', (start, label) => {
    expect(formatNextClassTime(iso(start), now)).toBe(label);
  });
});

describe('findNextClassInSchedules', () => {
  const now = at(2026, 12, 2, 10, 0); // Wednesday

  function weeklySeries(firstStart: number, byWeekday: Array<'MO' | 'TH'>) {
    return {
      ids: { id: 'series-1', orgId: 'org-1' },
      title: 'ELA',
      startAt: iso(firstStart),
      endAt: iso(firstStart + 60 * 60_000),
      status: 'scheduled',
      visibility: 'private',
      participants: [],
      source: { kind: 'class_session' },
      audit: {},
      recurrence: {
        ids: { id: 'rule-1', orgId: 'org-1' },
        rule: { frequency: 'weekly', byWeekday },
      },
    } as unknown as ClassScheduleVM;
  }

  it('finds the next occurrence of a recurring series that started in the past', () => {
    // Weekly on Thursdays at 4 PM, first class in October.
    const next = findNextClassInSchedules(
      [weeklySeries(at(2026, 10, 1, 16), ['TH'])],
      now,
    );
    expect(next).toMatchObject({ isLive: false });
    expect(new Date(next!.startAt).getTime()).toBe(at(2026, 12, 3, 16));
  });

  it('returns null when there are no schedules', () => {
    expect(findNextClassInSchedules([], now)).toBeNull();
  });
});
