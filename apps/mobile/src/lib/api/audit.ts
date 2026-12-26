import type {
  AuditEventsPageVM,
  AuditHistoryTarget,
  SignInActivityVMResponse,
} from '@iconicedu/shared-types';
import { apiGet } from '@/lib/api/http-client';

/**
 * Your activity (ADR-031): what you did, and what was done to you, your children or
 * your family. Pass the last page's `nextCursor` as `before` for older events.
 */
export function fetchMyActivity(orgId: string, before?: string | null) {
  return apiGet<AuditEventsPageVM>(`/audit/${encodeURIComponent(orgId)}/me`, { before });
}

/** Your recent sign-ins, from Supabase Auth. */
export function fetchMySignIns(orgId: string) {
  return apiGet<SignInActivityVMResponse>(
    `/audit/${encodeURIComponent(orgId)}/me/sign-ins`,
  );
}

/** A family's or classroom's History, within what the reader's permissions cover. */
export function fetchRecordHistory(
  orgId: string,
  target: AuditHistoryTarget,
  id: string,
  before?: string | null,
) {
  return apiGet<AuditEventsPageVM>(
    `/audit/${encodeURIComponent(orgId)}/history/${target}/${encodeURIComponent(id)}`,
    { before },
  );
}
