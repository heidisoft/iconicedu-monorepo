import { useCallback, useState } from 'react';

/**
 * The thread the viewer is replying to from the conversation composer.
 * `key` changes on every send (and again when it lands), which opens the
 * thread; `pendingText` is shown in the thread while `status` is "sending".
 */
export type ThreadReplyReveal = {
  messageId: string;
  key: number;
  status: 'sending' | 'sent' | 'failed';
  pendingText?: string;
};

/**
 * Opens the inline thread as soon as the viewer sends a reply, shows the reply
 * there while it sends, and keeps the thread open once it lands.
 */
export function useThreadReplyReveal() {
  const [revealedThreadReply, setRevealedThreadReply] =
    useState<ThreadReplyReveal | null>(null);

  const next = useCallback(
    (messageId: string, status: ThreadReplyReveal['status'], pendingText?: string) =>
      setRevealedThreadReply((previous) => ({
        messageId,
        key: (previous?.key ?? 0) + 1,
        status,
        pendingText,
      })),
    [],
  );

  const threadReplySending = useCallback(
    (messageId: string, text: string) => next(messageId, 'sending', text),
    [next],
  );
  const threadReplySent = useCallback(
    (messageId: string) => next(messageId, 'sent'),
    [next],
  );
  /** Drops the pending reply without reopening anything. */
  const threadReplyFailed = useCallback((messageId: string) => {
    setRevealedThreadReply((previous) =>
      previous?.messageId === messageId
        ? { ...previous, status: 'failed', pendingText: undefined }
        : previous,
    );
  }, []);

  return { revealedThreadReply, threadReplySending, threadReplySent, threadReplyFailed };
}
