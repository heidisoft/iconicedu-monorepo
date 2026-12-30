import { InternalServerErrorException } from '@nestjs/common';
import { supportRequestsOpenTo } from '@iconicedu/api/lib/auth/team-access';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** Ids go in the URL, so they are asked for a few at a time. */
const IDS_AT_ONCE = 100;

type Tracked = {
  message_id: string;
  request: { id: string; category: string };
};

/**
 * Which of these support messages an auditor may read. `messages.audit` opens ordinary
 * questions; a confidential one, or one in a topic kept to a team, stays with the people
 * who may answer it, by the rule the database applies to everyone else. A message with no
 * request can't be judged, so it is left out, as it is for them.
 */
export async function readableByAuditor(
  supabase: SupabaseServiceClient,
  orgId: string,
  authUserId: string,
  messageIds: readonly string[],
): Promise<Set<string>> {
  if (!messageIds.length) return new Set();
  const chunks: string[][] = [];
  for (let from = 0; from < messageIds.length; from += IDS_AT_ONCE)
    chunks.push(messageIds.slice(from, from + IDS_AT_ONCE));
  const [kept, ...found] = await Promise.all([
    supabase
      .from('support_category_teams')
      .select('category')
      .eq('org_id', orgId)
      .eq('kept_to_team', true)
      .returns<Array<{ category: string }>>(),
    ...chunks.map((ids) =>
      supabase
        .from('support_request_messages')
        .select('message_id, request:support_requests!inner(id, category)')
        .eq('org_id', orgId)
        .in('message_id', ids)
        .returns<Tracked[]>(),
    ),
  ]);
  const error = kept.error ?? found.find((result) => result.error)?.error;
  if (error) throw new InternalServerErrorException('Could not check support access');
  const tracked = found.flatMap((result) => result.data ?? []);
  const restricted = new Set([
    'confidential',
    ...(kept.data ?? []).map((row) => row.category),
  ]);
  const isRestricted = (row: Tracked) => restricted.has(row.request.category);
  const open = await supportRequestsOpenTo(authUserId, orgId, [
    ...new Set(tracked.filter(isRestricted).map((row) => row.request.id)),
  ]);
  return new Set(
    tracked
      .filter((row) => !isRestricted(row) || open.has(row.request.id))
      .map((row) => row.message_id),
  );
}
