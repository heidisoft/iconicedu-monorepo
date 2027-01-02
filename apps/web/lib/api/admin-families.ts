import type {
  AdminFamilyAddPeoplePayload,
  AdminFamilyChangeResult,
  AdminFamilyDetailVM,
  AdminFamilyLinkPayload,
  AdminFamilyPeopleResult,
  AdminFamilyPersonUpdatePayload,
  AdminFamilyRenamePayload,
  AdminUserDirectoryResponse,
  FamilyPersonRole,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const familyPath = (orgId: string, familyId: string) =>
  `/admin/users/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}`;

const personPath = (orgId: string, familyId: string, accountId: string) =>
  `${familyPath(orgId, familyId)}/people/${encodeURIComponent(accountId)}`;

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
  /** Changes a family member's details (ADR-042 §8). */
  updatePerson: (
    api: ApiClient,
    orgId: string,
    familyId: string,
    accountId: string,
    details: AdminFamilyPersonUpdatePayload,
  ) =>
    api.patch<AdminFamilyPeopleResult>(personPath(orgId, familyId, accountId), details),
  addPeople: (
    api: ApiClient,
    orgId: string,
    familyId: string,
    people: AdminFamilyAddPeoplePayload,
  ) => api.post<AdminFamilyPeopleResult>(`${familyPath(orgId, familyId)}/people`, people),
  removePerson: (api: ApiClient, orgId: string, familyId: string, accountId: string) =>
    api.delete<AdminFamilyPeopleResult>(personPath(orgId, familyId, accountId)),
  setRelation: (
    api: ApiClient,
    orgId: string,
    familyId: string,
    link: AdminFamilyLinkPayload,
  ) => api.put<AdminFamilyPeopleResult>(`${familyPath(orgId, familyId)}/links`, link),
  /** Guardians or children by name or email, to add to a family. */
  searchPeople: (api: ApiClient, orgId: string, role: FamilyPersonRole, search: string) =>
    api.get<AdminUserDirectoryResponse>(
      `/admin/users/${encodeURIComponent(orgId)}/directory`,
      { page: '1', pageSize: '20', role, search, status: 'all' },
      { cache: 'no-store' },
    ),
};
