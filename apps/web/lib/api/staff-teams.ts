import type {
  ClassroomStaffTeamVM,
  ClassroomTeamsSavePayload,
  SupportCategoryRouteVM,
  SupportRoutingSavePayload,
  NewFamilyTeamSavePayload,
  StaffTeamSavePayload,
  StaffTeamVM,
  StaffTeamsResponse,
  TutorTeamsResponse,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

/**
 * Named groups of staff that look after classrooms, families and tutors, and the team
 * each support category goes to (apps/api `staff-teams`, ADR-036).
 */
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
  /** A family's home teams, from its Staff dialog (ADR-036 §13). */
  saveFamilyTeams: (
    api: ApiClient,
    familyId: string,
    payload: ClassroomTeamsSavePayload,
  ) => api.put<ClassroomStaffTeamVM[]>(`/staff-teams/families/${familyId}`, payload),
  /** A tutor's home teams and the teams they could have (§13). */
  tutorTeams: (api: ApiClient, orgId: string, tutorProfileId: string) =>
    api.get<TutorTeamsResponse>(
      `/staff-teams/tutors/${tutorProfileId}?orgId=${encodeURIComponent(orgId)}`,
    ),
  saveTutorTeams: (
    api: ApiClient,
    tutorProfileId: string,
    payload: ClassroomTeamsSavePayload,
  ) => api.put<ClassroomStaffTeamVM[]>(`/staff-teams/tutors/${tutorProfileId}`, payload),
  /** The team new tutors join (§13); returns the saved choice. */
  saveNewTutorTeam: (api: ApiClient, payload: NewFamilyTeamSavePayload) =>
    api.put<{ teamId: string | null }>('/staff-teams/new-tutors', payload),
  saveClassroomTeams: (
    api: ApiClient,
    learningSpaceId: string,
    payload: ClassroomTeamsSavePayload,
  ) =>
    api.put<ClassroomStaffTeamVM[]>(
      `/staff-teams/classrooms/${learningSpaceId}`,
      payload,
    ),
  saveRouting: (api: ApiClient, payload: SupportRoutingSavePayload) =>
    api.put<SupportCategoryRouteVM[]>('/staff-teams/routing', payload),
  /** The team new families join (ADR-036 §11); returns the saved choice. */
  saveNewFamilyTeam: (api: ApiClient, payload: NewFamilyTeamSavePayload) =>
    api.put<{ teamId: string | null }>('/staff-teams/new-families', payload),
  archive: (api: ApiClient, orgId: string, teamId: string) =>
    api.delete<{ archived: true }>(
      `/staff-teams/${teamId}?orgId=${encodeURIComponent(orgId)}`,
    ),
};
