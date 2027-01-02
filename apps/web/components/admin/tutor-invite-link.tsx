'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { TUTOR_INVITE_COPY, type StaffTutorInviteVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { tutorLinkUrl } from '@iconicedu/web/app/(app)/[orgSlug]/teaching/invite-panel';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorInvitesApi } from '@iconicedu/web/lib/api/tutor-invites';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export interface TutorInviteLinkApi {
  read: () => Promise<StaffTutorInviteVM>;
  revoke: () => Promise<StaffTutorInviteVM>;
}

/** A tutor's own invitation link on their admin page (ADR-032 Phase 3). */
export function TutorInviteLink({
  orgId,
  tutorProfileId,
  api,
  className,
}: {
  orgId: string;
  tutorProfileId: string;
  /** Test seam. */
  api?: TutorInviteLinkApi;
  /** Spacing around the section; a gap above it by default. */
  className?: string;
}) {
  const client = useMemo<TutorInviteLinkApi>(() => {
    if (api) return api;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      read: () => tutorInvitesApi.forStaff(http(), orgId, tutorProfileId),
      revoke: () => tutorInvitesApi.revokeForStaff(http(), orgId, tutorProfileId),
    };
  }, [api, orgId, tutorProfileId]);
  const [invite, setInvite] = useState<StaffTutorInviteVM>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.read(), {
      fallback: 'Could not load this tutor’s invitation link.',
      keepMessages: true,
    });
    if (result) setInvite(result);
  }, [client, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async () => {
    const result = await run(() => client.revoke(), {
      fallback: 'Could not turn off the link.',
      done: TUTOR_INVITE_COPY.revoked,
    });
    if (result) setInvite(result);
  };

  return (
    <section
      aria-label="Invitation link"
      className={cn('space-y-2', className ?? 'mt-6')}
    >
      <h3 className="font-semibold">Invitation link</h3>
      <ActionStatus error={error} notice={notice} />
      {invite ? (
        <>
          {invite.link ? (
            <div className="flex flex-wrap items-center gap-3">
              <code className="break-all rounded bg-muted px-2 py-1 text-sm">
                {tutorLinkUrl(invite.link.code)}
              </code>
              {invite.canRevoke ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void revoke()}
                >
                  Turn off link
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              This tutor has no link. They create one under Teaching → Invite when “Invite
              families” is on.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Families who booked through their links: {invite.familiesBooked}
          </p>
        </>
      ) : null}
    </section>
  );
}
