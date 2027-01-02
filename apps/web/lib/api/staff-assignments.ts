import type {
  DefaultFamilyLeadPayload,
  DefaultFamilyLeadResponse,
  FamilyContactRulePayload,
  FamilyContactsResponse,
  FamilyQuestionPayload,
  FamilyQuestionResponse,
  MyAssignedWorkVM,
  StaffAssignedWorkVM,
  StaffAssignmentSummaryResponse,
  StaffAssignmentTarget,
  StaffAssignmentTargetKind,
  StaffAssignmentsResponse,
  StaffAssignmentsSavePayload,
  StaffAwayPayload,
  StaffAwayPeriodVM,
  StaffCandidateVM,
  StaffHandoverPayload,
  StaffHandoverResult,
  StaffHandoverVM,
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
  /** Who leads each family or classroom. */
  summary: (api: ApiClient, orgId: string, kind: StaffAssignmentTargetKind) =>
    api.get<StaffAssignmentSummaryResponse>(
      '/staff-assignments/summary',
      { orgId, kind },
      { cache: 'no-store' },
    ),
  mine: (api: ApiClient, orgId: string) =>
    api.get<MyAssignedWorkVM>(
      '/staff-assignments/mine',
      { orgId },
      { cache: 'no-store' },
    ),
  person: (api: ApiClient, orgId: string, accountId: string) =>
    api.get<StaffAssignedWorkVM>(
      '/staff-assignments/person',
      { orgId, accountId },
      { cache: 'no-store' },
    ),
  save: (api: ApiClient, payload: StaffAssignmentsSavePayload) =>
    api.put<StaffAssignmentsResponse>('/staff-assignments', payload),
  /** For a parent: who looks after their family and classrooms. */
  myContacts: (api: ApiClient, orgId: string) =>
    api.get<FamilyContactsResponse>(
      '/staff-assignments/my-contacts',
      { orgId },
      { cache: 'no-store' },
    ),
  /** For a parent: a question for their family's staff, sent through support. */
  ask: (api: ApiClient, payload: FamilyQuestionPayload) =>
    api.post<FamilyQuestionResponse>('/staff-assignments/my-contacts/ask', payload),
  setContactRule: (api: ApiClient, payload: FamilyContactRulePayload) =>
    api.put<{ rule: FamilyContactRulePayload['rule'] }>(
      '/staff-assignments/contact-rule',
      payload,
    ),
  /** Who leads families created from now on. */
  defaultLead: (api: ApiClient, orgId: string) =>
    api.get<DefaultFamilyLeadResponse>(
      '/staff-assignments/default-lead',
      { orgId },
      { cache: 'no-store' },
    ),
  setDefaultLead: (api: ApiClient, payload: DefaultFamilyLeadPayload) =>
    api.put<DefaultFamilyLeadResponse>('/staff-assignments/default-lead', payload),
  /** Both return the days away that aren't over. */
  addAway: (api: ApiClient, payload: StaffAwayPayload) =>
    api.post<StaffAwayPeriodVM[]>('/staff-assignments/away', payload),
  removeAway: (api: ApiClient, orgId: string, id: string) =>
    api.delete<StaffAwayPeriodVM[]>(
      `/staff-assignments/away/${encodeURIComponent(id)}?orgId=${encodeURIComponent(orgId)}`,
    ),
  handover: (api: ApiClient, orgId: string, accountId: string) =>
    api.get<StaffHandoverVM>(
      '/staff-assignments/handover',
      { orgId, accountId },
      { cache: 'no-store' },
    ),
  handOver: (api: ApiClient, payload: StaffHandoverPayload) =>
    api.post<StaffHandoverResult>('/staff-assignments/handover', payload),
};
