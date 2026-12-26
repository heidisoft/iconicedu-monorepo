import { useQuery } from '@tanstack/react-query';
import { fetchMyAssignedWork } from '@/lib/api/staff-assignments';
import { useAccount } from '@/hooks/use-account';

/** The families and classrooms the signed-in staff member looks after. */
export function useMyAssignedWork() {
  const { data: account } = useAccount();
  const orgId = typeof account?.org_id === 'string' ? account.org_id : '';
  const query = useQuery({
    queryKey: ['myAssignedWork', orgId] as const,
    queryFn: () => fetchMyAssignedWork(orgId),
    enabled: Boolean(orgId),
    staleTime: 60_000,
    retry: 1,
  });
  return { orgId, query };
}
