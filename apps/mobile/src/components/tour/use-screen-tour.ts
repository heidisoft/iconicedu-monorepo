import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useAccount } from '@/hooks/use-account';
import { useLearningSpaceChannels } from '@/hooks/use-learning-space-channels';
import { useProfile } from '@/hooks/use-profile';
import { getTour } from '@/lib/tour/tour-catalog';
import type { TourKind, TourOutcome } from '@/lib/tour/tour-types';
import { useTour } from './tour-provider';

/** Long enough for a screen's first layout pass to settle before measuring. */
export const SCREEN_TOUR_DELAY_MS = 800;

/** Route param the classroom screen reads to replay its tour. */
export const CLASSROOM_TOUR_REPLAY_PARAM = 'replay';

/**
 * Starts this screen's tour for the signed-in role once the screen is focused
 * and loaded: automatically the first time (once ever, per profile), or as a
 * replay. Tries at most once per mount and role.
 */
export function useScreenTour(
  kind: TourKind,
  {
    ready,
    replay = false,
    onFinish,
  }: {
    ready: boolean;
    replay?: boolean;
    onFinish?: (outcome: TourOutcome) => void;
  },
) {
  const { isEnabled, role, startTour } = useTour();
  const attemptedFor = useRef<string | null>(null);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    if (!ready || !isEnabled || !role || attemptedFor.current === role) return;
    const timer = setTimeout(() => {
      attemptedFor.current = role;
      void startTour(getTour(kind, role), {
        source: replay ? 'replay' : 'auto',
        onFinish: (outcome) => onFinishRef.current?.(outcome),
      });
    }, SCREEN_TOUR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isEnabled, kind, ready, replay, role, startTour]);
}

export type TourReplayOption = { kind: TourKind; label: string; run: () => void };

const TAB_ROUTES = {
  home: '/(app)/(tabs)',
  messages: '/(app)/(tabs)/messages',
  notifications: '/(app)/(tabs)/inbox',
} as const;

/**
 * Account → "Take a tour again": every tour this person can take again. Tab tours navigate
 * to their tab first (the tour waits for that screen's controls); the
 * classroom tour opens the first classroom in their list.
 */
export function useTourReplays(): TourReplayOption[] {
  const { isEnabled, role, startTour } = useTour();
  const router = useRouter();
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
  const orgId = (record(account).org_id as string | undefined) ?? '';
  const accountId = (record(account).id as string | undefined) ?? '';
  const profileId = (record(profile).id as string | undefined) ?? '';
  const profileKind = (record(profile).kind as string | undefined) ?? null;
  const { data: channels } = useLearningSpaceChannels(
    orgId,
    profileId,
    accountId,
    profileKind,
    isEnabled && role !== null,
  );
  const classroomId = (channels?.[0] as { id?: string } | undefined)?.id ?? null;

  const replayOnTab = useCallback(
    (kind: keyof typeof TAB_ROUTES) => {
      if (!role) return;
      router.navigate(TAB_ROUTES[kind]);
      void startTour(getTour(kind, role), { source: 'replay' });
    },
    [role, router, startTour],
  );

  return useMemo(() => {
    if (!isEnabled || !role) return [];
    const options: TourReplayOption[] = [
      { kind: 'home', label: 'Home tour', run: () => replayOnTab('home') },
      { kind: 'messages', label: 'Messages tour', run: () => replayOnTab('messages') },
      {
        kind: 'notifications',
        label: 'Notifications tour',
        run: () => replayOnTab('notifications'),
      },
      {
        kind: 'account',
        label: 'Account tour',
        run: () => void startTour(getTour('account', role), { source: 'replay' }),
      },
    ];
    if (classroomId) {
      options.push({
        kind: 'classroom',
        label: 'Classroom tour',
        run: () =>
          router.push({
            pathname: '/(app)/spaces/[channelId]',
            params: {
              channelId: classroomId,
              tab: 'messages',
              tour: CLASSROOM_TOUR_REPLAY_PARAM,
            },
          }),
      });
    }
    return options;
  }, [classroomId, isEnabled, replayOnTab, role, router, startTour]);
}
