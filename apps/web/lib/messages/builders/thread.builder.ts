import type { SupabaseClient } from '@supabase/supabase-js';
import type { ThreadVM, UserProfileVM } from '@iconicedu/shared-types';
import { groupBy } from '@iconicedu/utils';

import { getChannelReadStates } from '@iconicedu/web/lib/api/channel-rows';
import { getThreadRows } from '@iconicedu/web/lib/api/message-rows';
import { buildUserProfilesByIds } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import { mapThreadRowToVM } from '@iconicedu/web/lib/messages/mappers/thread.mapper';

type ThreadBuildOptions = {
  accountId?: string;
};

/** The account's thread read states, from apps/api. */
async function threadReadStates(
  supabase: SupabaseClient,
  orgId: string,
  accountId: string | undefined,
) {
  if (!accountId) return { data: [] };
  const { threads } = await getChannelReadStates(supabase, orgId, [accountId]);
  return { data: threads };
}

export async function buildThreadsByChannelId(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  options: ThreadBuildOptions = {},
): Promise<ThreadVM[]> {
  const [{ threads: threadRows, participants: participantRows }, readStateResponse] =
    await Promise.all([
      getThreadRows(supabase, orgId, { channelId }),
      threadReadStates(supabase, orgId, options.accountId),
    ]);
  if (!threadRows.length) {
    return [];
  }

  const participantsByThread = groupBy(participantRows, (row) => row.thread_id);
  const readStateByThread = new Map(
    (readStateResponse.data ?? []).map((row) => [row.thread_id, row]),
  );

  const profileIds = new Set<string>();
  participantRows.forEach((row) => profileIds.add(row.profile_id));

  const profilesById = await resolveProfilesById(supabase, orgId, Array.from(profileIds));

  return threadRows.map((row) => {
    const readState = readStateByThread.get(row.id);
    const participants = (participantsByThread.get(row.id) ?? [])
      .map((participant) => profilesById.get(participant.profile_id))
      .filter((profile): profile is UserProfileVM => Boolean(profile));
    return mapThreadRowToVM(row, {
      participants,
      readState,
    });
  });
}

export async function buildThreadById(
  supabase: SupabaseClient,
  orgId: string,
  threadId: string,
  options: ThreadBuildOptions = {},
): Promise<ThreadVM | null> {
  const { threads, participants: participantRows } = await getThreadRows(
    supabase,
    orgId,
    { threadId },
  );
  const threadRow = threads[0] ?? null;
  if (!threadRow) {
    return null;
  }

  const readStateResponse = await threadReadStates(supabase, orgId, options.accountId);

  const participants = participantRows.map((row) => row.profile_id).filter(Boolean);
  const profilesById = await resolveProfilesById(supabase, orgId, participants);
  const participantVMs = participantRows
    .map((row) => profilesById.get(row.profile_id))
    .filter((profile): profile is UserProfileVM => Boolean(profile));

  const readStateRow =
    (readStateResponse.data ?? []).find((row) => row.thread_id === threadId) ?? null;

  return mapThreadRowToVM(threadRow, {
    participants: participantVMs,
    readState: readStateRow,
  });
}

async function resolveProfilesById(
  supabase: SupabaseClient,
  orgId: string,
  profileIds: string[],
): Promise<Map<string, UserProfileVM>> {
  return buildUserProfilesByIds(supabase, orgId, profileIds);
}
