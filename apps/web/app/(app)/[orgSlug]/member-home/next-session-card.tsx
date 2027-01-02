'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, MessageSquareText, Video } from 'lucide-react';
import { Button, LessonActionsSlot } from '@iconicedu/ui-web';

import type { HomeSession } from '@iconicedu/web/app/(app)/[orgSlug]/home/home-model';
import { useJoinHomeSession } from '@iconicedu/web/app/(app)/[orgSlug]/home/use-join-home-session';

const MINUTE_MS = 60_000;

/**
 * "Starts in 25 min" during the last hour, then "Happening now". Null on the server
 * and before that, when the day and time say enough.
 */
export function useStartsSoon(startAt: string, endAt: string): string | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS / 2);
    return () => clearInterval(timer);
  }, []);
  if (now === null) return null;
  const untilStart = Date.parse(startAt) - now;
  if (untilStart <= 0) return now < Date.parse(endAt) ? 'Happening now' : null;
  const minutes = Math.ceil(untilStart / MINUTE_MS);
  return minutes <= 60 ? `Starts in ${minutes} min` : null;
}

/** The session someone most likely came to Home for, with Join as the main action. */
export function NextSessionCard({
  orgId,
  profileId,
  session,
}: {
  orgId: string;
  profileId?: string;
  session: HomeSession;
}) {
  const { join, joiningId, dialog } = useJoinHomeSession({ orgId, profileId });
  const { item, joinable } = session;
  const soon = useStartsSoon(session.startAt, item.session.endAt);
  const joining = joiningId !== null;

  return (
    <section
      aria-labelledby="next-session"
      className="flex min-w-0 flex-col gap-5 rounded-3xl bg-primary-subtle p-5 shadow-soft sm:flex-row sm:items-center sm:justify-between sm:p-7"
    >
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-accent-foreground">
          <span>Next session</span>
          {soon ? (
            <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {soon}
            </span>
          ) : null}
        </p>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {session.day} at {session.time}
        </p>
        <h3
          id="next-session"
          className="mt-2 text-base font-semibold break-words text-foreground"
        >
          {item.session.label}
        </h3>
        {session.people ? (
          <p className="mt-0.5 text-sm text-accent-foreground">{session.people}</p>
        ) : null}
        {item.session.variant === 'override' && item.session.originalTime ? (
          <p className="mt-1 text-sm text-accent-foreground">
            Moved from{' '}
            {[item.session.originalDate, item.session.originalTime]
              .filter(Boolean)
              .join(' ')}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:min-w-48">
        {joinable ? (
          <Button size="lg" disabled={joining} onClick={() => void join(session)}>
            {joining ? (
              <Loader2 aria-hidden className="mr-2 size-4 animate-spin" />
            ) : (
              <Video aria-hidden className="mr-2 size-4" />
            )}
            Join session
          </Button>
        ) : (
          <p className="text-sm text-accent-foreground sm:text-center">
            You can join from 24 hours before.
          </p>
        )}
        <Button asChild size="lg" variant="outline">
          <Link href={item.chatHref}>
            <MessageSquareText aria-hidden className="mr-2 size-4" />
            Open classroom
          </Link>
        </Button>
        <div className="mt-1 empty:hidden">
          <LessonActionsSlot lessonRef={item.session.lessonRef ?? null} layout="dialog" />
        </div>
      </div>
      {dialog}
    </section>
  );
}
