'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  CONVERSATION_REFUSAL_MESSAGES,
  type ConversationAccessVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web/ui/button';

/** Shown where the composer would be: why they can't post, and a way in if there is one. */
export function ConversationClosedNote({
  access,
  onJoin,
  supportHref,
}: {
  access?: ConversationAccessVM | null;
  onJoin?: () => Promise<void>;
  /** In announcements, where to take a question instead. */
  supportHref?: string | null;
}) {
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = async () => {
    setIsJoining(true);
    setError(null);
    try {
      await onJoin?.();
    } catch {
      setError('Could not join. Try again.');
    } finally {
      setIsJoining(false);
    }
  };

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
      {access?.canJoin && onJoin ? (
        <Button size="sm" onClick={() => void join()} disabled={isJoining}>
          {isJoining ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Join channel
        </Button>
      ) : null}
    </div>
  );
}
