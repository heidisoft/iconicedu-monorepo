import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageRowsVM, ThreadRowsVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * Messages with their payloads, reactions and the profile's saves, from apps/api: a
 * channel's (all, or a page of `limit` older than `before`), some by id, or a thread's.
 */
export function getMessageRows(
  supabase: SupabaseClient,
  orgId: string,
  input: {
    channelId?: string;
    limit?: number;
    before?: string | null;
    messageIds?: string[];
    threadId?: string;
    parentMessageId?: string | null;
    profileId?: string;
  },
): Promise<MessageRowsVM> {
  return createApiClient(supabase).get<MessageRowsVM>(
    '/messages/rows',
    {
      orgId,
      channelId: input.channelId,
      limit: input.limit === undefined ? undefined : String(input.limit),
      before: input.before ?? undefined,
      messageIds: input.messageIds?.join(','),
      threadId: input.threadId,
      parentMessageId: input.parentMessageId ?? undefined,
      profileId: input.profileId,
    },
    { cache: 'no-store' },
  );
}

/** Threads with their participants: a channel's, or one by id. */
export function getThreadRows(
  supabase: SupabaseClient,
  orgId: string,
  input: { channelId?: string; threadId?: string },
): Promise<ThreadRowsVM> {
  return createApiClient(supabase).get<ThreadRowsVM>(
    '/messages/thread-rows',
    { orgId, channelId: input.channelId, threadId: input.threadId },
    { cache: 'no-store' },
  );
}
