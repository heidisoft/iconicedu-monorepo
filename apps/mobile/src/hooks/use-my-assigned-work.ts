import { useQuery } from '@tanstack/react-query';
import { fetchMyAssignedWork } from '@/lib/api/staff-assignments';
import { useAccount } from '@/hooks/use-account';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';

/** The families and classrooms the signed-in staff member looks after. */
export function useMyAssignedWork() {
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableDedicatedStaff);
  const { data: account } = useAccount();
  const orgId = typeof account?.org_id === 'string' ? account.org_id : '';
  const query = useQuery({
    queryKey: ['myAssignedWork', orgId] as const,
    queryFn: () => fetchMyAssignedWork(orgId),
    enabled: enabled && Boolean(orgId),
    staleTime: 60_000,
    retry: 1,
  });
  return { enabled, orgId, query };
}
