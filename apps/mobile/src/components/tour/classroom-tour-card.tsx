import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GraduationCap } from 'lucide-react-native';
import { useTheme } from '@/providers/theme-provider';
import { useClassroomTourInvite } from './use-classroom-tour';

const COPY = {
  guardian:
    "Your child's class is booked. Take a 30-second look at how the classroom works.",
  child: 'Your class is booked. Take a 30-second look at how your classroom works.',
  educator: 'Your class is scheduled. Take a 30-second look at how the classroom works.',
} as const;

/**
 * Home invitation to the classroom tour, for the classroom of the next booked
 * session. Hidden once the tour is finished or dismissed.
 */
export function ClassroomTourCard({
  channelId,
}: {
  channelId: string | null | undefined;
}) {
  const { colors } = useTheme();
  const { visible, role, open, dismiss } = useClassroomTourInvite(channelId);
  if (!visible || !role || !(role in COPY)) return null;

  return (
    <View
      testID="classroom-tour-card"
      style={[styles.card, { backgroundColor: colors.tealBg, borderColor: colors.teal }]}
    >
      <View style={styles.header}>
        <View style={[styles.icon, { backgroundColor: colors.card }]}>
          <GraduationCap size={22} color={colors.teal} />
        </View>
        <View style={styles.text}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            Get to know your classroom
          </Text>
          <Text style={[styles.body, { color: colors.textMuted }]}>
            {COPY[role as keyof typeof COPY]}
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={dismiss}
          style={styles.secondary}
          activeOpacity={0.7}
        >
          <Text style={[styles.secondaryLabel, { color: colors.textMuted }]}>
            Not now
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={open}
          style={[styles.primary, { backgroundColor: colors.action }]}
          activeOpacity={0.85}
        >
          <Text style={[styles.primaryLabel, { color: colors.actionForeground }]}>
            Show me
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  secondary: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' },
  secondaryLabel: { fontSize: 14, fontWeight: '600' },
  primary: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    justifyContent: 'center',
  },
  primaryLabel: { fontSize: 14, fontWeight: '700' },
});
