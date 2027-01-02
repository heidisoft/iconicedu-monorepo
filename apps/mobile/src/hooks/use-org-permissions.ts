import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  hasAddOn as orgHasAddOn,
  openingPermissions,
  type OrgAddOnKey,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { getMyOrgAccess } from '@/lib/api/org-access';
import { queryKeys } from '@/lib/api/query-keys';
import { useAccount } from '@/hooks/use-account';

/**
 * What the signed-in person's role lets them do in the current org, for showing or
 * hiding controls. `can` is false until permissions load, and false if they fail to
 * load; the API decides either way. `canSomewhere` also counts the team permissions in
 * use (ADR-037), for screens whose records the API then limits to the team's.
 * `hasAddOn` says whether the organization has an add-on on (ADR-040 §8); false until
 * access loads, and if it fails, so an add-on's screens stay hidden.
 */
export function useOrgPermissions(): {
  can: (permission: OrgPermissionKey) => boolean;
  canSomewhere: (permission: OrgPermissionKey) => boolean;
  hasAddOn: (addOn: OrgAddOnKey) => boolean;
  isReady: boolean;
} {
  const { data: account } = useAccount();
  const orgId = typeof account?.org_id === 'string' ? account.org_id : '';
  const query = useQuery({
    queryKey: queryKeys.orgAccess(orgId),
    queryFn: () => getMyOrgAccess(orgId),
    enabled: Boolean(orgId),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const permissions = query.data?.permissions;
  const can = useCallback(
    (permission: OrgPermissionKey) => Boolean(permissions?.includes(permission)),
    [permissions],
  );
  const access = query.data;
  const canSomewhere = useCallback(
    (permission: OrgPermissionKey) =>
      Boolean(access && openingPermissions(access).includes(permission)),
    [access],
  );
  const hasAddOn = useCallback(
    (addOn: OrgAddOnKey) => orgHasAddOn(access ?? null, addOn),
    [access],
  );
  return {
    can,
    canSomewhere,
    hasAddOn,
    isReady: Boolean(orgId) && !query.isPending,
  };
}
