import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/providers/theme-provider';
import { PulseBox } from './pulse-box';
import { SkeletonRegion } from './skeleton-region';

const TITLE_WIDTHS = [168, 132, 186, 150, 120, 174];

/** The class list: square icon, title over subject, status chip. */
export function ClassListSkeleton() {
  const { colors } = useTheme();
  return (
    <SkeletonRegion label="Loading classes" style={s.wrap}>
      {TITLE_WIDTHS.map((width, index) => (
        <View key={width}>
          {index > 0 ? (
            <View style={[s.divider, { backgroundColor: colors.border }]} />
          ) : null}
          <View style={s.row} testID="class-skeleton-row">
            <PulseBox width={40} height={40} radius={12} />
            <View style={s.text}>
              <PulseBox width={width} height={16} />
              <PulseBox width={84} height={13} />
            </View>
            <PulseBox width={58} height={24} radius={12} />
          </View>
        </View>
      ))}
    </SkeletonRegion>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingTop: 8 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 56 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  text: { flex: 1, minWidth: 0, gap: 6 },
});
