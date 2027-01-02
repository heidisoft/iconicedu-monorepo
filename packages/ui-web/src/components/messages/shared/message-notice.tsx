'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import type { MessageAcknowledgementsVM, MessageVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@iconicedu/ui-web/ui/popover';

/**
 * What a conversation lets people do with an announcement's notice (ADR-028 §8). Left
 * out, notices still show, but nobody can confirm or see who did.
 */
export type MessageNoticeActions = {
  currentProfileId: string | null;
  /** Posters and moderators see who confirmed. */
  canSeeWho: (message: MessageVM) => boolean;
  /** Only members confirm; staff who are only watching do not. */
  canAcknowledge: boolean;
  acknowledge: (messageId: string, acknowledged: boolean) => Promise<void>;
  listAcknowledgements: (messageId: string) => Promise<MessageAcknowledgementsVM>;
};

export const MessageNoticeContext = createContext<MessageNoticeActions | null>(null);

const people = (count: number) => (count === 1 ? '1 person has' : `${count} people have`);

/** "Urgent", and "I've read this" for announcements that ask. */
export function MessageNotice({ message }: { message: MessageVM }) {
  const notice = message.notice;
  const actions = useContext(MessageNoticeContext);
  const [mine, setMine] = useState(notice?.acknowledgedByMe ?? false);
  const [count, setCount] = useState(notice?.acknowledgedCount ?? 0);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setMine(notice?.acknowledgedByMe ?? false);
    setCount(notice?.acknowledgedCount ?? 0);
  }, [notice?.acknowledgedByMe, notice?.acknowledgedCount]);
  if (!notice) return null;

  const isOwn = actions?.currentProfileId === message.core.sender.ids.id;
  const canConfirm = Boolean(actions?.canAcknowledge) && !isOwn;
  const toggle = async () => {
    if (!actions) return;
    const next = !mine;
    setIsSaving(true);
    setError(null);
    setMine(next);
    setCount((value) => Math.max(0, value + (next ? 1 : -1)));
    try {
      await actions.acknowledge(message.ids.id, next);
    } catch {
      setMine(!next);
      setCount((value) => Math.max(0, value + (next ? -1 : 1)));
      setError('Could not save. Try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-2 text-xs"
      data-testid="message-notice"
    >
      {notice.urgent ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-medium text-warning">
          <AlertTriangle aria-hidden className="h-3 w-3" />
          Urgent
        </span>
      ) : null}
      {notice.asksAcknowledgement ? (
        <>
          {canConfirm ? (
            <Button
              size="sm"
              variant={mine ? 'secondary' : 'outline'}
              className="h-7"
              aria-pressed={mine}
              disabled={isSaving}
              onClick={() => void toggle()}
            >
              {isSaving ? (
                <Loader2 aria-hidden className="mr-1 h-3 w-3 animate-spin" />
              ) : mine ? (
                <Check aria-hidden className="mr-1 h-3 w-3" />
              ) : null}
              {mine ? 'You’ve read this' : 'I’ve read this'}
            </Button>
          ) : null}
          {actions?.canSeeWho(message) ? (
            <WhoConfirmed messageId={message.ids.id} count={count} actions={actions} />
          ) : (
            <span className="text-muted-foreground">{people(count)} read this</span>
          )}
          {error ? (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function WhoConfirmed({
  messageId,
  count,
  actions,
}: {
  messageId: string;
  count: number;
  actions: MessageNoticeActions;
}) {
  const [list, setList] = useState<MessageAcknowledgementsVM | null>(null);
  const [failed, setFailed] = useState(false);
  const load = (open: boolean) => {
    if (!open) return;
    setFailed(false);
    actions.listAcknowledgements(messageId).then(setList, () => setFailed(true));
  };
  return (
    <Popover onOpenChange={load}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground">
          {people(count)} read this
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 text-sm" align="start">
        {failed ? (
          <p role="alert">Could not load who has read it.</p>
        ) : !list ? (
          <Loader2 aria-label="Loading" className="h-4 w-4 animate-spin" />
        ) : (
          <>
            <p className="mb-2 font-medium">
              {list.people.length} of {list.memberCount} members
            </p>
            {list.people.length ? (
              <ul className="max-h-60 space-y-1 overflow-y-auto">
                {list.people.map((person) => (
                  <li key={person.profileId}>{person.displayName}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Nobody yet.</p>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
