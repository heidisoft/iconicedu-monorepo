import type { DashboardUpcomingSessionListItem } from '@iconicedu/web/lib/dashboard/home-infographic-metrics';

/** Sessions listed on a home page; the calendar has the rest. */
export const HOME_SESSION_LIMIT = 8;

/**
 * How long before its start a session can be joined from Home. Measured from now, not
 * by calendar day, so a session just after midnight can be joined the evening before.
 */
const JOIN_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export type HomeViewer = 'staff' | 'parent' | 'student' | 'tutor';

function format(
  date: Date,
  timezone: string | null,
  options: Intl.DateTimeFormatOptions,
) {
  return new Intl.DateTimeFormat('en-US', {
    ...options,
    timeZone: timezone ?? undefined,
  }).format(date);
}

const dayKey = (date: Date, timezone: string | null) =>
  format(date, timezone, { year: 'numeric', month: '2-digit', day: '2-digit' });

export function homeHeading(
  now: Date,
  timezone: string | null,
  name: string | null | undefined,
) {
  const hour = Number(format(now, timezone, { hour: 'numeric', hourCycle: 'h23' }));
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return {
    greeting: name?.trim() ? `${greeting}, ${name.trim()}` : greeting,
    today: format(now, timezone, { weekday: 'long', month: 'long', day: 'numeric' }),
  };
}

/** Cancelled and skipped sessions stay in the list but are never joined or counted. */
export function isOpenSession({ session }: DashboardUpcomingSessionListItem) {
  return session.status !== 'cancelled' && !session.disabled;
}

export type HomeSession = {
  item: DashboardUpcomingSessionListItem;
  startAt: string;
  time: string;
  /** "Today", "Tomorrow" or the date. */
  day: string;
  /** Who it is with, worded for the viewer. */
  people: string;
  joinable: boolean;
};

export type HomeDay = { key: string; label: string; sessions: HomeSession[] };

type SessionOptions = {
  now: Date;
  timezone: string | null;
  viewer: HomeViewer;
  /** A parent's own children; other families' children in a group are not named. */
  childIds?: string[];
};

function describePeople(
  { people }: DashboardUpcomingSessionListItem,
  { viewer, childIds }: SessionOptions,
) {
  const names = (role: 'child' | 'educator') => [
    ...new Set(
      people
        .filter((person) => person.role === role)
        .filter(
          ({ id }) => role !== 'child' || viewer !== 'parent' || childIds?.includes(id),
        )
        .map(({ name }) => name),
    ),
  ];
  const students = viewer === 'student' ? '' : names('child').join(', ');
  const tutors = viewer === 'tutor' ? '' : names('educator').join(', ');
  return [students, tutors && `with ${tutors}`].filter(Boolean).join(' ');
}

/** Upcoming sessions in time order. Formatted on the server, in the viewer's timezone. */
export function toHomeSessions(
  items: DashboardUpcomingSessionListItem[],
  options: SessionOptions,
): HomeSession[] {
  const { now, timezone } = options;
  const today = dayKey(now, timezone);
  const tomorrow = dayKey(new Date(now.getTime() + DAY_MS), timezone);
  return items
    .flatMap((item) => (item.startAt ? [{ item, startAt: item.startAt }] : []))
    .sort((left, right) => Date.parse(left.startAt) - Date.parse(right.startAt))
    .map(({ item, startAt }) => {
      const start = new Date(startAt);
      const key = dayKey(start, timezone);
      return {
        item,
        startAt,
        time: format(start, timezone, { hour: 'numeric', minute: '2-digit' }),
        day:
          key === today
            ? 'Today'
            : key === tomorrow
              ? 'Tomorrow'
              : format(start, timezone, {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                }),
        people: describePeople(item, options),
        joinable:
          isOpenSession(item) && start.getTime() - now.getTime() <= JOIN_WINDOW_MS,
      };
    });
}

/** The next few sessions under one heading per day. */
export function groupByDay(
  sessions: HomeSession[],
  timezone: string | null,
  limit = HOME_SESSION_LIMIT,
): HomeDay[] {
  const days: HomeDay[] = [];
  for (const session of sessions.slice(0, limit)) {
    const start = new Date(session.startAt);
    const key = dayKey(start, timezone);
    let day = days[days.length - 1];
    if (day?.key !== key) {
      const date = format(start, timezone, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      });
      const label = session.day === date ? date : `${session.day} · ${date}`;
      day = { key, label, sessions: [] };
      days.push(day);
    }
    day.sessions.push(session);
  }
  return days;
}
