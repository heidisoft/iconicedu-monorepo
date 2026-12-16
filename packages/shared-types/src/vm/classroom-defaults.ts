import type { ThemeKey } from '../shared/shared';
import {
  DEFAULT_LEARNING_SPACE_ICON_KEY,
  isLearningSpaceIconKey,
  type LearningSpaceIconKey,
} from '../shared/learning-space-icons';
import type { LiveSessionModeVM, LiveSessionProviderVM } from './channel';

/**
 * How a new classroom starts, set once per organization (Admin → Settings →
 * Classrooms). The classroom editor opens with these values and offers only the
 * providers listed here; a classroom made from a confirmed booking takes them as
 * they are. Each classroom can still be changed afterwards.
 */

/** Every provider a classroom can use. */
export const CLASSROOM_LIVE_SESSION_PROVIDERS = [
  'daily',
  'zoom',
  'jitsi',
  'custom',
] as const satisfies readonly LiveSessionProviderVM[];

/**
 * Providers that create a room on demand. Only these can be the default: a
 * booked classroom is joined without staff adding a link.
 */
export const ON_DEMAND_MEETING_PROVIDERS = ['daily', 'zoom'] as const;
export type OnDemandMeetingProvider = (typeof ON_DEMAND_MEETING_PROVIDERS)[number];

export const CLASSROOM_THEME_KEYS = [
  'slate',
  'gray',
  'zinc',
  'neutral',
  'stone',
  'amber',
  'blue',
  'cyan',
  'emerald',
  'fuchsia',
  'green',
  'indigo',
  'lime',
  'orange',
  'pink',
  'purple',
  'red',
  'rose',
  'sky',
  'teal',
  'violet',
  'yellow',
] as const satisfies readonly ThemeKey[];

export const LIVE_SESSION_PROVIDER_LABELS: Record<LiveSessionProviderVM, string> = {
  daily: 'Daily',
  zoom: 'Zoom',
  jitsi: 'Jitsi',
  custom: 'Your own meeting link',
};

export type ClassroomDefaults = {
  /** New classrooms start with live sessions turned on. */
  liveSessionsEnabled: boolean;
  /** The providers admins may pick in the classroom editor. */
  liveSessionProviders: LiveSessionProviderVM[];
  /** The provider new and booked classrooms use. Null until an admin picks one. */
  meetingProvider: OnDemandMeetingProvider | null;
  meetingMode: LiveSessionModeVM;
  themeKey: ThemeKey;
  iconKey: LearningSpaceIconKey;
};

export type ClassroomDefaultsVM = ClassroomDefaults & {
  orgId: string;
  /** Null when nobody has saved them yet: the values are the platform defaults. */
  updatedAt: string | null;
  canEdit: boolean;
};

export const DEFAULT_CLASSROOM_DEFAULTS: ClassroomDefaults = {
  liveSessionsEnabled: true,
  liveSessionProviders: ['daily', 'zoom'],
  meetingProvider: null,
  meetingMode: 'video',
  themeKey: 'teal',
  iconKey: DEFAULT_LEARNING_SPACE_ICON_KEY,
};

export function isOnDemandMeetingProvider(
  value: unknown,
): value is OnDemandMeetingProvider {
  return (ON_DEMAND_MEETING_PROVIDERS as readonly unknown[]).includes(value);
}

function isProvider(value: unknown): value is LiveSessionProviderVM {
  return (CLASSROOM_LIVE_SESSION_PROVIDERS as readonly unknown[]).includes(value);
}

/** Why a set of defaults cannot be saved, or null when it can. */
export function classroomDefaultsProblem(input: ClassroomDefaults): string | null {
  if (!input.liveSessionProviders.length) return 'Choose at least one provider.';
  if (
    input.meetingProvider &&
    !input.liveSessionProviders.includes(input.meetingProvider)
  )
    return 'The default provider must be one admins may pick.';
  return null;
}

/**
 * Reads stored or submitted defaults: unknown values fall back to the platform
 * default, and the provider list keeps catalogue order without repeats.
 */
export function normalizeClassroomDefaults(input: unknown): ClassroomDefaults {
  const value = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const providers = Array.isArray(value.liveSessionProviders)
    ? CLASSROOM_LIVE_SESSION_PROVIDERS.filter((provider) =>
        (value.liveSessionProviders as unknown[]).includes(provider),
      )
    : [...DEFAULT_CLASSROOM_DEFAULTS.liveSessionProviders];
  return {
    liveSessionsEnabled:
      typeof value.liveSessionsEnabled === 'boolean'
        ? value.liveSessionsEnabled
        : DEFAULT_CLASSROOM_DEFAULTS.liveSessionsEnabled,
    liveSessionProviders: providers,
    meetingProvider: isOnDemandMeetingProvider(value.meetingProvider)
      ? value.meetingProvider
      : null,
    meetingMode: value.meetingMode === 'audio' ? 'audio' : 'video',
    themeKey: (CLASSROOM_THEME_KEYS as readonly unknown[]).includes(value.themeKey)
      ? (value.themeKey as ThemeKey)
      : DEFAULT_CLASSROOM_DEFAULTS.themeKey,
    iconKey:
      typeof value.iconKey === 'string' && isLearningSpaceIconKey(value.iconKey)
        ? value.iconKey
        : DEFAULT_CLASSROOM_DEFAULTS.iconKey,
  };
}

/** Whether `provider` is one the classroom editor offers. */
export function isClassroomLiveSessionProvider(
  value: unknown,
): value is LiveSessionProviderVM {
  return isProvider(value);
}
