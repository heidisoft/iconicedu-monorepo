'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  FAMILY_QUESTION_MAX_LENGTH,
  type FamilyContactVM,
} from '@iconicedu/shared-types';
import { Button, Textarea } from '@iconicedu/ui-web';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** Who reads the question first, in words a parent understands. */
export function questionGoesTo(contact: FamilyContactVM | null): string {
  if (!contact) return 'Your academy’s support team will answer.';
  if (contact.awayUntil && contact.coverName)
    return `${contact.coverName} will answer while ${contact.displayName} is away.`;
  if (contact.awayUntil)
    return `${contact.displayName} is away; the support team will answer.`;
  return `Goes to ${contact.displayName}, who looks after your family.`;
}

/**
 * Ask the family's contact a question without leaving the page (ADR-029). It is
 * sent to support, which routes it to the family's staff first.
 */
export function AskQuestionDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  contact,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgSlug: string;
  contact: FamilyContactVM | null;
}) {
  const router = useRouter();
  const fieldId = React.useId();
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sentChannelId, setSentChannelId] = React.useState<string | null>(null);
  // One id per question, so a retry after a dropped connection sends it once.
  const clientMessageId = React.useRef<string>(crypto.randomUUID());

  const reset = () => {
    setDraft('');
    setError(null);
    setSentChannelId(null);
    clientMessageId.current = crypto.randomUUID();
  };

  const close = (next: boolean) => {
    if (!next && !sending) reset();
    onOpenChange(next);
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setError(null);
    try {
      const sent = await staffAssignmentsApi.ask(
        createApiClient(createSupabaseBrowserClient()),
        { orgId, content, clientMessageId: clientMessageId.current },
      );
      setSentChannelId(sent.channelId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your question wasn’t sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        {sentChannelId ? (
          <>
            <DialogHeader>
              <DialogTitle>Question sent</DialogTitle>
              <DialogDescription>
                {contact && !contact.awayUntil
                  ? `${contact.displayName} will reply in Support. We’ll let you know.`
                  : 'You’ll get a reply in Support. We’ll let you know.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  close(false);
                  router.push(`/${orgSlug}/c/${sentChannelId}`);
                }}
              >
                Open the conversation
              </Button>
              <Button type="button" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={(event) => void send(event)} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Ask a question</DialogTitle>
              <DialogDescription>{questionGoesTo(contact)}</DialogDescription>
            </DialogHeader>
            <label htmlFor={fieldId} className="sr-only">
              Your question
            </label>
            <Textarea
              id={fieldId}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={FAMILY_QUESTION_MAX_LENGTH}
              rows={5}
              placeholder="What would you like to ask?"
              autoFocus
              disabled={sending}
            />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={sending}
                onClick={() => close(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={sending || !draft.trim()}>
                {sending ? 'Sending…' : 'Send'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
