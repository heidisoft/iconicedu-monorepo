import type {
  AdminConfirmSessionCompletionInput,
  AdminCreateSessionCompletionInput,
  AdminDeleteSessionCompletionInput,
  AdminDisputeSessionCompletionInput,
  AdminOrgProfileOptionVM,
  AdminSessionCompletionVM,
  AdminUndoSessionCompletionInput,
  ChannelSessionCompletionVM,
  ConnectionVM,
  SessionCompletionVM,
} from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

export function listSessionCompletions(
  supabase: SupabaseClient,
  input: {
    orgId: string;
    profileId: string;
    cursor?: string | null;
    limit?: number;
  },
) {
  return createApiClient(supabase).get<ConnectionVM<SessionCompletionVM>>(
    '/session-completions',
    input,
  );
}

export function listAdminSessionCompletions(
  supabase: SupabaseClient,
  input: {
    orgId: string;
    completedSince?: string;
    completedUntil?: string;
    /** One class, whose months before the usual three can be read too. */
    learningSpaceId?: string;
  },
) {
  return createApiClient(supabase).get<AdminSessionCompletionVM[]>(
    '/session-completions/admin',
    input,
  );
}

export function listOrgRosterForAdmin(
  supabase: SupabaseClient,
  input: { orgId: string; kind: 'educator' | 'guardian' },
) {
  return createApiClient(supabase).get<AdminOrgProfileOptionVM[]>(
    '/session-completions/admin/roster',
    input,
  );
}

export function confirmSessionCompletionAsAdmin(
  supabase: SupabaseClient,
  input: AdminConfirmSessionCompletionInput,
) {
  return createApiClient(supabase).post<{ success: boolean; confirmedCount: number }>(
    '/session-completions/admin/confirm-occurrence',
    input,
  );
}

export function undoSessionCompletionAsAdmin(
  supabase: SupabaseClient,
  input: AdminUndoSessionCompletionInput,
) {
  return createApiClient(supabase).post<{ success: boolean; undoneCount: number }>(
    '/session-completions/admin/undo-occurrence',
    input,
  );
}

export function disputeSessionCompletionAsAdmin(
  supabase: SupabaseClient,
  input: AdminDisputeSessionCompletionInput,
) {
  return createApiClient(supabase).post<{ success: boolean; disputedCount: number }>(
    '/session-completions/admin/dispute-occurrence',
    input,
  );
}

export function deleteSessionCompletionAsAdmin(
  supabase: SupabaseClient,
  input: AdminDeleteSessionCompletionInput,
) {
  return createApiClient(supabase).post<{ success: boolean; deletedCount: number }>(
    '/session-completions/admin/delete-submission',
    input,
  );
}

export function createSessionCompletionAsAdmin(
  supabase: SupabaseClient,
  input: AdminCreateSessionCompletionInput,
) {
  return createApiClient(supabase).post<{
    success: boolean;
    createdCount: number;
    skippedCount: number;
  }>('/session-completions/admin/create-manual', input);
}

export function getSessionCompletionSummary(
  supabase: SupabaseClient,
  input: {
    orgId: string;
    profileId: string;
    completedSince?: string;
    completedUntil?: string;
  },
) {
  return createApiClient(supabase).get<{ completed: number; pending: number }>(
    '/session-completions/summary',
    input,
  );
}

export function getOrgSessionCompletionSummary(
  supabase: SupabaseClient,
  input: {
    orgId: string;
    completedSince?: string;
    completedUntil?: string;
  },
) {
  return createApiClient(supabase).get<{ completed: number; pending: number }>(
    '/session-completions/org-summary',
    input,
  );
}

export function listChannelSessionCompletions(
  supabase: SupabaseClient,
  input: { orgId: string; channelId: string },
) {
  return createApiClient(supabase).get<{
    completions: ChannelSessionCompletionVM[];
    disputed: ChannelSessionCompletionVM[];
  }>('/session-completions/channel-states', input);
}
