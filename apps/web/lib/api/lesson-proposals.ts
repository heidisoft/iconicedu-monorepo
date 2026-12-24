import type {
  CreateLessonProposalPayload,
  LessonProposalOptionsVM,
  LessonProposalVM,
  StaffLessonProposalsVM,
  TutorLessonProposalsVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const tutor = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/tutor/lesson-proposals`;
const staff = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/admin/lesson-proposals`;

/** Extra lessons a tutor proposes (apps/api `lesson-proposals`, ADR-032 Phase 4). */
export const lessonProposalsApi = {
  tutorList: (api: ApiClient, orgId: string) =>
    api.get<TutorLessonProposalsVM>(tutor(orgId), undefined, { cache: 'no-store' }),
  options: (api: ApiClient, orgId: string, enrollmentId: string) =>
    api.get<LessonProposalOptionsVM>(
      `${tutor(orgId)}/enrollments/${encodeURIComponent(enrollmentId)}/options`,
      undefined,
      { cache: 'no-store' },
    ),
  propose: (
    api: ApiClient,
    orgId: string,
    enrollmentId: string,
    input: CreateLessonProposalPayload,
  ) =>
    api.post<LessonProposalVM>(
      `${tutor(orgId)}/enrollments/${encodeURIComponent(enrollmentId)}`,
      input,
    ),
  withdraw: (api: ApiClient, orgId: string, proposalId: string) =>
    api.post<LessonProposalVM>(
      `${tutor(orgId)}/${encodeURIComponent(proposalId)}/withdraw`,
      {},
    ),
  staffList: (api: ApiClient, orgId: string) =>
    api.get<StaffLessonProposalsVM>(staff(orgId), undefined, { cache: 'no-store' }),
  approve: (api: ApiClient, orgId: string, proposalId: string) =>
    api.post<LessonProposalVM>(
      `${staff(orgId)}/${encodeURIComponent(proposalId)}/approve`,
      {},
    ),
  staffDecline: (api: ApiClient, orgId: string, proposalId: string, reason: string) =>
    api.post<LessonProposalVM>(
      `${staff(orgId)}/${encodeURIComponent(proposalId)}/decline`,
      { reason },
    ),
};
