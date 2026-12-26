'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { formatCalendarDay } from '@iconicedu/utils';

import { AskQuestionDialog } from '@iconicedu/web/components/family/ask-question-dialog';
import { ensureDirectMessage } from '@iconicedu/web/lib/channels/ensure-direct-message';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

function lookAfter({ forFamily, classrooms }: FamilyContactVM) {
  return `Looks after ${[...(forFamily ? ['your family'] : []), ...classrooms].join(', ')}`;
}

/** Who a parent can ask (ADR-029). Nothing at all when there is nobody to show. */
export function FamilyContactsCard({
  contacts,
  orgId,
  orgSlug,
  profileId,
  className,
  onAsk,
}: {
  contacts: FamilyContactVM[];
  orgId: string;
  orgSlug: string;
  profileId: string;
  className?: string;
  /** Opens the question somewhere else, as from a popover that closes first. */
  onAsk?: (contact: FamilyContactVM) => void;
}) {
  const id = React.useId();
  const router = useRouter();
  const [openingId, setOpeningId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<FamilyContactVM | null>(null);
  if (!contacts.length) return null;

  const message = async (contact: FamilyContactVM) => {
    const support = `/${orgSlug}/support`;
    if (contact.messaging !== 'direct') {
      if (onAsk) onAsk(contact);
      else setAsking(contact);
      return;
    }
    setOpeningId(contact.profileId);
    setError(null);
    try {
      const opened = await ensureDirectMessage(createSupabaseBrowserClient(), {
        orgId,
        profileId,
        otherProfileId: contact.profileId,
      });
      // No longer allowed since the page loaded: support still takes the question.
      router.push(opened ? `/${orgSlug}/dm/${opened.channelId}` : support);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the message.');
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <section aria-labelledby={id} className={className}>
      <h3 id={id} className="text-base font-semibold">
        {contacts.length === 1 ? 'Your contact' : 'Your contacts'}
      </h3>
      <ul className="mt-2 divide-y divide-border">
        {contacts.map((contact) => {
          const direct = contact.messaging === 'direct';
          return (
            <li
              key={contact.profileId}
              className="flex flex-wrap items-center gap-3 py-3"
            >
              <Avatar className="size-10">
                {contact.avatarUrl ? (
                  <AvatarImage src={contact.avatarUrl} alt="" />
                ) : null}
                <AvatarFallback>
                  {contact.displayName.slice(0, 1).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-words">{contact.displayName}</p>
                <p className="mt-0.5 text-xs break-words text-muted-foreground">
                  {lookAfter(contact)}
                </p>
                {contact.awayUntil ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Away until {formatCalendarDay(contact.awayUntil)}.{' '}
                    {contact.coverName ? `${contact.coverName} is covering.` : ''}
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={openingId !== null}
                aria-label={
                  direct
                    ? `Message ${contact.displayName}`
                    : `Ask ${contact.displayName} a question`
                }
                onClick={() => void message(contact)}
              >
                {direct ? 'Message' : 'Ask a question'}
              </Button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <AskQuestionDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        orgId={orgId}
        orgSlug={orgSlug}
        contact={asking}
      />
    </section>
  );
}
