'use client';

import { useState } from 'react';
import { toast } from '@iconicedu/ui-web';
import { ExternalLiveSessionJoinDialog } from '@iconicedu/ui-web/components/messages/external-live-session-join-dialog';

import { useJoinUpcomingSession } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/use-join-upcoming-session';
import type { HomeSession } from './home-model';

/** Joins a session from Home and renders the ready-to-join dialog. */
export function useJoinHomeSession(viewer: { orgId: string; profileId?: string }) {
  const { joinSession, externalJoinTarget, closeExternalJoinDialog } =
    useJoinUpcomingSession(viewer);
  const [joiningId, setJoiningId] = useState<string | null>(null);

  const join = async ({ item }: HomeSession) => {
    setJoiningId(item.session.id);
    try {
      // A link set on the session itself comes before the classroom's live session.
      const ownLink = item.session.meetingLink?.trim();
      await joinSession(ownLink ? { joinHref: ownLink } : item);
    } catch {
      toast.error('The session could not be opened. Try again.');
    } finally {
      setJoiningId(null);
    }
  };

  return {
    join,
    joiningId,
    dialog: (
      <ExternalLiveSessionJoinDialog
        target={externalJoinTarget}
        onOpenChange={(open) => {
          if (!open) closeExternalJoinDialog();
        }}
      />
    ),
  };
}
