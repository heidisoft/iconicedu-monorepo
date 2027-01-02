'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  TUTOR_INVITE_COPY as COPY,
  tutorLinkPath,
  type MyTutorInviteVM,
} from '@iconicedu/shared-types';
import {
  Copy,
  Link2,
  RefreshCw,
  Share2,
  Unlink,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import { Button, Input } from '@iconicedu/ui-web';
import { useStaffAction } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { FormSkeleton } from './teaching-skeletons';
import { TeachingCard, TeachingEmpty, TeachingStatus } from './teaching-ui';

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
    <section className="space-y-6" aria-label="Invite families">
      <TeachingStatus error={error} notice={notice} />
      {!invite ? (
        error ? null : (
          <FormSkeleton label="Loading your invitation link…" />
        )
      ) : !invite.allowed && !invite.link ? (
        <TeachingEmpty icon={UserPlus}>{COPY.notAllowed}</TeachingEmpty>
      ) : (
        <TeachingCard icon={Link2} title="Your invitation link" className="space-y-5">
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
                  <Copy aria-hidden />
                  Copy link
                </Button>
                {typeof navigator !== 'undefined' && 'share' in navigator ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void share()}
                    disabled={busy}
                  >
                    <Share2 aria-hidden />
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
                    <RefreshCw aria-hidden />
                    New link
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void revoke()}
                  disabled={busy}
                >
                  <Unlink aria-hidden />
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
                <Link2 aria-hidden />
                Create link
              </Button>
            </>
          )}
          <p className="flex items-center gap-2.5 rounded-xl bg-primary-subtle px-4 py-3 text-sm font-medium text-primary">
            <UsersRound className="size-4 shrink-0" aria-hidden />
            <span>{COPY.familiesBooked(invite.familiesBooked)}</span>
          </p>
        </TeachingCard>
      )}
    </section>
  );
}
