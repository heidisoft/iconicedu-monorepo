import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { FamilyBillingClassroomVM } from '@iconicedu/shared-types';
import { useBillingFamilies } from '@/hooks/use-billing-families';
import { fetchFamilyBillingSummary } from '@/lib/api/billing';
import { classroomCostLine, classroomForChannel } from '@/lib/billing/classroom-cost';

export type ClassroomBillingTarget = { family: string; classroom: string };

/**
 * TASK-022: in a classroom's info sheet, a guardian who manages the family's
 * billing sees what the classroom costs and opens Billing on it. Renders
 * nothing for anyone else or for a classroom that is not a booked one.
 */
export function ClassroomBillingRow({
  orgId,
  channelId,
  onOpen,
  colors,
}: {
  orgId: string;
  channelId: string;
  onOpen: (target: ClassroomBillingTarget) => void;
  colors: { text: string; textMuted: string; border: string };
}) {
  const families = useBillingFamilies(orgId);
  const manageable = (families.data?.families ?? []).filter(
    (family) => family.canManageBilling,
  );
  const found = useQuery<{
    familyId: string;
    classroom: FamilyBillingClassroomVM;
  } | null>({
    queryKey: [
      'classroom-billing',
      orgId,
      channelId,
      manageable.map((row) => row.familyId),
    ],
    enabled: Boolean(orgId && channelId && manageable.length),
    staleTime: 60_000,
    queryFn: async () => {
      for (const family of manageable) {
        const summary = await fetchFamilyBillingSummary(orgId, family.familyId);
        const classroom = classroomForChannel(summary.classrooms, channelId);
        if (classroom) return { familyId: family.familyId, classroom };
      }
      return null;
    },
  });
  const match = found.data;
  if (!match?.classroom.classroomId) return null;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Billing for this classroom"
      onPress={() =>
        onOpen({ family: match.familyId, classroom: match.classroom.classroomId! })
      }
      style={{
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderTopWidth: 1,
        borderColor: colors.border,
      }}
    >
      <View>
        <Text style={{ color: colors.text, fontWeight: '600' }}>
          Billing for this classroom
        </Text>
        <Text style={{ color: colors.textMuted, marginTop: 2 }}>
          {classroomCostLine(match.classroom)}
        </Text>
      </View>
    </TouchableOpacity>
  );
}
