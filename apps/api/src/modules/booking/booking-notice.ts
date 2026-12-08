import { getLocalDate, toUtcFromLocal } from '@iconicedu/utils';

/** Platform default, matching the column default on `org_billing_settings`. */
export const DEFAULT_NEW_CLASS_NOTICE_DAYS = 7;

/** An offering's own notice wins over the organization's (TASK-040). */
export function newClassNoticeDaysOf(config: {
  settings: { newClassNoticeDays: number };
  offering: { newClassNoticeDays: number | null };
}) {
  return config.offering.newClassNoticeDays ?? config.settings.newClassNoticeDays;
}

/**
 * The earliest a new class's first lesson may start: the start of the
 * tutor-local calendar day `noticeDays` after today, so notice is counted in the
 * tutor's own days rather than hours from the moment of booking. Never earlier
 * than now.
 */
export function earliestFirstLessonAt(
  now: Date,
  noticeDays: number,
  tutorTimezone: string,
) {
  const today = getLocalDate(now.toISOString(), tutorTimezone);
  if (!today) return now;
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + Math.max(0, Math.floor(noticeDays)));
  const start = toUtcFromLocal(day.toISOString().slice(0, 10), '00:00', tutorTimezone);
  const startMs = start ? Date.parse(start) : now.getTime();
  return new Date(Math.max(startMs, now.getTime()));
}

/** Whether a first lesson still gives the tutor the required notice at `now`. */
export function meetsNewClassNotice(
  firstLessonAt: string,
  now: Date,
  noticeDays: number,
  tutorTimezone: string,
) {
  const firstMs = Date.parse(firstLessonAt);
  return (
    Number.isFinite(firstMs) &&
    firstMs >= earliestFirstLessonAt(now, noticeDays, tutorTimezone).getTime()
  );
}
