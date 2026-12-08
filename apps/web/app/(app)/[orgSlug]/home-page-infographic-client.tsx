'use client';

import type { LiveSessionJoinLinkVM } from '@iconicedu/shared-types';

import { useCallback, useMemo, type ComponentProps } from 'react';
import { DashboardHomeInfographicSection } from '@iconicedu/ui-web';
import type { DashboardUpcomingSessionListItem } from '@iconicedu/ui-web/components/dashboard/dashboard-home-infographic-section';
import { ExternalLiveSessionJoinDialog } from '@iconicedu/ui-web/components/messages/external-live-session-join-dialog';
import { useLiveSessionNavigation } from '@iconicedu/web/components/live-sessions/use-live-session-navigation';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { joinOrExplainPayment } from '@iconicedu/web/lib/live-sessions/join-payment-needed';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type HomePageInfographicClientProps = ComponentProps<
  typeof DashboardHomeInfographicSection
> & {
  orgId: string;
  currentUserId?: string;
};

export function HomePageInfographicClient({
  orgId,
  currentUserId,
  ...props
}: HomePageInfographicClientProps) {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const { externalJoinTarget, closeExternalJoinDialog, handleResolvedJoinHref } =
    useLiveSessionNavigation();

  const handleJoinSession = useCallback(
    async (item: DashboardUpcomingSessionListItem) => {
      if (!item.channelId) {
        handleResolvedJoinHref(item.joinHref);

        return;
      }

      if (!currentUserId) {
        throw new Error('Current user is required');
      }

      const payload = await joinOrExplainPayment(() =>
        createApiClient(supabase).post<LiveSessionJoinLinkVM>(
          `/channels/${item.channelId}/live-sessions/join`,
          {
            orgId,
            profileId: currentUserId,
          },
        ),
      );
      if (!payload) return;

      handleResolvedJoinHref(payload.joinPath, payload.provider, payload.passcode);
    },
    [currentUserId, handleResolvedJoinHref, orgId, supabase],
  );

  return (
    <>
      <DashboardHomeInfographicSection {...props} onJoinSession={handleJoinSession} />
      <ExternalLiveSessionJoinDialog
        target={externalJoinTarget}
        onOpenChange={(open) => {
          if (!open) {
            closeExternalJoinDialog();
          }
        }}
      />
    </>
  );
}
