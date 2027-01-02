import { useQuery } from '@tanstack/react-query';
import type { FamilyBillingClassroomVM, FamilyMakeUpVM } from '@iconicedu/shared-types';
import { fetchFamilyBillingSummary, fetchFamilyMakeUps } from '@/lib/api/billing';
import { useBillingFamilies } from './use-billing-families';

export type ClassroomBooking = {
  familyId: string;
  classroom: FamilyBillingClassroomVM;
  makeUps: FamilyMakeUpVM[];
};

/**
 * What a guardian who manages the family's billing has in one classroom (ADR-041):
 * make-ups to rebook, and the bookings an extra lesson can join. Empty for everyone else.
 */
export function useClassroomBookings(orgId: string, channelId: string, enabled: boolean) {
  const families = useBillingFamilies(orgId, enabled);
  const familyIds = (families.data?.families ?? [])
    .filter((family) => family.canManageBilling)
    .map((family) => family.familyId);
  const found = useQuery({
    queryKey: ['classroom-lessons', orgId, channelId, familyIds],
    enabled: Boolean(enabled && orgId && channelId && familyIds.length),
    staleTime: 60_000,
    queryFn: async () => {
      const perFamily = await Promise.all(
        familyIds.map(async (familyId) => {
          const { classrooms } = await fetchFamilyBillingSummary(orgId, familyId);
          return Promise.all(
            classrooms
              .filter(
                (row) => row.status === 'active' && row.channelIds?.includes(channelId),
              )
              .map(
                async (classroom): Promise<ClassroomBooking> => ({
                  familyId,
                  classroom,
                  // An extra lesson can be booked whether or not this is known.
                  makeUps: await fetchFamilyMakeUps(
                    orgId,
                    familyId,
                    classroom.enrollmentId,
                  ).catch(() => []),
                }),
              ),
          );
        }),
      );
      return perFamily.flat();
    },
  });

  // Cached rows must not show to someone who may not book lessons.
  return (enabled ? found.data : undefined) ?? [];
}
