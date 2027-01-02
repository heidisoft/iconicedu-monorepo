import type {
  AcceptLessonProposalPayload,
  AcceptLessonProposalResultVM,
  CreateLessonProposalPayload,
  FamilyLessonProposalVM,
  FamilyLessonProposalsVM,
  LessonProposalOptionsVM,
  LessonProposalVM,
  TutorLessonProposalsVM,
} from '@iconicedu/shared-types';
import { apiGet, apiPost } from './http-client';

const tutor = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/tutor/lesson-proposals`;
const family = (orgId: string, familyId: string) =>
  `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/lesson-proposals`;

/** Extra lessons a tutor proposes (apps/api `lesson-proposals`, ADR-032 Phase 4). */
export const fetchTutorLessonProposals = (orgId: string) =>
  apiGet<TutorLessonProposalsVM>(tutor(orgId));
export const fetchLessonProposalOptions = (orgId: string, enrollmentId: string) =>
  apiGet<LessonProposalOptionsVM>(
    `${tutor(orgId)}/enrollments/${encodeURIComponent(enrollmentId)}/options`,
  );
export const proposeLessons = (
  orgId: string,
  enrollmentId: string,
  input: CreateLessonProposalPayload,
) =>
  apiPost<LessonProposalVM>(
    `${tutor(orgId)}/enrollments/${encodeURIComponent(enrollmentId)}`,
    input,
  );
export const withdrawLessonProposal = (orgId: string, proposalId: string) =>
  apiPost<LessonProposalVM>(
    `${tutor(orgId)}/${encodeURIComponent(proposalId)}/withdraw`,
    {},
  );

export const fetchFamilyLessonProposals = (orgId: string, familyId: string) =>
  apiGet<FamilyLessonProposalsVM>(family(orgId, familyId));
export const acceptLessonProposal = (
  orgId: string,
  familyId: string,
  proposalId: string,
  input: AcceptLessonProposalPayload,
) =>
  apiPost<AcceptLessonProposalResultVM>(
    `${family(orgId, familyId)}/${encodeURIComponent(proposalId)}/accept`,
    input,
  );
export const declineLessonProposal = (
  orgId: string,
  familyId: string,
  proposalId: string,
  reason?: string,
) =>
  apiPost<FamilyLessonProposalVM>(
    `${family(orgId, familyId)}/${encodeURIComponent(proposalId)}/decline`,
    reason ? { reason } : {},
  );
