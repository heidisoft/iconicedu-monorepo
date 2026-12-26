import type {
  AdminFamilyChangeResult,
  AdminFamilyDetailVM,
  AdminFamilyRenamePayload,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const familyPath = (orgId: string, familyId: string) =>
  `/admin/users/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}`;

/** A family's page and life cycle (ADR-040 §1): read, rename, archive and restore. */
export const adminFamiliesApi = {
  get: (api: ApiClient, orgId: string, familyId: string) =>
    api.get<AdminFamilyDetailVM>(familyPath(orgId, familyId), {}, { cache: 'no-store' }),
  rename: (api: ApiClient, orgId: string, familyId: string, displayName: string) =>
    api.patch<AdminFamilyChangeResult>(familyPath(orgId, familyId), {
      displayName,
    } satisfies AdminFamilyRenamePayload),
  archive: (api: ApiClient, orgId: string, familyId: string) =>
    api.post<AdminFamilyChangeResult>(`${familyPath(orgId, familyId)}/archive`, {}),
  restore: (api: ApiClient, orgId: string, familyId: string) =>
    api.post<AdminFamilyChangeResult>(`${familyPath(orgId, familyId)}/restore`, {}),
};
