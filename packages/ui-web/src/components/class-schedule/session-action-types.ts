import type { LessonCancelledBy } from '@iconicedu/shared-types';

export type CancelSessionActionInput = {
  reason?: string | null;
  /** Omitted for just this session. Never set for a booked lesson. */
  scope?: EditSessionScope;
  /** Set for a booked lesson: it is cancelled through its booking, not just the calendar. */
  booking?: {
    enrollmentId: string;
    cancelledBy: LessonCancelledBy;
    operationKey: string;
    /** What staff were told about the family's charge. */
    expectedBillable?: boolean;
  };
};

/**
 * What a change covers, as in Google Calendar. `'occurrence'` (default): this session.
 * `'thisAndFollowing'`: it and every later one. `'all'`: every session still to come;
 * past ones keep their time, because attendance and charges belong to it. The
 * series-wide scopes take the new weekday from `date` and need a weekly, one-day series.
 */
export type EditSessionScope = 'occurrence' | 'thisAndFollowing' | 'all';

export type EditSessionActionInput = {
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  reason?: string | null;
  scope?: EditSessionScope;
  /** Series-wide scopes: the person was told which one-off changes the new day
   * drops, and wants to go ahead. */
  confirmDropFutureOverrides?: boolean;
};

/** Returned instead of completing a series-wide edit that would drop later moved or
 * cancelled sessions: show the counts, then resubmit with `confirmDropFutureOverrides`. */
export type EditSessionOutcome = {
  requiresConfirmation: true;
  futureOverrideCount: number;
  futureExceptionCount: number;
};
