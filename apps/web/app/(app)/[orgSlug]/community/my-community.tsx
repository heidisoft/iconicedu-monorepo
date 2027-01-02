'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type {
  BlockedMemberVM,
  MyCommunityResponse,
  MyHeldPostVM,
  PublicationRequestVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web/ui/button';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';

function Section({
  title,
  empty,
  children,
}: {
  title: string;
  empty: string;
  children: React.ReactNode[];
}) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children.length ? (
        <ul className="flex flex-col gap-3">{children}</ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

/** A person's own side of the community (ADR-028 §10). */
export function MyCommunity({
  orgId,
  profileId,
  communityOn = true,
}: {
  orgId: string;
  profileId: string;
  /** ADR-040 §8: with Community channels off, only taking things back still works. */
  communityOn?: boolean;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [mine, setMine] = React.useState<MyCommunityResponse | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(
    async () =>
      setMine(await api.get<MyCommunityResponse>('/community/me', { orgId, profileId })),
    [api, orgId, profileId],
  );
  React.useEffect(() => {
    load().catch((failure) => setError(errorMessage(failure)));
  }, [load]);

  /** Does it, then shows how things are now, also when it was too late. */
  const run = async (path: string, body: Record<string, unknown> = {}) => {
    setBusy(true);
    setError('');
    try {
      await api.post(path, { orgId, profileId, ...body });
    } catch (failure) {
      setError(errorMessage(failure));
    }
    await load().catch((failure) => setError(errorMessage(failure)));
    setBusy(false);
  };

  if (!mine) {
    return error ? (
      <p role="alert" className="mt-6 text-sm text-destructive">
        {error}
      </p>
    ) : (
      <Loader2 aria-label="Loading" className="mt-6 size-5 animate-spin" />
    );
  }

  const heldPost = (post: MyHeldPostVM) => (
    <li key={post.id} className="flex items-start gap-3 rounded-xl border p-4">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{post.channelTopic}</p>
        <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
          {post.content}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() =>
          void run(`/community/held-posts/${encodeURIComponent(post.id)}/withdraw`)
        }
      >
        Take back
      </Button>
    </li>
  );

  const request = (page: PublicationRequestVM) => {
    const answer = (agree: boolean) =>
      void run(
        `/community/publications/${encodeURIComponent(page.publicationId)}/answer`,
        { agree },
      );
    return (
      <li
        key={page.publicationId}
        className="flex flex-col gap-3 rounded-xl border p-4"
        aria-label={page.title}
      >
        <div>
          <p className="font-medium">{page.title}</p>
          <p className="text-sm text-muted-foreground">
            {page.consent === 'pending'
              ? `May we show this to everyone on the internet, as “${page.authorName}”? Nothing is published until you say yes.`
              : page.isLive
                ? `Public now, as “${page.authorName}”.`
                : 'You said yes. It appears once everyone in the thread has agreed.'}
          </p>
        </div>
        {page.bodies.map((body, index) => (
          <blockquote
            key={index}
            className="whitespace-pre-wrap rounded-lg bg-muted/50 px-3 py-2 text-sm [overflow-wrap:anywhere]"
          >
            {body}
          </blockquote>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {page.consent === 'pending' ? (
            <>
              {communityOn ? (
                <Button size="sm" disabled={busy} onClick={() => answer(true)}>
                  Yes, publish it
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => answer(false)}
              >
                No
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => answer(false)}
              >
                Stop publishing my words
              </Button>
              {page.isLive ? (
                <a
                  href={`/community/${page.slug}`}
                  className="text-sm underline underline-offset-4"
                >
                  See the page
                </a>
              ) : null}
            </>
          )}
        </div>
      </li>
    );
  };

  const blocked = (person: BlockedMemberVM) => (
    <li
      key={person.profileId}
      className="flex items-center justify-between gap-3 rounded-xl border p-4"
    >
      <span className="text-sm font-medium">{person.displayName}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={`Unblock ${person.displayName}`}
        onClick={() =>
          void run('/community/blocks/remove', { blockedProfileId: person.profileId })
        }
      >
        Unblock
      </Button>
    </li>
  );

  return (
    <div className="mt-6 flex flex-col gap-8">
      {communityOn ? null : (
        <p role="note" className="text-sm text-muted-foreground">
          Your academy has switched the community off. You can still take back what you
          shared and unblock people.
        </p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Section
        title="Pages with your words"
        empty="We haven’t asked to publish anything."
      >
        {mine.publicationRequests.map(request)}
      </Section>
      <Section title="Waiting for a moderator" empty="None of your posts are waiting.">
        {mine.heldPosts.map(heldPost)}
      </Section>
      <Section title="People you blocked" empty="You haven’t blocked anyone.">
        {mine.blocked.map(blocked)}
      </Section>
    </div>
  );
}
