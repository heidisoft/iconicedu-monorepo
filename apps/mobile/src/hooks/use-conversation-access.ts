import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canTakePart, type ConversationAccessVM } from '@iconicedu/shared-types';
import { fetchConversationAccess, joinConversation } from '@/lib/api/queries';
import { queryKeys } from '@/lib/api/query-keys';

type Target = { orgId: string; channelId: string; profileId: string };

/**
 * What the person may do in a conversation, decided by the API (ADR-028 §3). Until it
 * answers, ordinary controls stay as they are, since the API refuses what isn't
 * allowed; moderating and pinning wait for the answer.
 */
export function useConversationAccess({ orgId, channelId, profileId }: Target): {
  access: ConversationAccessVM | null;
  /** Watching without taking part. */
  isReadOnly: boolean;
  canPost: boolean;
  canReply: boolean;
  canReact: boolean;
  canPin: boolean;
  canModerate: boolean;
  join: (agreedToRules?: boolean) => Promise<void>;
} {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.conversationAccess(channelId, profileId),
    queryFn: () => fetchConversationAccess(orgId, channelId, profileId),
    enabled: Boolean(orgId && channelId && profileId),
    staleTime: 60_000,
  });
  const access = query.data ?? null;

  const join = useCallback(
    async (agreedToRules = false) => {
      await joinConversation(orgId, channelId, profileId, agreedToRules);
      // Joining opens the messages, the member list and the composer.
      await queryClient.invalidateQueries();
    },
    [channelId, orgId, profileId, queryClient],
  );

  return {
    access,
    isReadOnly: access ? !canTakePart(access) : false,
    canPost: access?.canPost ?? true,
    canReply: access?.canReply ?? true,
    canReact: access?.canReact ?? true,
    canPin: access?.canPin ?? false,
    canModerate: access?.canModerate ?? false,
    join,
  };
}
