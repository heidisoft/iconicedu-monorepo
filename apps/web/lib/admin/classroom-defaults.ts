import {
  DEFAULT_CLASSROOM_DEFAULTS,
  type ChannelLiveSessionConfigVM,
  type ClassroomDefaults,
  type LearningSpaceIconKey,
  type ThemeKey,
} from '@iconicedu/shared-types';

/**
 * What a new classroom opens with in the editor, from Settings → Classrooms. Without
 * saved defaults it uses the platform defaults.
 */
export function newClassroomStartingValues(defaults?: ClassroomDefaults | null): {
  iconKey: LearningSpaceIconKey;
  themeKey: ThemeKey;
  liveSession: ChannelLiveSessionConfigVM;
} {
  const value = defaults ?? DEFAULT_CLASSROOM_DEFAULTS;
  return {
    iconKey: value.iconKey,
    themeKey: value.themeKey,
    liveSession: {
      enabled: value.liveSessionsEnabled,
      provider: value.meetingProvider ?? value.liveSessionProviders[0] ?? 'daily',
      mode: value.meetingMode,
      joinUrl: null,
    },
  };
}
