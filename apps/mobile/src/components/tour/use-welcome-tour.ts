import { useCallback, useEffect, useRef } from 'react';
import { WELCOME_TOURS } from '@/lib/tour/welcome-tours';
import type { TourOutcome } from '@/lib/tour/tour-types';
import { usePushConsent } from '@/providers/push-consent-provider';
import { useTour } from './tour-provider';

/** Long enough for Home's first layout pass to settle before measuring. */
export const WELCOME_TOUR_DELAY_MS = 800;

/**
 * Starts the signed-in role's welcome tour once Home has loaded. After a
 * completed tour it asks for push consent; that flow decides for itself
 * whether a prompt is needed, so people who already allowed notifications
 * see nothing more.
 */
export function useWelcomeTour({ ready }: { ready: boolean }) {
  const { isEnabled, role, startTour } = useTour();
  const { requestPushConsent } = usePushConsent();
  const attemptedFor = useRef<string | null>(null);

  const onFinish = useCallback(
    (outcome: TourOutcome) => {
      if (outcome === 'completed') void requestPushConsent();
    },
    [requestPushConsent],
  );

  useEffect(() => {
    if (!ready || !isEnabled || !role) return;
    if (attemptedFor.current === role) return;
    const timer = setTimeout(() => {
      attemptedFor.current = role;
      void startTour(WELCOME_TOURS[role], { onFinish });
    }, WELCOME_TOUR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isEnabled, onFinish, ready, role, startTour]);
}

/**
 * For Account → Help. Replays even when the tour was already seen; `available`
 * is false when no tour applies (flag off, "View as" a child).
 */
export function useWelcomeTourReplay() {
  const { isEnabled, role, startTour } = useTour();
  const replay = useCallback(() => {
    if (!role) return Promise.resolve(false);
    return startTour(WELCOME_TOURS[role], { source: 'replay' });
  }, [role, startTour]);
  return { available: isEnabled && role !== null, replay };
}
