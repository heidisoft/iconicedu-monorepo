import type {
  MySupportRequestVM,
  SupportQueueResponse,
  SupportQueueView,
  SupportRequestDetailVM,
  SupportRequestUpdatePayload,
} from '@iconicedu/shared-types';
import { apiGet, apiPatch, apiPost } from '@/lib/api/http-client';

/** The staff queue; the API refuses people without `support.answer` (403). */
export function fetchSupportQueue(
  orgId: string,
  view: SupportQueueView,
  /** Only this family's requests. */
  familyId?: string,
) {
  return apiGet<SupportQueueResponse>('/support/requests', {
    orgId,
    view,
    ...(familyId ? { familyId } : {}),
  });
}

export function updateSupportRequest(
  requestId: string,
  changes: Omit<SupportRequestUpdatePayload, 'orgId'> & { orgId: string },
) {
  return apiPatch<SupportRequestDetailVM>(
    `/support/requests/${encodeURIComponent(requestId)}`,
    changes,
  );
}

/** The person's own requests. */
export function fetchMySupportRequests(orgId: string, profileId: string) {
  return apiGet<MySupportRequestVM[]>('/support/my-requests', { orgId, profileId });
}

/** "Still need help". */
export function reopenMySupportRequest(
  orgId: string,
  profileId: string,
  requestId: string,
) {
  return apiPost<MySupportRequestVM[]>(
    `/support/my-requests/${encodeURIComponent(requestId)}/reopen`,
    { orgId, profileId },
  );
}
