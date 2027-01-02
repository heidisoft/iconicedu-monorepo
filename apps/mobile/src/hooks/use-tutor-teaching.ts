import { useQuery } from '@tanstack/react-query';
import { fetchTutorCalendar } from '@/lib/api/tutor-booking';
import { ApiError } from '@/lib/api/http-client';

/**
 * Whether the signed-in tutor can manage availability, away times and rates.
 * Resolves to false while tutoring booking is off for the organization (the
 * API answers 404) or the account is not an active tutor (403).
 */
export function useTutorTeaching(orgId: string | null | undefined, enabled = true) {
  return useQuery<boolean>({
    queryKey: ['tutor-teaching-enabled', orgId],
    enabled: Boolean(orgId) && enabled,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      try {
        await fetchTutorCalendar(orgId!);
        return true;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          return false;
        }
        throw error;
      }
    },
  });
}
