import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

type Props = {
  /** What screen readers hear, e.g. "Loading billing". */
  label: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children: React.ReactNode;
};

/** One announcement for a whole loading screen; the shapes inside are decorative. */
export function SkeletonRegion({ label, style, testID, children }: Props) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      style={style}
      testID={testID}
    >
      {children}
    </View>
  );
}
