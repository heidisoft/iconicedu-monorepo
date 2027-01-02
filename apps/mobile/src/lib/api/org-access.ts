import type { OrgAccessVM } from '@iconicedu/shared-types';
import { apiGet } from '@/lib/api/http-client';

/**
 * The signed-in person's roles and permissions in an org. Members without an admin
 * role get an empty permission list. apps/api checks every action again.
 */
export function getMyOrgAccess(orgId: string) {
  return apiGet<OrgAccessVM>(`/org-access/${encodeURIComponent(orgId)}/me`);
}
