import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronUp } from 'lucide-react-native';
import type { AppColors } from '@/lib/theme';

/**
 * The top of a conversation: older messages load only when the reader asks
 * for them. While they load, a skeleton shaped like the theme's messages
 * stands in for the link; once a load comes back empty, a quiet note marks
 * the start of the conversation.
 */
export function LoadEarlierControl({
  loading,
  hasMore,
  onPress,
  label,
  skeleton,
  colors,
}: {
  loading: boolean;
  hasMore: boolean;
  onPress: () => void;
  /** e.g. "Load earlier messages" or "Load earlier posts". */
  label: string;
  /** Shown while the older page loads. */
  skeleton: React.ReactNode;
  colors: AppColors;
}) {
  if (loading) return <View testID="load-earlier-loading">{skeleton}</View>;
  if (!hasMore) {
    return (
      <Text
        testID="load-earlier-start"
        style={[styles.start, { color: colors.textMuted }]}
      >
        Start of the conversation
      </Text>
    );
  }
  return (
    <View style={styles.wrap}>
      <TouchableOpacity
        testID="load-earlier-button"
        onPress={onPress}
        activeOpacity={0.7}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          styles.button,
          { borderColor: colors.border, backgroundColor: colors.card },
        ]}
      >
        <ChevronUp size={14} color={colors.teal} />
        <Text style={[styles.label, { color: colors.teal }]}>{label}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingVertical: 10 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { fontSize: 13, fontWeight: '600' },
  start: { textAlign: 'center', fontSize: 12, paddingVertical: 12 },
});
