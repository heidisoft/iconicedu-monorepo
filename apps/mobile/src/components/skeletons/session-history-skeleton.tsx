import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/providers/theme-provider';
import { PulseBox } from './pulse-box';
import { SkeletonRegion } from './skeleton-region';

const TITLE_WIDTHS = [150, 178, 124, 164, 140];

type Props = {
  /** Draw the Upcoming and Past pills too, where the screen hides them while loading. */
  tabs?: boolean;
};

/** A list of sessions: one card each with a date chip, title and time. */
export function SessionHistorySkeleton({ tabs = false }: Props) {
  const { colors } = useTheme();
  return (
    <SkeletonRegion label="Loading sessions" style={s.wrap}>
      {tabs ? (
        <View style={s.tabs} testID="session-skeleton-tabs">
          <PulseBox width={92} height={30} radius={15} />
          <PulseBox width={58} height={30} radius={15} />
        </View>
      ) : null}
      {TITLE_WIDTHS.map((width) => (
        <View
          key={width}
          style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID="session-skeleton-card"
        >
          <PulseBox width={46} height={44} radius={10} />
          <View style={s.text}>
            <PulseBox width={width} height={15} />
            <PulseBox width={112} height={12} />
          </View>
          <PulseBox width={30} height={14} />
        </View>
      ))}
    </SkeletonRegion>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingTop: 8, gap: 10 },
  tabs: { flexDirection: 'row', gap: 8, paddingBottom: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  text: { flex: 1, minWidth: 0, gap: 8 },
});
