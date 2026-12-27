import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FamilyBillingClassroomVM,
  FamilyMakeUpVM,
  MyLessonVM,
} from '@iconicedu/shared-types';
import {
  fetchFamilyBillingSummary,
  fetchFamilyMakeUps,
  fetchMyLessons,
} from '@/lib/api/billing';
import { queryKeys } from '@/lib/api/query-keys';
import { useBillingFamilies } from './use-billing-families';

export type ClassroomBooking = {
  familyId: string;
  classroom: FamilyBillingClassroomVM;
  makeUps: FamilyMakeUpVM[];
};

/** `${scheduleId}|${epoch ms of the original start}`, as the Sessions tab names a session. */
export const lessonRefOf = (lesson: Pick<MyLessonVM, 'scheduleId' | 'occurrenceKey'>) =>
  `${lesson.scheduleId}|${Date.parse(lesson.occurrenceKey)}`;

/**
 * What a guardian who manages the family's billing may change in one classroom
 * (ADR-041): its upcoming lessons, make-ups to rebook, and the bookings an extra lesson
 * can join. Empty for everyone else.
 */
export function useClassroomLessons(orgId: string, channelId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const families = useBillingFamilies(orgId, enabled);
  const familyIds = (families.data?.families ?? [])
    .filter((family) => family.canManageBilling)
    .map((family) => family.familyId);
  const queryKey = ['classroom-lessons', orgId, channelId];
  const found = useQuery({
    queryKey: [...queryKey, familyIds],
    enabled: Boolean(enabled && orgId && channelId && familyIds.length),
    staleTime: 60_000,
    queryFn: async () => {
      const [mine, perFamily] = await Promise.all([
        fetchMyLessons(orgId),
        Promise.all(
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
        ),
      ]);
      return {
        bookings: perFamily.flat(),
        lessons: mine.lessons.filter(
          (lesson) => lesson.role === 'family' && lesson.classroomChannelId === channelId,
        ),
      };
    },
  });

  // Cached rows must not show to someone who may not change lessons.
  const data = enabled ? found.data : undefined;
  const lessons = useMemo(
    () => new Map((data?.lessons ?? []).map((lesson) => [lessonRefOf(lesson), lesson])),
    [data],
  );

  /** After a change: the sessions on every screen, these lessons and Billing. */
  const refresh = useCallback(
    () =>
      Promise.all(
        [
          ['classroom-lessons', orgId],
          queryKeys.spaceSchedules(channelId, orgId),
          queryKeys.orgSessions(orgId),
          ['family-billing-summary', orgId],
          ['classroom-billing', orgId],
        ].map((key) => queryClient.invalidateQueries({ queryKey: key })),
      ),
    [channelId, orgId, queryClient],
  );

  return { bookings: data?.bookings ?? [], lessons, refresh };
}
