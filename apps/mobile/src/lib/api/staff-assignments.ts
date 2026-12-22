import type {
  FamilyContactsResponse,
  FamilyQuestionPayload,
  FamilyQuestionResponse,
  MyAssignedWorkVM,
  StaffAwayPayload,
  StaffAwayPeriodVM,
} from '@iconicedu/shared-types';
import { apiDelete, apiGet, apiPost } from '@/lib/api/http-client';

/** What the signed-in staff member looks after; the API refuses everyone else (403). */
export function fetchMyAssignedWork(orgId: string) {
  return apiGet<MyAssignedWorkVM>('/staff-assignments/mine', { orgId });
}

/** For a parent: who looks after their family and their children's classrooms. */
export function fetchMyContacts(orgId: string) {
  return apiGet<FamilyContactsResponse>('/staff-assignments/my-contacts', { orgId });
}

/** For a parent: a question for their family's staff, sent through support. */
export function askFamilyQuestion(payload: FamilyQuestionPayload) {
  return apiPost<FamilyQuestionResponse>('/staff-assignments/my-contacts/ask', payload);
}

/** Both return the days away that aren't over. */
export function addMyTimeAway(payload: Omit<StaffAwayPayload, 'accountId'>) {
  return apiPost<StaffAwayPeriodVM[]>('/staff-assignments/away', payload);
}
export function removeMyTimeAway(orgId: string, id: string) {
  return apiDelete<StaffAwayPeriodVM[]>(
    `/staff-assignments/away/${encodeURIComponent(id)}?orgId=${encodeURIComponent(orgId)}`,
  );
}
