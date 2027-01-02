import type {
  AdminConfirmSessionCompletionInput,
  AdminDisputeSessionCompletionInput,
  AdminUndoSessionCompletionInput,
  RecordSessionAttendancePayload,
  RecordSessionAttendanceResultVM,
  SessionAttendanceBillingVM,
  UndoSessionAttendancePayload,
} from '@iconicedu/shared-types';
import { apiGet, apiPost } from '@/lib/api/http-client';

// What staff do about finished sessions, for people with `classrooms.attendance`
// (same endpoints as web's Completed sessions page).

/** Who is billed for the last three months' sessions, and what staff recorded. */
export function fetchSessionAttendanceBilling(orgId: string) {
  return apiGet<SessionAttendanceBillingVM>(`/booking/${orgId}/admin/attendance/billing`);
}

export function recordSessionAttendance(
  orgId: string,
  input: RecordSessionAttendancePayload,
) {
  return apiPost<RecordSessionAttendanceResultVM>(
    `/booking/${orgId}/admin/attendance`,
    input,
  );
}

export function undoSessionAttendance(orgId: string, decisionId: string) {
  const body: UndoSessionAttendancePayload = { decisionId };
  return apiPost<unknown>(`/booking/${orgId}/admin/attendance/undo`, body);
}

/** Settles every open answer for a session as confirmed, for its full length. */
export function confirmSessionForEveryone(input: AdminConfirmSessionCompletionInput) {
  return apiPost<{ success: true }>(
    '/session-completions/admin/confirm-occurrence',
    input,
  );
}

export function undoSessionConfirmation(input: AdminUndoSessionCompletionInput) {
  return apiPost<{ success: true }>('/session-completions/admin/undo-occurrence', input);
}

/** Puts a session on hold until staff settle it. */
export function reportSessionProblem(input: AdminDisputeSessionCompletionInput) {
  return apiPost<{ success: true }>(
    '/session-completions/admin/dispute-occurrence',
    input,
  );
}
