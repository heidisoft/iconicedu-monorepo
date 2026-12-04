import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import type { TourAnchorId } from '@/lib/tour/tour-anchors';
import { useTourAnchor } from './use-tour-anchor';

/**
 * A plain wrapper that registers its child as a tour target. Use it where a
 * hook can't be called directly, such as inside a navigator's render prop.
 */
export function TourAnchorView({
  id,
  style,
  children,
}: {
  id: TourAnchorId;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const anchor = useTourAnchor(id);
  return (
    <View {...anchor} style={style}>
      {children}
    </View>
  );
}
