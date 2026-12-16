import {
  normalizeClassroomDefaults,
  type ChannelLiveSessionConfigVM,
  type LearningSpaceIconKey,
  type ThemeKey,
} from '@iconicedu/shared-types';

const MINUTE_MS = 60_000;

/** Lease a worker holds on one enrollment while provisioning it. */
export const PROVISIONING_LEASE_SECONDS = 300;

/**
 * Delay before the next attempt after `attempts` failures: 1, 2, 4 … minutes,
 * capped at an hour. A classroom that keeps failing stays queued at the cap,
 * where staff see it, rather than being dropped.
 */
export function provisioningRetryDelayMs(attempts: number) {
  const exponent = Math.max(0, Math.min(attempts - 1, 6));
  return Math.min(2 ** exponent * MINUTE_MS, 60 * MINUTE_MS);
}

export const CLASSROOM_MEETING_PROVIDERS = ['daily', 'zoom'] as const;

/**
 * The colour and icon a booked classroom starts with: the organization's classroom
 * defaults (Settings → Classrooms), or the platform's before any are saved.
 */
export function classroomAppearanceOf(
  defaults: { themeKey?: string | null; iconKey?: string | null } | null,
): { themeKey: ThemeKey; iconKey: LearningSpaceIconKey } {
  const { themeKey, iconKey } = normalizeClassroomDefaults(defaults);
  return { themeKey, iconKey };
}
export type ClassroomMeetingProvider = (typeof CLASSROOM_MEETING_PROVIDERS)[number];

/**
 * The live-session config a booked classroom's channel stores. Only hosted
 * providers whose adapter creates a room on demand qualify; the provider
 * registry in live-sessions-core does the rest when someone joins.
 */
export function classroomLiveSessionConfig(meeting: {
  meetingProvider?: string | null;
  meetingMode?: string | null;
}): ChannelLiveSessionConfigVM {
  const provider = meeting.meetingProvider;
  if (!CLASSROOM_MEETING_PROVIDERS.includes(provider as ClassroomMeetingProvider)) {
    throw new Error('The class offering names no supported meeting provider');
  }
  return {
    enabled: true,
    provider: provider as ClassroomMeetingProvider,
    mode: meeting.meetingMode === 'audio' ? 'audio' : 'video',
    joinUrl: null,
  };
}
