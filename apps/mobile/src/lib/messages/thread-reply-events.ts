import type { MessageMentionVM } from '@iconicedu/shared-types';

/**
 * Inline thread replies live in each message's own state, not the
 * conversation's query cache, so edits and deletes made from the screen are
 * broadcast here and applied by whichever open thread holds that reply.
 */
export type ThreadReplyEvent =
  | { type: 'edited'; messageId: string; text: string; mentions?: MessageMentionVM[] }
  | { type: 'removed'; messageId: string }
  /** An optimistic change was rolled back: reload the open threads. */
  | { type: 'reload' };

type Listener = (event: ThreadReplyEvent) => void;
const listeners = new Set<Listener>();

export function emitThreadReplyEvent(event: ThreadReplyEvent) {
  listeners.forEach((listener) => listener(event));
}

export function subscribeThreadReplyEvents(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
