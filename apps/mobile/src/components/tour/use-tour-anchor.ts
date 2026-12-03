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
 * `collapsable={false}` keeps Android from flattening the view away, which
 * would make it impossible to measure.
 */
export function useTourAnchor(id: TourAnchorId) {
  const { registerAnchor, notifyAnchorLayout } = useTour();
  const ref = useRef<View>(null);

  useEffect(() => registerAnchor(id, ref), [id, registerAnchor]);

  const onLayout = useCallback(() => notifyAnchorLayout(id), [id, notifyAnchorLayout]);

  return { ref, onLayout, collapsable: false as const };
}
