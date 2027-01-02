import { useQuery } from '@tanstack/react-query';
import type { MyBillingFamiliesVM } from '@iconicedu/shared-types';
import { fetchMyBillingFamilies } from '@/lib/api/billing';
import { ApiError } from '@/lib/api/http-client';

/**
 * The families this guardian can see billing for. Resolves to null while
 * tutoring booking is off for the organization (the API answers 404), so
 * callers hide Billing and Booking entirely.
 */
export function useBillingFamilies(orgId: string | null | undefined, enabled = true) {
  return useQuery<MyBillingFamiliesVM | null>({
    queryKey: ['billing-families', orgId],
    enabled: Boolean(orgId) && enabled,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      try {
        return await fetchMyBillingFamilies(orgId!);
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          return null;
        }
        throw error;
      }
    },
  });
}
