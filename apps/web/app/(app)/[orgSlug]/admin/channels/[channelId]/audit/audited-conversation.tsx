'use client';

import * as React from 'react';
import type {
  AuditableConversation,
  AuditedMessage,
  ConversationAuditPage,
} from '@iconicedu/shared-types';
import { Avatar, AvatarFallback, AvatarImage, Badge, Button } from '@iconicedu/ui-web';
import {
  formatDateHeader,
  formatFullDate,
  formatTime,
} from '@iconicedu/ui-web/lib/message-utils';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  CornerUpLeft,
  Eye,
  FileText,
  Flag,
  Hash,
  Lock,
  MessageCircleMore,
  MessagesSquare,
} from 'lucide-react';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';

export type AuditedThread = Pick<ConversationAuditPage, 'messages' | 'nextCursor'>;

/** Messages this close together from one person share a heading, as in the conversation. */
const GROUP_MINUTES = 5;

const TYPE_LABELS: Record<string, string> = {
  image: 'Picture',
  file: 'File',
  'audio-recording': 'Voice message',
  'design-file-update': 'Design file',
  'payment-reminder': 'Payment reminder',
  'event-reminder': 'Event reminder',
  'feedback-request': 'Feedback request',
  'lesson-assignment': 'Assignment',
  'progress-update': 'Progress update',
  'session-booking': 'Lesson booking',
  'session-complete': 'Lesson finished',
  'session-summary': 'Lesson summary',
  'homework-submission': 'Homework handed in',
  'link-preview': 'Link',
  'live-session-started': 'Live lesson started',
};

function typeLabel(type: string) {
  return TYPE_LABELS[type] ?? type.replace(/-/g, ' ');
}

/** The day as the conversation shows it, with the year once that isn't this one. */
function dayOf(iso: string) {
  const year = new Date(iso).getFullYear();
  const day = formatDateHeader(iso);
  return year === new Date().getFullYear() ? day : `${day}, ${year}`;
}

function followsOn(previous: AuditedMessage | undefined, message: AuditedMessage) {
  return (
    previous !== undefined &&
    previous.sender.id === message.sender.id &&
    dayOf(previous.createdAt) === dayOf(message.createdAt) &&
    Date.parse(message.createdAt) - Date.parse(previous.createdAt) <=
      GROUP_MINUTES * 60_000
  );
}

/**
 * The conversation as the people in it see it, plus what an auditor needs: edits,
 * deletions and who a private message was for. There is nothing to write or react with.
 */
