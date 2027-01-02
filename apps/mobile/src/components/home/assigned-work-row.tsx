import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronRight, Users } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useMyAssignedWork } from '@/hooks/use-my-assigned-work';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import { useTheme } from '@/providers/theme-provider';

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** Staff Home's way into what they look after. Hidden from someone with nothing assigned. */
/** Only with the Dedicated staff & teams add-on on (ADR-040 §8). */
export function AssignedWorkRow() {
  const { hasAddOn } = useOrgPermissions();
  return hasAddOn('dedicated_staff') ? <AssignedWork /> : null;
}

function AssignedWork() {
  const router = useRouter();
  const { colors } = useTheme();
  const { query } = useMyAssignedWork();
  if (query.isPending) return null;
  const families = query.data?.families?.length ?? 0;
  const classrooms = query.data?.classrooms?.length ?? 0;
  // After a failed load the row stays, so the screen can offer to try again.
  if (query.data && !families && !classrooms) return null;
  const detail = [
    families ? plural(families, 'family', 'families') : null,
    classrooms ? plural(classrooms, 'classroom', 'classrooms') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={['My families and classrooms', detail]
        .filter(Boolean)
        .join(', ')}
      onPress={() => router.push('/assignments')}
      activeOpacity={0.8}
      style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}
    >
      <Users size={20} color={colors.text} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.text }]}>
          My families and classrooms
        </Text>
        {detail ? (
          <Text style={[styles.detail, { color: colors.textMuted }]}>{detail}</Text>
        ) : null}
      </View>
      <ChevronRight size={18} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '700' },
  detail: { fontSize: 14 },
});
