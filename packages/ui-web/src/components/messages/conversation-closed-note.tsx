'use client';

import { useState } from 'react';
import {
  CONVERSATION_REFUSAL_MESSAGES,
  type ConversationAccessVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web/ui/button';
import { JoinChannelButton, type JoinChannelHandler } from './join-channel-button';

/** Shown where the composer would be: why they can't post, and a way in if there is one. */
export function ConversationClosedNote({
  access,
  onJoin,
  supportHref,
}: {
  access?: ConversationAccessVM | null;
  onJoin?: JoinChannelHandler;
  /** In announcements, where to take a question instead. */
  supportHref?: string | null;
}) {
  const [error, setError] = useState<string | null>(null);

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm text-muted-foreground"
      data-testid="conversation-closed-note"
    >
      <span role={error ? 'alert' : undefined}>
        {error ??
          (access?.reason
            ? CONVERSATION_REFUSAL_MESSAGES[access.reason]
            : 'This conversation is read only')}
      </span>
      {supportHref && !access?.canJoin && access?.reason !== 'archived' ? (
        <Button size="sm" variant="outline" asChild>
          <a href={supportHref}>Contact support</a>
        </Button>
      ) : null}
      {(access?.canJoin || access?.needsAgreement) && onJoin ? (
        <JoinChannelButton
          onJoin={onJoin}
          onError={setError}
          needsAgreement={access.needsAgreement}
        >
          {access.isMember ? 'Read the rules' : 'Join channel'}
        </JoinChannelButton>
      ) : null}
    </div>
  );
}
