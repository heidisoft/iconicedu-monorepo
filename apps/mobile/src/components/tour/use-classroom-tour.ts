import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { CLASSROOM_TOURS } from '@/lib/tour/classroom-tours';
import type { TourOutcome } from '@/lib/tour/tour-types';
import { useAccount } from '@/hooks/use-account';
import { useLearningSpaceChannels } from '@/hooks/use-learning-space-channels';
import { useProfile } from '@/hooks/use-profile';
import { useTour } from './tour-provider';
import { WELCOME_TOUR_DELAY_MS } from './use-welcome-tour';

/** Route param the classroom screen reads to replay its tour. */
export const CLASSROOM_TOUR_REPLAY_PARAM = 'replay';

/**
 * Starts the role's classroom tour on the classroom screen: automatically the
 * first time (once ever, per profile), or as a replay when opened from
 * Account → Help.
 */
export function useClassroomTour({
  ready,
  tourParam,
}: {
  ready: boolean;
  tourParam?: string;
}) {
  const { isEnabled, role, startTour } = useTour();
  const attempted = useRef(false);

  useEffect(() => {
    if (!ready || !isEnabled || !role || attempted.current) return;
    const timer = setTimeout(() => {
      attempted.current = true;
      void startTour(CLASSROOM_TOURS[role], {
        source: tourParam === CLASSROOM_TOUR_REPLAY_PARAM ? 'replay' : 'auto',
      });
    }, WELCOME_TOUR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isEnabled, ready, role, startTour, tourParam]);
}

/** The saved outcome of this role's classroom tour; `loaded` is false until read. */
export function useClassroomTourOutcome() {
  const { isEnabled, role, getTourOutcome, outcomeRevision } = useTour();
  const [state, setState] = useState<{
    key: string;
    outcome: TourOutcome | null;
  } | null>(null);
  const key = `${role ?? ''}:${outcomeRevision}`;

  useEffect(() => {
    if (!isEnabled || !role) return;
    let active = true;
    void getTourOutcome(CLASSROOM_TOURS[role]).then((outcome) => {
      if (active) setState({ key, outcome });
    });
    return () => {
      active = false;
    };
  }, [getTourOutcome, isEnabled, key, role]);

  const loaded = state?.key === key;
  return { loaded, outcome: loaded ? state.outcome : null };
}

/**
 * Home's "Get to know your classroom" invitation: shown to parents, students
 * and tutors with a booked class until the classroom tour is finished or
 * dismissed.
 */
export function useClassroomTourInvite(channelId: string | null | undefined) {
  const { isEnabled, role, dismissTour } = useTour();
  const router = useRouter();
  const { loaded, outcome } = useClassroomTourOutcome();
  const eligibleRole = role === 'guardian' || role === 'child' || role === 'educator';
  const visible = Boolean(isEnabled && eligibleRole && channelId && loaded && !outcome);

  const open = useCallback(() => {
    if (!channelId) return;
    router.push({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId, tab: 'messages' },
    });
  }, [channelId, router]);

  const dismiss = useCallback(() => {
    if (role) void dismissTour(CLASSROOM_TOURS[role]);
  }, [dismissTour, role]);

  return { visible, role, open, dismiss };
}

/**
 * Account → Help → "How classrooms work": opens the person's first classroom
 * and replays the tour there. Unavailable without a classroom.
 */
export function useClassroomTourReplay() {
  const { isEnabled, role } = useTour();
  const router = useRouter();
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = (account as Record<string, unknown> | undefined)?.org_id as
    | string
    | undefined;
  const accountId = (account as Record<string, unknown> | undefined)?.id as
    | string
    | undefined;
  const profileId = (profile as Record<string, unknown> | undefined)?.id as
    | string
    | undefined;
  const profileKind = (profile as Record<string, unknown> | undefined)?.kind as
    | string
    | undefined;
  const { data: channels } = useLearningSpaceChannels(
    orgId ?? '',
    profileId ?? '',
    accountId ?? '',
    profileKind ?? null,
    isEnabled && role !== null,
  );
  const channelId = (channels?.[0] as { id?: string } | undefined)?.id ?? null;

  const replay = useCallback(() => {
    if (!channelId) return;
    router.push({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId, tab: 'messages', tour: CLASSROOM_TOUR_REPLAY_PARAM },
    });
  }, [channelId, router]);

  return { available: isEnabled && role !== null && channelId !== null, replay };
}
