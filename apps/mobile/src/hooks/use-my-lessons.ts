import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyLessons } from '@/lib/api/billing';
import { ApiError } from '@/lib/api/http-client';
import { queryKeys } from '@/lib/api/query-keys';
import { findLesson } from '@/lib/lesson-ref';

/**
 * The upcoming lessons the signed-in person may change, as the guardian who pays or as
 * the tutor (ADR-042 §6). The API decides which; empty for everyone else.
 */
export function useMyLessons(orgId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['my-lessons', orgId],
    enabled: Boolean(enabled && orgId),
    staleTime: 60_000,
    queryFn: async () => {
      try {
        return (await fetchMyLessons(orgId)).lessons;
      } catch (error) {
        // Not someone who books or teaches here: there is nothing to change.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404))
          return [];
        throw error;
      }
    },
  });
  // Cached rows must not show to someone who may not change lessons.
  const lessons = enabled ? query.data : undefined;

  const lessonFor = useCallback(
    (session: { lessonRef?: string | null }) =>
      findLesson(lessons ?? [], session.lessonRef),
    [lessons],
  );

  /** After a change: the sessions on every screen, these lessons and Billing. */
  const refresh = useCallback(
    () =>
      Promise.all(
        [
          ['my-lessons', orgId],
          ['classroom-lessons', orgId],
          ['space-sessions'],
          queryKeys.orgSessions(orgId),
          ['family-billing-summary', orgId],
          ['classroom-billing', orgId],
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
    [orgId, queryClient],
  );

  return { lessonFor, refresh };
}
