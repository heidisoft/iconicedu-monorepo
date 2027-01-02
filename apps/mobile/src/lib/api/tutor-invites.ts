import type { MyTutorInviteVM } from '@iconicedu/shared-types';
import { apiDelete, apiGet, apiPost } from './http-client';

const path = (orgId: string) => `/booking/${encodeURIComponent(orgId)}/tutor/invite`;

/** The tutor's own invitation link (apps/api `tutor-invites`, ADR-032 Phase 3). */
export const fetchMyTutorInvite = (orgId: string) => apiGet<MyTutorInviteVM>(path(orgId));
/** Creates the tutor's link, replacing any link they had. */
export const issueMyTutorInvite = (orgId: string) =>
  apiPost<MyTutorInviteVM>(path(orgId), {});
export const revokeMyTutorInvite = (orgId: string) =>
  apiDelete<MyTutorInviteVM>(path(orgId));
