import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/providers/theme-provider';
import { PulseBox } from './pulse-box';
import { SkeletonRegion } from './skeleton-region';

type Props = {
  label: string;
  /** How many rows each labelled card has, top to bottom. */
  groups: number[];
  /** Larger round icons, for a list of people. */
  avatars?: boolean;
};

const LABEL_WIDTHS = [78, 112, 64, 94];

/** Labelled cards of settings rows: icon, name and value. */
export function SettingsRowsSkeleton({ label, groups, avatars = false }: Props) {
  const { colors } = useTheme();
  const icon = avatars ? 36 : 20;

  return (
    <SkeletonRegion label={label} style={s.wrap}>
      {groups.map((rows, group) => (
        <View key={group}>
          <View style={s.sectionLabel}>
            <PulseBox width={84} height={13} />
          </View>
          <View
            style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            {Array.from({ length: rows }, (_, row) => (
              <View key={row}>
                {row > 0 ? (
                  <View style={[s.divider, { backgroundColor: colors.border }]} />
                ) : null}
                <View style={s.row} testID="settings-skeleton-row">
                  <View style={s.icon}>
                    <PulseBox width={icon} height={icon} radius={icon / 2} />
                  </View>
                  <View style={s.name}>
                    <PulseBox
                      width={LABEL_WIDTHS[row % LABEL_WIDTHS.length]}
                      height={15}
                    />
                  </View>
                  <PulseBox width={64} height={14} />
                </View>
              </View>
            ))}
          </View>
        </View>
      ))}
    </SkeletonRegion>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 6 },
  sectionLabel: { paddingHorizontal: 4, paddingTop: 14, paddingBottom: 8 },
  card: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  divider: { height: 1, marginLeft: 60 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  icon: { width: 30, alignItems: 'center' },
  name: { flex: 1, minWidth: 0 },
});
