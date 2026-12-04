import { useCallback, useEffect, useRef } from 'react';
import type { View } from 'react-native';
import type { TourAnchorId } from '@/lib/tour/tour-anchors';
import { useTour } from './tour-provider';

/**
 * Marks an element a tour step can spotlight. Spread the result onto a `View`:
 *
 *   const supportAnchor = useTourAnchor(TOUR_ANCHORS.homeSupport);
 *   <View {...supportAnchor}>…</View>
 *
 * `reveal` scrolls the element into view before it is spotlighted, for
 * elements that may start off screen.
 *
 * Pass `null` to opt out, for shared components (headers, the message box)
 * that should only be a tour target on the screen the tour describes.
 *
 * `collapsable={false}` keeps Android from flattening the view away, which
 * would make it impossible to measure.
 */
export function useTourAnchor(
  id: TourAnchorId | null,
  options: { reveal?: () => void } = {},
) {
  const { registerAnchor, notifyAnchorLayout } = useTour();
  const ref = useRef<View>(null);
  const revealRef = useRef(options.reveal);
  revealRef.current = options.reveal;
  // Only anchors that can scroll register a reveal, so the engine knows when
  // to wait for a scroll before measuring.
  const canReveal = Boolean(options.reveal);

  useEffect(
    () =>
      id
        ? registerAnchor(
            id,
            ref,
            canReveal
              ? () => {
                  revealRef.current?.();
                }
              : undefined,
          )
        : undefined,
    [canReveal, id, registerAnchor],
  );

  const onLayout = useCallback(() => {
    if (id) notifyAnchorLayout(id);
  }, [id, notifyAnchorLayout]);

  return { ref, onLayout, collapsable: false as const };
}
