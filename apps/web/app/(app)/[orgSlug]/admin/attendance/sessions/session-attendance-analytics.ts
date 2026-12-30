import type {
  AdminSessionCompletionParticipantVM,
  AdminSessionCompletionVM,
  SessionAttendanceBillingVM,
} from '@iconicedu/shared-types';

export type CompletionFilters = {
  search: string;
  month: string;
  classroomId: string;
  teacherId: string;
  parentId: string;
  studentName: string;
  method: string;
};

// Sentinel for the full rolling three-month window enforced by the API.
export const ALL_COMPLETION_MONTHS = 'all';

const COMPLETION_MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function getCompletionMonthKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isCompletionMonthKey(value: string) {
  return COMPLETION_MONTH_KEY_PATTERN.test(value);
}

/** UTC `YYYY-MM` for the month that `reference` falls in. */
export function getCurrentCompletionMonthKey(reference: Date = new Date()) {
  return `${reference.getUTCFullYear()}-${String(reference.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * The `count` most recent month keys (current first), used to populate the month
 * filter without first loading every completion to discover which months have
 * data.
 */
export function buildRecentCompletionMonthKeys(count = 4, reference: Date = new Date()) {
  const keys: string[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const date = new Date(
      Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth() - offset, 1),
    );
    keys.push(getCurrentCompletionMonthKey(date));
  }
  return keys;
}

const RECENT_MONTHS = 3;

/** Whether a session ended before the three months everyone sees; the API's own rule. */
export function isOlderSession(sessionEndAt: string, now: Date = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() - RECENT_MONTHS;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const start = new Date(now);
  start.setUTCFullYear(year, month, Math.min(now.getUTCDate(), lastDay));
  return new Date(sessionEndAt) < start;
}

/**
 * The months to choose for one class: back to its first lesson, at least a year, since
 * a class's schedule can be replaced and leave its older sessions behind.
 */
export function buildClassMonthKeys(
  firstLessonAt: string | null,
  reference: Date = new Date(),
) {
  const first = firstLessonAt ? new Date(firstLessonAt) : reference;
  const months =
    (reference.getUTCFullYear() - first.getUTCFullYear()) * 12 +
    reference.getUTCMonth() -
    first.getUTCMonth() +
    1;
  return buildRecentCompletionMonthKeys(
    Math.min(120, Math.max(12, Number.isFinite(months) ? months : 12)),
    reference,
  );
}

/** Status filter value for sessions attendance staff sent for approval. */
export const WAITING_FOR_APPROVAL = 'waiting';

const sessionKey = (row: { scheduleId: string; occurrenceKey: string }) =>
  `${row.scheduleId}|${Date.parse(row.occurrenceKey)}`;

export function waitingSessionKeys(
  billing: SessionAttendanceBillingVM | null,
): ReadonlySet<string> {
  return new Set((billing?.proposals ?? []).map(sessionKey));
}

/**
 * `[since, until)` ISO bounds on `session_end_at` for a month key, or null for
 * `ALL_COMPLETION_MONTHS` / an unparseable key (API uses its three-month window).
 */
export function completionMonthKeyToUtcRange(key: string) {
  if (!isCompletionMonthKey(key)) return null;
  const [year, month] = key.split('-').map(Number);
  return {
    since: new Date(Date.UTC(year, month - 1, 1)).toISOString(),
    until: new Date(Date.UTC(year, month, 1)).toISOString(),
  };
}

/**
 * Choosing a class reloads the page for it, which offers its older months. Another
 * class starts from the usual three months, where it surely has something to show.
 */
export function buildClassroomFilterHref(
  pathname: string,
  currentSearch: string,
  classroomId: string,
) {
  const params = new URLSearchParams(currentSearch);
  const month = params.get('month');
  if (month && !buildRecentCompletionMonthKeys().includes(month)) params.delete('month');
  if (classroomId === 'all') params.delete('classroom');
  else params.set('classroom', classroomId);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** Keep the default three-month window implicit in shared URLs. */
export function buildMonthFilterHref(
  pathname: string,
  currentSearch: string,
  monthValue: string,
) {
  const params = new URLSearchParams(currentSearch);
  if (monthValue === ALL_COMPLETION_MONTHS) {
    params.delete('month');
  } else {
    params.set('month', monthValue);
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function formatCompletionMonth(key: string) {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function filterCompletions(
  rows: AdminSessionCompletionVM[],
  filters: CompletionFilters,
  waiting: ReadonlySet<string> = new Set(),
) {
  const search = filters.search.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if (
      filters.month !== 'all' &&
      getCompletionMonthKey(row.sessionEndAt) !== filters.month
    )
      return false;
    if (filters.classroomId !== 'all' && row.learningSpaceId !== filters.classroomId)
      return false;
    if (
      filters.teacherId !== 'all' &&
      !getCompletionParticipants(row).some(
        (actor) => actor.role === 'educator' && actor.profileId === filters.teacherId,
      )
    )
      return false;
    // The parent filter is scoped by the child in the room, not by who tapped
    // confirm: picking a parent shows every completed session for their kid, and
    // `confirmedBy` still reports who actually confirmed it.
    if (
      filters.parentId !== 'all' &&
      !(row.guardians ?? []).some((guardian) => guardian.profileId === filters.parentId)
    )
      return false;
    if (filters.studentName !== 'all' && !row.studentNames.includes(filters.studentName))
      return false;
    if (filters.method === WAITING_FOR_APPROVAL) {
      if (!waiting.has(sessionKey(row))) return false;
    } else if (filters.method !== 'all' && row.completionMethod !== filters.method)
      return false;
    if (!search) return true;
    return [
      row.sessionTitle,
      row.learningSpaceTitle,
      ...row.studentNames,
      ...(row.guardians ?? []).map((guardian) => guardian.displayName),
      ...getCompletionParticipants(row).map((actor) => actor.displayName),
    ].some((value) => value?.toLocaleLowerCase().includes(search));
  });
}

// Staff-verified length when set (see adminConfirm in
// session-completions.service.ts — e.g. a teacher who only ran 30 of a
// scheduled 60 minutes), otherwise the scheduled length: end minus start
// (occurrenceKey). Returns 0 when neither is available — some backfilled rows
// carry no distinct end time, so end === start.
export function getCompletionDurationHours(row: AdminSessionCompletionVM) {
  if (row.verifiedMinutes != null) return row.verifiedMinutes / 60;
  const start = new Date(row.occurrenceKey).getTime();
  const end = new Date(row.sessionEndAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return (end - start) / (1000 * 60 * 60);
}

export function summarizeCompletions(rows: AdminSessionCompletionVM[]) {
  const rated = rows.filter((row) => typeof row.averageRating === 'number');
  return {
    completedSessions: rows.length,
    teacherConfirmed: rows.filter((row) =>
      row.confirmedBy.some(
        (actor) => actor.role === 'educator' && actor.status === 'confirmed',
      ),
    ).length,
    parentConfirmed: rows.filter((row) =>
      row.confirmedBy.some(
        (actor) => actor.role === 'guardian' && actor.status === 'confirmed',
      ),
    ).length,
    averageRating: rated.length
      ? rated.reduce((sum, row) => sum + (row.averageRating ?? 0), 0) / rated.length
      : null,
  };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** UTC Monday-start of the week containing `value`, or null if unparseable. */
function getWeekStartUtc(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const utcMidnightMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  const dayOfWeek = new Date(utcMidnightMs).getUTCDay(); // 0 (Sun) .. 6 (Sat)
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  return new Date(utcMidnightMs - daysSinceMonday * 24 * 60 * 60 * 1000);
}

/**
 * Weekly buckets (UTC, Monday-start) of session-date activity covering the
 * rolling 3-month window, oldest first and zero-filled — every week in range
 * appears even with no activity, so the chart's x-axis stays continuous. Each
 * row is grouped by the week containing its `sessionEndAt`; rows outside the
 * `weekCount`-week window (e.g. a stale fetch) are ignored rather than
 * extending it.
 */
export function buildWeeklySessionTrend(
  rows: AdminSessionCompletionVM[],
  reference: Date = new Date(),
  weekCount = 13,
) {
  const currentWeekStart = getWeekStartUtc(reference)!;
  const order: string[] = [];
  const buckets = new Map<
    string,
    { sessions: number; confirmed: number; conflicts: number }
  >();
  for (let i = weekCount - 1; i >= 0; i -= 1) {
    const key = new Date(currentWeekStart.getTime() - i * WEEK_MS)
      .toISOString()
      .slice(0, 10);
    order.push(key);
    buckets.set(key, { sessions: 0, confirmed: 0, conflicts: 0 });
  }

  rows.forEach((row) => {
    const weekStart = getWeekStartUtc(row.sessionEndAt);
    if (!weekStart) return;
    const bucket = buckets.get(weekStart.toISOString().slice(0, 10));
    if (!bucket) return;
    bucket.sessions += 1;
    if (row.completionMethod !== 'pending' && row.completionMethod !== 'disputed') {
      bucket.confirmed += 1;
    }
    if (row.completionMethod === 'disputed') bucket.conflicts += 1;
  });

  return order.map((key) => ({
    key,
    label: new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(key)),
    ...buckets.get(key)!,
  }));
}

/** Compatibility fallback for a web deployment preceding the API update. */
export function getCompletionParticipants(
  row: AdminSessionCompletionVM,
): AdminSessionCompletionParticipantVM[] {
  if (row.participants) return row.participants;
  const people = new Map<string, AdminSessionCompletionParticipantVM>();
  (row.guardians ?? []).forEach((person) => {
    people.set(`guardian|${person.profileId}`, {
      ...person,
      role: 'guardian',
      status: 'pending',
      rating: null,
    });
  });
  row.confirmedBy.forEach((actor) => {
    if (actor.role !== 'educator' && actor.role !== 'guardian') return;
    people.set(`${actor.role}|${actor.profileId}`, {
      ...actor,
      role: actor.role,
      rating: null,
    });
  });
  return [...people.values()];
}

export function buildConfirmerBreakdown(
  rows: AdminSessionCompletionVM[],
  role: 'educator' | 'guardian',
) {
  const people = new Map<
    string,
    { name: string; sessions: number; total: number; hours: number }
  >();
  rows.forEach((row) => {
    new Map(
      getCompletionParticipants(row)
        .filter((actor) => actor.role === role)
        .map((actor) => [actor.profileId, actor]),
    ).forEach((actor) => {
      const value = people.get(actor.profileId) ?? {
        name: actor.displayName,
        sessions: 0,
        total: 0,
        hours: 0,
      };
      value.total += 1;
      if (actor.status === 'confirmed') {
        value.sessions += 1;
        value.hours += getCompletionDurationHours(row);
      }
      people.set(actor.profileId, value);
    });
  });
  return [...people.entries()]
    .map(([id, value]) => ({
      id,
      ...value,
      percentage: Math.round((value.sessions / value.total) * 100),
    }))
    .sort(
      (a, b) =>
        b.percentage - a.percentage ||
        b.sessions - a.sessions ||
        a.name.localeCompare(b.name),
    );
}
