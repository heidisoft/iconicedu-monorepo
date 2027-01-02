import type { IdsBaseVM, ISODateTime, UUID } from '@iconicedu/shared-types/shared/shared';
import type {
  ChannelVM,
  LiveSessionModeVM,
  LiveSessionProviderVM,
} from '@iconicedu/shared-types/vm/channel';
import type { ClassScheduleVM } from '@iconicedu/shared-types/vm/class-schedule';
import type { UserProfileVM } from '@iconicedu/shared-types/vm/profile';
import type {
  LearningSpaceChannelRow,
  LearningSpaceParticipantRow,
  LearningSpaceRow,
} from '@iconicedu/shared-types/rows/learning-space';

export type LearningSpaceKindVM = 'one_on_one' | 'small_group' | 'large_class';
export type LearningSpaceStatusVM = 'active' | 'archived' | 'completed' | 'paused';

export interface LearningSpaceBasicsVM {
  kind: LearningSpaceKindVM;
  status: LearningSpaceStatusVM;

  title: string;
  iconKey: string | null;

  subject?: string | null;
  description?: string | null;
}

export interface LearningSpaceChannelsVM {
  primaryChannel: ChannelVM;
  relatedChannels?: ChannelVM[];
}

export interface LearningSpaceScheduleVM {
  scheduleSeries?: ClassScheduleVM | null;
}

export interface LearningSpaceLifecycleVM {
  createdAt: ISODateTime;
  createdBy: UUID;
  archivedAt?: ISODateTime | null;
}

export interface LearningSpaceVM {
  ids: IdsBaseVM;
  basics: LearningSpaceBasicsVM;

  channels: LearningSpaceChannelsVM;

  schedule?: LearningSpaceScheduleVM;

  lifecycle: LearningSpaceLifecycleVM;

  participants: UserProfileVM[];
}

/** Snapshot of a learning space's current persisted state needed to diff an
 * incoming admin-editor save against — schedules/recurrences/exceptions/
 * overrides are scoped to just this learning space's own schedules (not
 * every schedule in the org). */
export interface LearningSpaceEditContextScheduleVM {
  id: UUID;
  title: string;
  startAt: ISODateTime;
  endAt: ISODateTime;
  timezone: string | null;
}

export interface LearningSpaceEditContextRecurrenceVM {
  id: UUID;
  scheduleId: UUID;
  frequency: string;
  interval?: number | null;
  count?: number | null;
  until?: ISODateTime | null;
  timezone: string | null;
  bySecond?: number[] | null;
  byMinute?: number[] | null;
  byHour?: number[] | null;
  byDay?: string[] | null;
  byMonthDay?: number[] | null;
  byYearDay?: number[] | null;
  byWeekNo?: number[] | null;
  byMonth?: number[] | null;
  bySetPos?: number[] | null;
  wkst?: string | null;
}

export interface LearningSpaceEditContextExceptionVM {
  recurrenceId: UUID;
  occurrenceKey: ISODateTime;
  reason: string | null;
}

export interface LearningSpaceEditContextOverrideVM {
  recurrenceId: UUID;
  occurrenceKey: ISODateTime;
  patch: Record<string, unknown> | null;
}

export interface LearningSpaceEditContextChannelVM {
  topic: string | null;
  description: string | null;
  iconKey: string | null;
  themeKey: string | null;
  uiDefaults: unknown;
  liveSessionConfig: unknown;
}

export interface LearningSpaceEditContextVM {
  participantProfileIds: UUID[];
  schedules: LearningSpaceEditContextScheduleVM[];
  recurrences: LearningSpaceEditContextRecurrenceVM[];
  exceptions: LearningSpaceEditContextExceptionVM[];
  overrides: LearningSpaceEditContextOverrideVM[];
  channel: LearningSpaceEditContextChannelVM | null;
}

/** One schedule on the admin classroom list (`GET /admin/learning-spaces`). */
export interface AdminClassroomScheduleVM {
  id: UUID;
  startAt: ISODateTime;
  endAt: ISODateTime;
  timezone: string | null;
  recurrence: {
    frequency: string;
    byDay: string[] | null;
    timezone: string | null;
  } | null;
}

/**
 * A row of the admin classroom list. ADR-037: the API returns only the classrooms the
 * person may see, through their role or the teams that look after them.
 */
/** Someone in a classroom, as the admin Classrooms list names them. */
export interface AdminClassroomPersonVM {
  id: UUID;
  displayName: string;
  kind: string;
  avatarUrl: string | null;
  uiThemeKey: string | null;
}

export interface AdminClassroomListItemVM {
  classroom: LearningSpaceRow;
  participantProfileIds: UUID[];
  /** The participants whose profiles still exist, in the order of `participantProfileIds`. */
  participants: AdminClassroomPersonVM[];
  /** The name of the profile that last changed it, when that is a profile. */
  updatedByName: string | null;
  primaryChannelId: UUID | null;
  channelThemeKey: string | null;
  schedules: AdminClassroomScheduleVM[];
}

/**
 * The classrooms the person can see, with their channel links and participants
 * (`GET /spaces/relations`), for the web sidebar.
 */
export interface LearningSpaceRelationsVM {
  spaces: LearningSpaceRow[];
  channels: LearningSpaceChannelRow[];
  participants: LearningSpaceParticipantRow[];
}

/**
 * The classroom one of the person's channels belongs to, with its links, its participants
 * and its next class (`GET /spaces/by-channel/:channelId`), for the classroom page.
 */
export interface LearningSpaceByChannelVM {
  space: LearningSpaceRow;
  channels: LearningSpaceChannelRow[];
  participants: LearningSpaceParticipantRow[];
  nextScheduleId: UUID | null;
}

/** The admin classroom page (`GET /admin/learning-spaces/:id`). */
export interface AdminClassroomDetailVM {
  classroom: LearningSpaceRow;
  primaryChannelId: UUID | null;
  context: LearningSpaceEditContextVM;
}

/** A participant named in a classroom channel's header. */
export interface SpaceChannelParticipantVM {
  name: string;
  kind: 'educator' | 'guardian' | 'child' | 'staff' | 'system';
  themeKey?: string | null;
}

/**
 * The header of a classroom's primary channel (`GET /spaces/channel-meta`):
 * the classroom's names, its look, its people and how to join it live.
 */
export interface SpaceChannelMetaVM {
  title: string | null;
  subtitle: string | null;
  iconKey: string | null;
  themeKey: string | null;
  description: string | null;
  messageUiThemeKey: 'classic' | 'feed';
  liveSession: {
    enabled: boolean;
    provider: LiveSessionProviderVM;
    mode: LiveSessionModeVM | null;
    joinUrl: string | null;
  } | null;
  studentProfiles: Array<{ name: string; themeKey?: string | null }>;
  participantProfiles: SpaceChannelParticipantVM[];
}
