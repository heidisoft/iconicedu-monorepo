import type {
  AdminFamilyChangeResult,
  AdminFamilyRenamePayload,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const familyPath = (orgId: string, familyId: string) =>
  `/admin/users/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}`;

/** A family's life cycle (ADR-040 §1): rename, archive and restore. */
export const adminFamiliesApi = {
  rename: (api: ApiClient, orgId: string, familyId: string, displayName: string) =>
    api.patch<AdminFamilyChangeResult>(familyPath(orgId, familyId), {
      displayName,
    } satisfies AdminFamilyRenamePayload),
  archive: (api: ApiClient, orgId: string, familyId: string) =>
    api.post<AdminFamilyChangeResult>(`${familyPath(orgId, familyId)}/archive`, {}),
  restore: (api: ApiClient, orgId: string, familyId: string) =>
    api.post<AdminFamilyChangeResult>(`${familyPath(orgId, familyId)}/restore`, {}),
};
