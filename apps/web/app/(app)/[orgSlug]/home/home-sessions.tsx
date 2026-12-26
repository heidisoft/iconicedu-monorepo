'use client';

import Link from 'next/link';
import { CalendarX2, Loader2, MessageSquareText, Video } from 'lucide-react';
import { Badge, Button, LessonActionsSlot } from '@iconicedu/ui-web';
import { EmptyStateCard } from '@iconicedu/ui-web/components/empty/empty-state-card';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { isOpenSession, type HomeDay, type HomeSession } from './home-model';
import { useJoinHomeSession } from './use-join-home-session';

/** Sessions under one heading per day. */
export function HomeSessions({
  orgId,
  profileId,
  days,
  emptyDescription,
}: {
  orgId: string;
  profileId?: string;
  days: HomeDay[];
  emptyDescription: string;
}) {
  const { join, joiningId, dialog } = useJoinHomeSession({ orgId, profileId });

  if (!days.length)
    return (
      <EmptyStateCard
        className="mt-4"
        title="No sessions this week or next"
        description={emptyDescription}
        icon={<CalendarX2 className="size-5" aria-hidden="true" />}
      />
    );

  return (
    <>
      <div className="mt-4 flex flex-col gap-5">
        {days.map((day) => (
          <div key={day.key}>
            <h4 className="text-xs font-semibold text-muted-foreground">{day.label}</h4>
            <ul className="mt-1 divide-y divide-border">
              {day.sessions.map((entry) => (
                <SessionRow
                  key={entry.item.session.id}
                  entry={entry}
                  joining={joiningId === entry.item.session.id}
                  onJoin={() => void join(entry)}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {dialog}
    </>
  );
}

function SessionRow({
  entry,
  joining,
  onJoin,
}: {
  entry: HomeSession;
  joining: boolean;
  onJoin: () => void;
}) {
  const { session, chatHref } = entry.item;
  const cancelled = !isOpenSession(entry.item);

  return (
    <li className="flex items-center gap-3 py-3 sm:gap-4">
      <p
        className={cn(
          'w-[4.5rem] shrink-0 text-sm font-semibold tabular-nums',
          cancelled && 'text-muted-foreground line-through',
        )}
      >
        {entry.time}
      </p>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          <Link
            href={chatHref}
            className={cn(
              'rounded-sm break-words hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              cancelled && 'text-muted-foreground',
            )}
          >
            {session.label}
          </Link>
          {session.isLive && !cancelled ? (
            <Badge className="rounded-full bg-primary-subtle px-2 py-0 text-[11px] text-primary">
              Live now
            </Badge>
          ) : null}
          {cancelled ? (
            <Badge variant="secondary" className="rounded-full px-2 py-0 text-[11px]">
              Cancelled
            </Badge>
          ) : session.variant === 'override' ? (
            <Badge variant="outline" className="rounded-full px-2 py-0 text-[11px]">
              Rescheduled
            </Badge>
          ) : null}
        </p>
        {entry.people ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{entry.people}</p>
        ) : null}
        {cancelled ? null : (
          <div className="mt-2 empty:hidden">
            <LessonActionsSlot lessonRef={session.lessonRef ?? null} layout="notice" />
          </div>
        )}
      </div>
      <Button
        asChild
        size="sm"
        variant="ghost"
        // On a phone the title's link does this; the name needs the room.
        className={cn('size-9 shrink-0 p-0', entry.joinable && 'hidden sm:inline-flex')}
      >
        <Link href={chatHref} aria-label={`Message ${session.label}`}>
          <MessageSquareText aria-hidden className="size-4" />
        </Link>
      </Button>
      {entry.joinable ? (
        <Button
          size="sm"
          className="shrink-0 rounded-full"
          disabled={joining}
          onClick={onJoin}
          aria-label={`Join ${session.label}`}
        >
          {joining ? (
            <Loader2 aria-hidden className="mr-1.5 size-3.5 animate-spin" />
          ) : (
            <Video aria-hidden className="mr-1.5 size-3.5" />
          )}
          Join
        </Button>
      ) : null}
      {/* Reschedule, cancel and links, for anyone who may change this session. */}
      {cancelled || session.isLive ? null : (
        <LessonActionsSlot
          lessonRef={session.lessonRef ?? null}
          layout="menu"
          startAt={entry.startAt}
        />
      )}
    </li>
  );
}
