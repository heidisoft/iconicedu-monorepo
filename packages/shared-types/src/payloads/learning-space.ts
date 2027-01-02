import type {
  IANATimezone,
  ISODateTime,
  ThemeKey,
} from '@iconicedu/shared-types/shared/shared';
import type {
  RecurrenceFrequencyVM,
  WeekdayVM,
} from '@iconicedu/shared-types/vm/class-schedule';
import type {
  ChannelLiveSessionConfigVM,
  ChannelUiDefaultsVM,
} from '@iconicedu/shared-types/vm/channel';

export type LearningSpaceScheduleWeekdayTimePayload = {
  day: WeekdayVM;
  time: string;
};

export type LearningSpaceScheduleRulePayload = {
  frequency: RecurrenceFrequencyVM;
  interval?: number | null;
  byWeekday?: WeekdayVM[] | null;
  weekdayTimes?: LearningSpaceScheduleWeekdayTimePayload[] | null;
  byMonthDay?: number[] | null;
  bySetPos?: number[] | null;
  byMonth?: number[] | null;
  monthlyMode?: 'day_of_month' | 'weekday_of_month' | null;
  yearlyMode?: 'date_of_month' | 'weekday_of_month' | null;
  count?: number | null;
  until?: ISODateTime | null;
  timezone?: IANATimezone | null;
};

export type LearningSpaceScheduleExceptionPayload = {
  date: string;
  reason?: string | null;
};

export type LearningSpaceScheduleOverridePayload = {
  originalDate: string;
  newDate: string;
  newTime?: string | null;
  newEndTime?: string | null;
  reason?: string | null;
};

export type LearningSpaceSchedulePayload = {
  /** The saved schedule this edits; left out for a new one. */
  id?: string | null;
  startDate: ISODateTime;
  startTime: string;
  endTime: string;
  timezone: IANATimezone;
  rule?: LearningSpaceScheduleRulePayload | null;
  exceptions?: LearningSpaceScheduleExceptionPayload[] | null;
  overrides?: LearningSpaceScheduleOverridePayload[] | null;
};

export type LearningSpaceParticipantPayload = {
  profileId: string;
  kind: string;
  displayName: string;
  avatarUrl?: string | null;
  themeKey?: string | null;
};

export type LearningSpaceCreatePayload = {
  basics: {
    title: string;
    kind: string;
    iconKey?: string | null;
    subject?: string | null;
    description?: string | null;
  };
  settings?: {
    themeKey?: ThemeKey | null;
    uiDefaults?: ChannelUiDefaultsVM | null;
  } | null;
  liveSession?: ChannelLiveSessionConfigVM | null;
  participants: LearningSpaceParticipantPayload[];
  schedules?: LearningSpaceSchedulePayload[] | null;
};

/** One schedule as apps/api stores it: absolute times plus an optional recurrence. */
export type LearningSpaceScheduleRowPayload = {
  /** Existing `class_schedules.id` to update in place, or null for a new schedule. */
  id?: string | null;
  startAt: string;
  endAt: string;
  timezone: string;
  recurrence: null | {
    frequency: string;
    interval: number | null;
    count: number | null;
    until: string | null;
    timezone: string | null;
    rawRrule: string | null;
    bysecond: number[] | null;
    byminute: number[] | null;
    byhour: number[] | null;
    byday: string[] | null;
    bymonthday: number[] | null;
    byyearday: number[] | null;
    byweekno: number[] | null;
    bymonth: number[] | null;
    bysetpos: number[] | null;
    wkst: string | null;
    exceptions: Array<{ occurrenceKey: string; reason: string | null }>;
    overrides: Array<{
      occurrenceKey: string;
      patch: { startAt: string; endAt: string; reason: string | null };
    }>;
  };
};

/**
 * An admin classroom create or update, sent to apps/api (`POST` and `PUT
 * /admin/learning-spaces`). Creating needs `classrooms.create`; updating needs
 * `classrooms.update`, plus `classrooms.schedule` when `schedules` is sent.
 */
export type LearningSpaceWriteRequest = {
  orgId: string;
  basics: {
    title: string;
    kind: string;
    iconKey: string | null;
    subject: string | null;
    description: string | null;
  };
  channel: {
    themeKey: string | null;
    uiDefaults: ChannelUiDefaultsVM;
    /** The stored form (`channels.live_session_config`), or null for none. */
    liveSessionConfig: ChannelLiveSessionConfigVM | null;
  };
  participants: LearningSpaceParticipantPayload[];
  /** On update, null leaves the schedules as they are. */
  schedules: {
    rows: LearningSpaceScheduleRowPayload[];
    removedScheduleIds: string[];
  } | null;
};

export type LearningSpaceWriteResult = {
  learningSpaceId: string;
  channelId: string;
  scheduleIds: string[];
};

export type LearningSpaceLifecycleAction = 'archive' | 'restore' | 'delete';

export type LearningSpaceLifecycleRequest = {
  orgId: string;
};

/**
 * Result of an admin class archive/restore/delete. `effects` carries the
 * per-table counts reported by the database cascade (for example
 * `dms_archived`, `participants_removed`); keys vary by action.
 */
export type LearningSpaceLifecycleResult = {
  learningSpaceId: string;
  action: LearningSpaceLifecycleAction;
  changed: boolean;
  restorableUntil: string | null;
  effects: Record<string, number | boolean | string>;
};
