import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/api/query-keys';

/**
 * Drop the cached onboarding status after a wizard step is saved.
 *
 * The profile setup screen seeds its first step from this cache when it
 * mounts, and the app layout reads it with a five-minute stale time. Left in
 * place, a status fetched before the parent saved their name, phone or
 * location sends a remounted wizard back to a step that is already done, with
 * its fields empty. Removing it (rather than only invalidating it) makes the
 * next mount wait for the server's current progress.
 */
export function forgetOnboardingStatus(queryClient: QueryClient, userId: string | null) {
  if (!userId) return;
  queryClient.removeQueries({ queryKey: queryKeys.onboardingStatus(userId) });
}