export function AuditedConversation({
  conversation,
  messages,
  hasOlder,
  threads,
  busy,
  onLoadOlder,
  onLoadReplies,
  onFlag,
}: {
  conversation: AuditableConversation;
  messages: AuditedMessage[];
  hasOlder: boolean;
  threads: Record<string, AuditedThread>;
  busy: boolean;
  onLoadOlder: () => void;
  onLoadReplies: (parentId: string, before: string | null) => void;
  onFlag: (messageId: string) => void;
}) {
  const scroller = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  /** At the newest message, so a picture that loads late must not push it out of view. */
  const atEnd = React.useRef(true);
  const firstId = messages[0]?.id;
  const shown = React.useRef<{ firstId?: string; height: number }>({ height: 0 });
  const [openThreads, setOpenThreads] = React.useState<Record<string, boolean>>({});

  // Opens at the newest message, and stays where it was when older ones come in above.
  React.useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (shown.current.firstId !== firstId)
      element.scrollTop += element.scrollHeight - shown.current.height;
    shown.current = { firstId, height: element.scrollHeight };
  }, [firstId]);

  React.useEffect(() => {
    if (!content.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const element = scroller.current;
      if (element && atEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  const toggleThread = (parentId: string) => {
    const open = !openThreads[parentId];
    // Opening the last thread grows the end; the reader wants its start.
    atEnd.current = false;
    setOpenThreads((current) => ({ ...current, [parentId]: open }));
    if (open && !threads[parentId]) onLoadReplies(parentId, null);
  };
  const loadOlder = () => {
    // Threads opened since then changed the height.
    if (scroller.current) shown.current.height = scroller.current.scrollHeight;
    onLoadOlder();
  };

  const isChannel = conversation.kind === 'channel';
  const Icon = isChannel ? Hash : MessagesSquare;
  return (
    <section
      aria-label="Conversation being audited"
      className="flex h-[min(75vh,52rem)] min-h-96 flex-col overflow-hidden rounded-xl border bg-background"
    >
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {conversation.title ??
              (conversation.participants.map((person) => person.displayName).join(', ') ||
                'Nobody left in it')}
          </p>
          <p className="text-xs text-muted-foreground">
            {conversation.memberCount}{' '}
            {conversation.memberCount === 1 ? 'member' : 'members'}
            {conversation.status === 'archived' ? ' · Archived' : ''}
          </p>
        </div>
        <Badge variant="outline" className="shrink-0 gap-1">
          <Eye className="size-3" aria-hidden />
          Read only
        </Badge>
      </header>

      <div
        ref={scroller}
        role="region"
        aria-label="Messages"
        tabIndex={0}
        onScroll={({ currentTarget: at }) => {
          atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] px-3 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset sm:px-4"
      >
        <div ref={content}>
          {hasOlder ? (
            <div className="flex justify-center pb-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={loadOlder}
              >
                {busy ? 'Loading…' : 'Show older messages'}
              </Button>
            </div>
          ) : null}
          {messages.length ? (
            <ol aria-label="Messages">
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const day = dayOf(message.createdAt);
                const startsDay = !previous || dayOf(previous.createdAt) !== day;
                return (
                  <li key={message.id}>
                    {startsDay ? (
                      <div className="my-4 flex items-center gap-4 text-xs font-medium text-muted-foreground">
                        <span className="flex-1 border-t" aria-hidden />
                        {day}
                        <span className="flex-1 border-t" aria-hidden />
                      </div>
                    ) : null}
                    <AuditedMessageRow
                      message={message}
                      compact={
                        followsOn(previous, message) &&
                        !(previous && openThreads[previous.id])
                      }
                      onFlag={onFlag}
                    >
                      {message.replyCount ? (
                        <Thread
                          message={message}
                          thread={threads[message.id]}
                          open={Boolean(openThreads[message.id])}
                          busy={busy}
                          onToggle={() => toggleThread(message.id)}
                          onLoadReplies={(before) => onLoadReplies(message.id, before)}
                          onFlag={onFlag}
                        />
                      ) : null}
                    </AuditedMessageRow>
                  </li>
                );
              })}
            </ol>
          ) : hasOlder ? null : (
            <AdminEmptyState title="There are no messages to read here" />
          )}
        </div>
      </div>

      <footer className="flex items-center gap-2 border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        <Lock className="size-4 shrink-0" aria-hidden />
        You can read this conversation, not reply or react to it.
      </footer>
    </section>
  );
}

function Thread({
  message,
  thread,
  open,
  busy,
  onToggle,
  onLoadReplies,
  onFlag,
}: {
  message: AuditedMessage;
  thread: AuditedThread | undefined;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onLoadReplies: (before: string | null) => void;
  onFlag: (messageId: string) => void;
}) {
  const label = `${message.replyCount} ${message.replyCount === 1 ? 'reply' : 'replies'}`;
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold text-primary outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
            open ? 'border-primary bg-primary/10' : 'bg-background hover:bg-muted',
          )}
        >
          <MessageCircleMore className="size-4" aria-hidden />
          <span className="sr-only">{open ? 'Hide' : 'Show'} </span>
          {label}
        </button>
        {message.lastReplyAt ? (
          <span className="text-xs text-muted-foreground">
            Last reply {dayOf(message.lastReplyAt)}, {formatTime(message.lastReplyAt)}
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 border-l-2 pl-3">
          {thread?.nextCursor ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onLoadReplies(thread.nextCursor)}
            >
              {busy ? 'Loading…' : 'Show earlier replies'}
            </Button>
          ) : null}
          {thread ? (
            <ol aria-label={`Replies to ${message.sender.displayName}`}>
              {thread.messages.map((reply, index) => (
                <li key={reply.id}>
                  <AuditedMessageRow
                    message={reply}
                    compact={followsOn(thread.messages[index - 1], reply)}
                    withDate
                    onFlag={onFlag}
                  />
                </li>
              ))}
            </ol>
          ) : busy ? (
            <p className="py-2 text-sm text-muted-foreground">Loading replies…</p>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onLoadReplies(null)}
            >
              Try again
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AuditedMessageRow({
  message,
  compact,
  withDate = false,
  onFlag,
  children,
}: {
  message: AuditedMessage;
  /** Carries on from the message above, so the heading isn't repeated. */
  compact: boolean;
  /** Replies have no day headings between them. */
  withDate?: boolean;
  onFlag: (messageId: string) => void;
  children?: React.ReactNode;
}) {
  const { sender } = message;
  const theme = sender.themeKey ? `theme-${sender.themeKey}` : '';
  return (
    <article
      aria-label={`Message from ${sender.displayName}`}
      className={cn('flex items-start gap-3', compact ? 'pt-1' : 'pt-3')}
    >
      {compact ? (
        <span className="w-9 shrink-0" aria-hidden />
      ) : (
        <Avatar className={cn('size-9 shrink-0', theme)}>
          {sender.avatarUrl ? <AvatarImage src={sender.avatarUrl} alt="" /> : null}
          <AvatarFallback className={theme ? 'theme-bg theme-fg' : undefined}>
            {(sender.displayName[0] ?? '?').toUpperCase()}
          </AvatarFallback>
        </Avatar>
      )}
      <div className="min-w-0 flex-1">
        {compact ? null : (
          <p className="mb-1 flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-semibold">{sender.displayName}</span>
            <time
              className="text-xs text-muted-foreground"
              dateTime={message.createdAt}
              title={formatFullDate(message.createdAt)}
            >
              {withDate ? `${dayOf(message.createdAt)}, ` : ''}
              {formatTime(message.createdAt)}
            </time>
          </p>
        )}
        <div className="flex items-start gap-1">
          <div
            className={cn(
              'min-w-0 max-w-[78ch] rounded-xl bg-feed-bubble-other px-3 py-2 text-[15px] leading-5',
              message.deletedAt && 'border border-destructive/40 bg-destructive/5',
            )}
          >
            <MessageContent message={message} />
          </div>
          {message.isErased || message.isFlaggedByMe ? null : (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8 shrink-0 text-muted-foreground"
              title="Flag for review"
              aria-label={`Flag the message from ${sender.displayName}, ${formatFullDate(message.createdAt)}`}
              onClick={() => onFlag(message.id)}
            >
              <Flag className="size-4" aria-hidden />
            </Button>
          )}
        </div>
        <MessageMarks message={message} />
        {message.reactions.length ? (
          <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Reactions">
            {message.reactions.map(({ emoji, count }) => (
              <li
                key={emoji}
                className="rounded-full border px-2 py-0.5 text-xs font-semibold"
              >
                {emoji} {count}
              </li>
            ))}
          </ul>
        ) : null}
        {children}
      </div>
    </article>
  );
}

function MessageContent({ message }: { message: AuditedMessage }) {
  if (message.isErased)
    return (
      <p className="text-muted-foreground italic">
        The content has been erased, as Settings → Messaging sets.
      </p>
    );
  const isCard = !['text', 'image', 'file', 'audio-recording'].includes(message.type);
  const isEmpty = !message.text && !message.details.length && !message.attachments.length;
  return (
    <div className="flex flex-col gap-1.5">
      {message.replyTo ? (
        <p className="flex items-center gap-1.5 rounded-md border-l-2 bg-muted/40 px-2 py-1 text-xs">
          <CornerUpLeft className="size-3 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            <span className="font-medium">{message.replyTo.senderName}</span>
            <span className="text-muted-foreground"> — {message.replyTo.snippet}</span>
          </span>
        </p>
      ) : null}
      {isCard || isEmpty ? (
        <p className="text-xs font-semibold text-muted-foreground">
          {typeLabel(message.type)}
        </p>
      ) : null}
      {message.text ? (
        <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{message.text}</p>
      ) : null}
      {message.details.map((detail) => (
        <p
          key={detail}
          className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground"
        >
          {detail}
        </p>
      ))}
      {message.attachments.map((file, index) => (
        <Attachment key={index} file={file} />
      ))}
    </div>
  );
}

function Attachment({ file }: { file: AuditedMessage['attachments'][number] }) {
  if (!file.url)
    return (
      <p className="text-sm text-muted-foreground">
        {file.name} (file no longer available)
      </p>
    );
  if (file.kind === 'audio')
    return <audio controls preload="none" src={file.url} aria-label={file.name} />;
  return (
    <a
      href={file.url}
      target="_blank"
      rel="noreferrer noopener"
      className="w-fit max-w-full underline-offset-2 hover:underline"
    >
      {file.kind === 'image' ? (
        // A signed link that lasts minutes, so there is nothing for next/image to cache.
        <img
          src={file.url}
          alt={file.name}
          loading="lazy"
          className="max-h-72 max-w-full rounded-lg object-contain"
        />
      ) : (
        <span className="inline-flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm">
          <FileText className="size-4 shrink-0" aria-hidden />
          <span className="[overflow-wrap:anywhere]">{file.name}</span>
        </span>
      )}
    </a>
  );
}

/** What the people in the conversation can't see, or not all of them. */
function MessageMarks({ message }: { message: AuditedMessage }) {
  const { visibleTo, deletedAt, earlierVersions } = message;
  const hasMark = visibleTo || message.isHidden || deletedAt || message.isFlaggedByMe;
  return (
    <>
      {hasMark ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {deletedAt ? (
            <Badge variant="destructive" className="whitespace-normal">
              Deleted {dayOf(deletedAt)}, {formatTime(deletedAt)}
              {message.deletedByName ? ` by ${message.deletedByName}` : ''}
            </Badge>
          ) : null}
          {message.isHidden ? <Badge variant="outline">Hidden by sender</Badge> : null}
          {visibleTo ? (
            <Badge variant="outline" className="gap-1 whitespace-normal">
              <Lock className="size-3" aria-hidden />
              {visibleTo.length
                ? `Only shown to ${visibleTo.join(', ')}`
                : 'Only shown to the sender'}
            </Badge>
          ) : null}
          {message.isFlaggedByMe ? (
            <Badge variant="outline" className="gap-1 text-warning">
              <Flag className="size-3" aria-hidden />
              Flagged for review
            </Badge>
          ) : null}
        </div>
      ) : null}
      {earlierVersions.length ? (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {earlierVersions.length === 1
              ? 'Edited once'
              : `Edited ${earlierVersions.length} times`}
          </summary>
          <ol className="mt-2 flex flex-col gap-2 border-l pl-3">
            {earlierVersions.map((version) => (
              <li key={version.replacedAt}>
                <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                  {version.text}
                </p>
                <p className="text-xs text-muted-foreground">
                  Until {dayOf(version.replacedAt)}, {formatTime(version.replacedAt)}
                </p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </>
  );
}
