import type { MyAssignedWorkVM } from '@iconicedu/shared-types';
import { apiGet } from '@/lib/api/http-client';

/** What the signed-in staff member looks after; the API refuses everyone else (403). */
export function fetchMyAssignedWork(orgId: string) {
  return apiGet<MyAssignedWorkVM>('/staff-assignments/mine', { orgId });
}
