import type {
  StaffTeamSavePayload,
  StaffTeamVM,
  StaffTeamsResponse,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

/** Named groups of staff that look after classrooms (apps/api `staff-teams`, ADR-036). */
export const staffTeamsApi = {
  list: (api: ApiClient, orgId: string) =>
    api.get<StaffTeamsResponse>('/staff-teams', { orgId }, { cache: 'no-store' }),
  create: (api: ApiClient, payload: Omit<StaffTeamSavePayload, 'version'>) =>
    api.post<StaffTeamVM>('/staff-teams', payload),
  update: (
    api: ApiClient,
    teamId: string,
    payload: StaffTeamSavePayload & { version: string },
  ) => api.put<StaffTeamVM>(`/staff-teams/${teamId}`, payload),
  archive: (api: ApiClient, orgId: string, teamId: string) =>
    api.delete<{ archived: true }>(
      `/staff-teams/${teamId}?orgId=${encodeURIComponent(orgId)}`,
    ),
};
