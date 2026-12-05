import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { AppColors } from '@/lib/theme';

/**
 * Loading placeholders shaped like the content they stand in for, so nothing
 * jumps when the real rows arrive. One pulse drives each placeholder group
 * (native driver), instead of a spinner per loading area.
 */
export function useSkeletonPulse() {
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return opacity;
}

// Matches ThreadCommentRow in message-item.tsx.
const THREAD_AVATAR = 28;
const THREAD_BUBBLE_WIDTHS = ['78%', '56%', '68%'] as const;

/** Stand-in for inline thread replies while they load. */
export function ThreadRepliesSkeleton({
  rows,
  colors,
}: {
  rows: number;
  colors: AppColors;
}) {
  const opacity = useSkeletonPulse();
  const count = Math.max(1, Math.min(rows, THREAD_BUBBLE_WIDTHS.length));
  return (
    <View
      testID="thread-replies-skeleton"
      accessible
      accessibilityLabel="Loading replies"
      accessibilityRole="progressbar"
    >
      {THREAD_BUBBLE_WIDTHS.slice(0, count).map((width, index) => (
        <Animated.View key={index} style={[styles.threadRow, { opacity }]}>
          <View style={[styles.threadAvatar, { backgroundColor: colors.border }]} />
          <View style={styles.threadBody}>
            <View style={[styles.threadName, { backgroundColor: colors.border }]} />
            <View
              style={[styles.threadBubble, { width, backgroundColor: colors.border }]}
            />
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

/**
 * The viewer's thread reply while it sends: laid out like the confirmed reply
 * that replaces it, dimmed, with "Sending…" in place of the time.
 */
export function PendingThreadReplyRow({
  text,
  colors,
}: {
  text: string;
  colors: AppColors;
}) {
  return (
    <View
      testID="thread-pending-reply"
      style={[styles.threadRow, styles.pending]}
      accessibilityLabel={`Sending reply: ${text}`}
    >
      <View style={[styles.threadAvatar, { backgroundColor: colors.bubbleOwn }]} />
      <View style={styles.threadBody}>
        <Text style={[styles.pendingHeader, { color: colors.textMuted }]}>
          <Text style={[styles.pendingName, { color: colors.text }]}>You</Text> · Sending…
        </Text>
        <View style={[styles.pendingBubble, { backgroundColor: colors.bubbleOwn }]}>
          <Text style={[styles.pendingText, { color: colors.text }]}>{text}</Text>
        </View>
      </View>
    </View>
  );
}

/** Two bubble placeholders at the top of the list while older messages load. */
export function OlderMessagesSkeleton({ colors }: { colors: AppColors }) {
  const opacity = useSkeletonPulse();
  return (
    <View
      testID="older-messages-skeleton"
      accessible
      accessibilityLabel="Loading earlier messages"
      accessibilityRole="progressbar"
      style={styles.older}
    >
      {(['62%', '44%'] as const).map((width, index) => (
        <Animated.View key={index} style={[styles.olderRow, { opacity }]}>
          <View style={[styles.olderAvatar, { backgroundColor: colors.border }]} />
          <View style={[styles.olderBubble, { width, backgroundColor: colors.border }]} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  threadRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  threadAvatar: { width: THREAD_AVATAR, height: THREAD_AVATAR, borderRadius: 14 },
  threadBody: { flex: 1, minWidth: 0, gap: 6 },
  threadName: { width: 96, height: 12, borderRadius: 6 },
  threadBubble: { height: 36, borderRadius: 12 },
  pending: { opacity: 0.6 },
  pendingHeader: { fontSize: 13 },
  pendingName: { fontSize: 14, fontWeight: '600' },
  pendingBubble: {
    alignSelf: 'stretch',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pendingText: { fontSize: 15, lineHeight: 20 },
  older: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  olderRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  olderAvatar: { width: 36, height: 36, borderRadius: 18 },
  olderBubble: { height: 42, borderRadius: 16 },
});
