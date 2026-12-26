'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  TUTOR_INVITE_COPY as COPY,
  tutorLinkPath,
  type MyTutorInviteVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';

export interface TutorInvitePanelApi {
  mine: () => Promise<MyTutorInviteVM>;
  issue: () => Promise<MyTutorInviteVM>;
  revoke: () => Promise<MyTutorInviteVM>;
}

/** The full address of a tutor's link on this site. */
export function tutorLinkUrl(code: string, origin = window.location.origin) {
  return `${origin}${tutorLinkPath(code)}`;
}

/**
 * ADR-032 Phase 3: the tutor's own invitation link. A family who opens it signs up and
 * lands in Book a class narrowed to this tutor. The academy turns this on per tutor.
 */
export function InvitePanel({ api }: { api: TutorInvitePanelApi }) {
  const [invite, setInvite] = useState<MyTutorInviteVM>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.mine(), {
      fallback: 'Could not load your invitation link.',
      keepMessages: true,
    });
    if (result) setInvite(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const issue = async () => {
    const result = await run(() => api.issue(), {
      fallback: 'Could not create your link.',
      done: 'Your link is ready to share.',
    });
    if (result) setInvite(result);
  };

  const revoke = async () => {
    const result = await run(() => api.revoke(), {
      fallback: 'Could not turn off your link.',
      done: COPY.revoked,
    });
    if (result) setInvite(result);
  };

  const url = invite?.link ? tutorLinkUrl(invite.link.code) : null;

  const copy = async () => {
    if (!url) return;
    await run(() => navigator.clipboard.writeText(url), {
      fallback: 'Could not copy. Select the link and copy it.',
      done: 'Link copied.',
    });
  };

  const share = async () => {
    if (!url) return;
    try {
      await navigator.share({ text: COPY.shareText, url });
    } catch {
      // Closing the share sheet is not an error.
    }
  };

  return (
    <section className="space-y-4" aria-label="Invite families">
      <div>
        <h2 className="text-lg font-semibold">Invite families</h2>
        <p className="text-sm text-muted-foreground">
          Share your own link. Families who open it sign up and see your free times first.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {!invite ? null : !invite.allowed && !invite.link ? (
        <p className="rounded-lg border p-4 text-sm">{COPY.notAllowed}</p>
      ) : (
        <div className="space-y-4 rounded-lg border p-4">
          {!invite.allowed ? <p className="text-sm">{COPY.notAllowed}</p> : null}
          {url ? (
            <>
              <Input
                readOnly
                value={url}
                aria-label="Your invitation link"
                onFocus={(event) => event.currentTarget.select()}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void copy()} disabled={busy}>
                  Copy link
                </Button>
                {typeof navigator !== 'undefined' && 'share' in navigator ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void share()}
                    disabled={busy}
                  >
                    Share
                  </Button>
                ) : null}
                {invite.allowed ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void issue()}
                    disabled={busy}
                  >
                    New link
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void revoke()}
                  disabled={busy}
                >
                  Turn off link
                </Button>
              </div>
              {invite.allowed ? (
                <p className="text-sm text-muted-foreground">{COPY.replaceWarning}</p>
              ) : null}
            </>
          ) : (
            <>
              <p className="text-sm">{COPY.noLink}</p>
              <Button type="button" onClick={() => void issue()} disabled={busy}>
                Create link
              </Button>
            </>
          )}
          <p className="text-sm text-muted-foreground">
            {COPY.familiesBooked(invite.familiesBooked)}
          </p>
        </div>
      )}
    </section>
  );
}
