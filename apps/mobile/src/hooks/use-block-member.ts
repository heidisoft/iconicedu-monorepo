import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount } from '@/hooks/use-account';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { useProfile } from '@/hooks/use-profile';
import { blockMember } from '@/lib/api/community';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';

export type BlockMemberHandler = (blockedProfileId: string) => Promise<void>;

/** Blocks someone as the current profile; undefined for students and while it is off. */
export function useBlockMember(): BlockMemberHandler | undefined {
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableCommunityChannels);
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
  return enabled && orgId && profileId && me?.kind !== 'child' ? block : undefined;
}
