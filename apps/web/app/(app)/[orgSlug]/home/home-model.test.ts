import { describe, expect, it } from 'vitest';

import type { DashboardUpcomingSessionListItem } from '@iconicedu/web/lib/dashboard/home-infographic-metrics';
import {
  HOME_SESSION_LIMIT,
  groupByDay,
  homeHeading,
  toHomeSessions,
  type HomeViewer,
} from './home-model';

const NEW_YORK = 'America/New_York';
// 11:30 PM on Monday in New York, already Tuesday in UTC.
const LATE_MONDAY = new Date('2026-12-15T04:30:00Z');

function item(
  id: string,
  startAt: string | null,
  session = {},
): DashboardUpcomingSessionListItem {
  return {
    session: { id, label: 'Math', status: 'scheduled', ...session },
    channelId: 'channel-1',
    joinHref: '/i/s/channel-1',
    chatHref: '/i/s/channel-1',
    weekBucket: 'this-week',
    startAt,
    people: [
      { id: 'tutor-1', name: 'Barbara Y', role: 'educator' },
      { id: 'child-1', name: 'Andrea S', role: 'child' },
      { id: 'guardian-1', name: 'Pat S', role: 'guardian' },
      { id: 'child-2', name: 'Scott S', role: 'child' },
    ],
  } as DashboardUpcomingSessionListItem;
}

const build = (
  items: DashboardUpcomingSessionListItem[],
  viewer: HomeViewer = 'staff',
  childIds?: string[],
) => toHomeSessions(items, { now: LATE_MONDAY, timezone: NEW_YORK, viewer, childIds });

describe('homeHeading', () => {
  it('uses the day and hour where the person is', () => {
    expect(homeHeading(LATE_MONDAY, NEW_YORK, 'Marc')).toEqual({
      greeting: 'Good evening, Marc',
      today: 'Monday, December 14',
    });
    expect(homeHeading(new Date('2026-12-14T05:10:00Z'), NEW_YORK, ' ')).toEqual({
      greeting: 'Good morning',
      today: 'Monday, December 14',
    });
  });
});

describe('toHomeSessions', () => {
  it('sorts by start and names the day where the person is', () => {
    const sessions = build([
      item('wed', '2026-12-16T14:00:00Z'),
      item('mon', '2026-12-15T04:45:00Z'),
      item('tue', '2026-12-15T14:00:00Z'),
      item('unknown', null),
    ]);
    expect(sessions.map(({ day, time }) => `${day} ${time}`)).toEqual([
      'Today 11:45 PM',
      'Tomorrow 9:00 AM',
      'Wednesday, Dec 16 9:00 AM',
    ]);
  });

  it('can be joined from 24 hours before, across midnight, unless it is off', () => {
    const sessions = build([
      item('after-midnight', '2026-12-15T05:15:00Z'),
      item('cancelled', '2026-12-15T06:00:00Z', { status: 'cancelled' }),
      item('skipped', '2026-12-15T07:00:00Z', { disabled: true }),
      item('exactly', '2026-12-16T04:30:00Z'),
      item('later', '2026-12-16T04:31:00Z'),
    ]);
    expect(sessions.filter((s) => s.joinable).map((s) => s.item.session.id)).toEqual([
      'after-midnight',
      'exactly',
    ]);
  });

  it('words who it is with for the viewer', () => {
    const people = (viewer: HomeViewer, childIds?: string[]) =>
      build([item('a', '2026-12-15T14:00:00Z')], viewer, childIds)[0]!.people;
    expect(people('staff')).toBe('Andrea S, Scott S with Barbara Y');
    expect(people('tutor')).toBe('Andrea S, Scott S');
    expect(people('student')).toBe('with Barbara Y');
  });

  it('never names another family’s child to a parent', () => {
    const people = (childIds?: string[]) =>
      build([item('a', '2026-12-15T14:00:00Z')], 'parent', childIds)[0]!.people;
    expect(people(['child-1'])).toBe('Andrea S with Barbara Y');
    expect(people([])).toBe('with Barbara Y');
    expect(people()).toBe('with Barbara Y');
  });
});

describe('groupByDay', () => {
  it('puts sessions under one heading per day', () => {
    const days = groupByDay(
      build([
        item('mon', '2026-12-15T04:45:00Z'),
        item('tue-1', '2026-12-15T14:00:00Z'),
        item('tue-2', '2026-12-15T15:00:00Z'),
        item('wed', '2026-12-16T14:00:00Z'),
      ]),
      NEW_YORK,
    );
    expect(days.map(({ label, sessions }) => [label, sessions.length])).toEqual([
      ['Today · Monday, Dec 14', 1],
      ['Tomorrow · Tuesday, Dec 15', 2],
      ['Wednesday, Dec 16', 1],
    ]);
  });

  it('lists only the next few', () => {
    const items = Array.from({ length: HOME_SESSION_LIMIT + 3 }, (_, index) =>
      item(`s${index}`, `2026-12-15T${String(8 + index).padStart(2, '0')}:00:00Z`),
    );
    const days = groupByDay(build(items), NEW_YORK);
    expect(days.flatMap((day) => day.sessions)).toHaveLength(HOME_SESSION_LIMIT);
  });
});
