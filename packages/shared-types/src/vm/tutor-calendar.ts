import type {
  DayAvailability,
  DayKey,
} from '@iconicedu/shared-types/shared/availability';

/** Why a time is unavailable on the tutor's own calendar (TASK-037, TASK-038). */
export type TutorBusyKind = 'lesson' | 'hold' | 'away' | 'closure';

export interface TutorBusyPeriodVM {
  kind: TutorBusyKind;
  startAt: string;
  endAt: string;
  /** Lesson title the tutor can already see; null for holds and closures. */
  title: string | null;
  /** Set when the period is one of the tutor's own away periods. */
  awayPeriodId: string | null;
}

/** One hour of the tutor's week that a busy period touches, in the tutor's timezone. */
export interface TutorBusyHourVM {
  date: string;
  day: DayKey;
  hour: number;
  kinds: TutorBusyKind[];
}

export interface TutorCalendarVM {
  timezone: string;
  /** Monday of the week shown, in the tutor's timezone. */
  weekStart: string;
  availability: DayAvailability;
  busy: TutorBusyPeriodVM[];
  busyHours: TutorBusyHourVM[];
}

export interface TutorAwayPeriodVM {
  id: string;
  allDay: boolean;
  timezone: string;
  startAt: string;
  endAt: string;
  /** Local dates and times in the period's timezone, for editing. */
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  /** Private to the tutor and staff; never sent to families. */
  reason: string | null;
}

export interface TutorAwayPeriodInput {
  allDay: boolean;
  startDate: string;
  /** Inclusive last day for all-day periods; the day the period ends for timed ones. */
  endDate: string;
  startTime?: string;
  endTime?: string;
  reason?: string | null;
}

export interface TutorAwayPreviewVM {
  startAt: string;
  endAt: string;
  timezone: string;
  /** Confirmed lessons inside the period. They stay booked until staff move or cancel them. */
  affectedLessons: Array<{ title: string; startAt: string; endAt: string }>;
  /** Active booking holds inside the period. Saving is refused while any remain. */
  activeHolds: Array<{ startAt: string; endAt: string }>;
  canSave: boolean;
}

export interface TutorAwayPeriodsVM {
  timezone: string;
  periods: TutorAwayPeriodVM[];
}
