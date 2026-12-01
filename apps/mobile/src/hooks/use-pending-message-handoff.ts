import { useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import type { MessageVM } from '@iconicedu/shared-types';
import type { PendingUpload } from '@/components/messages/pending-message-row';

/**
 * Seamless hand-off from a pending text row to the real message: the server
 * stores the send's `clientMessageId` as the message id, so a row is hidden in
 * the same render the confirmed message appears (no gap, no duplicate) and
 * then pruned from state.
 */
export function usePendingMessageHandoff(
  messages: MessageVM[] | undefined,
  pendingUploads: PendingUpload[],
  setPendingUploads: Dispatch<SetStateAction<PendingUpload[]>>,
) {
  const messageIds = useMemo(
    () => new Set((messages ?? []).map((message) => message.ids.id)),
    [messages],
  );

  useEffect(() => {
    setPendingUploads((current) =>
      current.some((p) => messageIds.has(p.id))
        ? current.filter((p) => !messageIds.has(p.id))
        : current,
    );
  }, [messageIds, setPendingUploads]);

  return useMemo(
    () => pendingUploads.filter((p) => !messageIds.has(p.id)),
    [messageIds, pendingUploads],
  );
}
