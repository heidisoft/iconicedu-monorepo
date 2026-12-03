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
 * Pass `null` to opt out, for shared components (headers, the message box)
 * that should only be a tour target on the screen the tour describes.
 *
 * `collapsable={false}` keeps Android from flattening the view away, which
 * would make it impossible to measure.
 */
export function useTourAnchor(id: TourAnchorId | null) {
  const { registerAnchor, notifyAnchorLayout } = useTour();
  const ref = useRef<View>(null);

  useEffect(() => (id ? registerAnchor(id, ref) : undefined), [id, registerAnchor]);

  const onLayout = useCallback(() => {
    if (id) notifyAnchorLayout(id);
  }, [id, notifyAnchorLayout]);

  return { ref, onLayout, collapsable: false as const };
}
