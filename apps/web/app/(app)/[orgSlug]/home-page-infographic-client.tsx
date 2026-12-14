'use client';

import type { ComponentProps } from 'react';
import { DashboardHomeInfographicSection } from '@iconicedu/ui-web';
import { ExternalLiveSessionJoinDialog } from '@iconicedu/ui-web/components/messages/external-live-session-join-dialog';

import { useJoinUpcomingSession } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/use-join-upcoming-session';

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
  const { joinSession, externalJoinTarget, closeExternalJoinDialog } =
    useJoinUpcomingSession({ orgId, profileId: currentUserId });

  return (
    <>
      <DashboardHomeInfographicSection {...props} onJoinSession={joinSession} />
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
