import type { MyTutorInviteVM, StaffTutorInviteVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const mine = (orgId: string) => `/booking/${encodeURIComponent(orgId)}/tutor/invite`;
const staff = (orgId: string, tutorProfileId: string) =>
  `/booking/${encodeURIComponent(orgId)}/admin/tutors/${encodeURIComponent(tutorProfileId)}/invite`;

/** A tutor's own invitation link (apps/api `tutor-invites`, ADR-032 Phase 3). */
export const tutorInvitesApi = {
  mine: (api: ApiClient, orgId: string) =>
    api.get<MyTutorInviteVM>(mine(orgId), undefined, { cache: 'no-store' }),
  /** Creates the tutor's link, replacing any link they had. */
  issue: (api: ApiClient, orgId: string) => api.post<MyTutorInviteVM>(mine(orgId), {}),
  revoke: (api: ApiClient, orgId: string) => api.delete<MyTutorInviteVM>(mine(orgId)),
  forStaff: (api: ApiClient, orgId: string, tutorProfileId: string) =>
    api.get<StaffTutorInviteVM>(staff(orgId, tutorProfileId), undefined, {
      cache: 'no-store',
    }),
  revokeForStaff: (api: ApiClient, orgId: string, tutorProfileId: string) =>
    api.delete<StaffTutorInviteVM>(staff(orgId, tutorProfileId)),
};
