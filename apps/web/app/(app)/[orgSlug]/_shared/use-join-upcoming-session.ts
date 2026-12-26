'use client';

import { useCallback, useMemo } from 'react';
import type { LiveSessionJoinLinkVM } from '@iconicedu/shared-types';

import { useLiveSessionNavigation } from '@iconicedu/web/components/live-sessions/use-live-session-navigation';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { joinOrExplainPayment } from '@iconicedu/web/lib/live-sessions/join-payment-needed';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * Joins a session listed on Home. `externalJoinTarget` and `closeExternalJoinDialog`
 * feed the ready-to-join dialog the caller renders.
 */
export function useJoinUpcomingSession({
  orgId,
  profileId,
}: {
  orgId: string;
  profileId?: string;
}) {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const { externalJoinTarget, closeExternalJoinDialog, handleResolvedJoinHref } =
    useLiveSessionNavigation();

  const joinSession = useCallback(
    async (item: { channelId?: string | null; joinHref: string }) => {
      if (!item.channelId) {
        handleResolvedJoinHref(item.joinHref);
        return;
      }
      if (!profileId) throw new Error('Current user is required');

      const payload = await joinOrExplainPayment(() =>
        createApiClient(supabase).post<LiveSessionJoinLinkVM>(
          `/channels/${item.channelId}/live-sessions/join`,
          { orgId, profileId },
        ),
      );
      if (!payload) return;
      handleResolvedJoinHref(payload.joinPath, payload.provider, payload.passcode);
    },
    [handleResolvedJoinHref, orgId, profileId, supabase],
  );

  return { joinSession, externalJoinTarget, closeExternalJoinDialog };
}
