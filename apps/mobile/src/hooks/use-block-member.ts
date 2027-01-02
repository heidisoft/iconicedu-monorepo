import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import { blockMember } from '@/lib/api/community';

export type BlockMemberHandler = (blockedProfileId: string) => Promise<void>;

/** Blocks someone as the current profile; undefined for students and while it is off. */
export function useBlockMember(): BlockMemberHandler | undefined {
  const queryClient = useQueryClient();
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = account?.org_id ?? '';
  const me = profile as { id?: string; kind?: string } | null | undefined;
  const profileId = me?.id ?? '';
  const block = useCallback<BlockMemberHandler>(
    async (blockedProfileId) => {
      await blockMember({ orgId, profileId }, blockedProfileId);
      // Their posts are no longer returned, and a direct message closes.
      await queryClient.invalidateQueries();
    },
    [orgId, profileId, queryClient],
  );
  return orgId && profileId && me?.kind !== 'child' ? block : undefined;
}
