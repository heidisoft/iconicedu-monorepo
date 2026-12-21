import type {
  StaffAssignmentTarget,
  StaffAssignmentsResponse,
  StaffAssignmentsSavePayload,
  StaffCandidateVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

/** Who looks after a family or classroom (apps/api `staff-assignments`). */
export const staffAssignmentsApi = {
  get: (api: ApiClient, orgId: string, target: StaffAssignmentTarget) =>
    api.get<StaffAssignmentsResponse>(
      '/staff-assignments',
      { orgId, ...target },
      { cache: 'no-store' },
    ),
  candidates: (api: ApiClient, orgId: string) =>
    api.get<StaffCandidateVM[]>(
      '/staff-assignments/candidates',
      { orgId },
      { cache: 'no-store' },
    ),
  save: (api: ApiClient, payload: StaffAssignmentsSavePayload) =>
    api.put<StaffAssignmentsResponse>('/staff-assignments', payload),
};
