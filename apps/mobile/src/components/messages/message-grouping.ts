import type { MessageVM } from '@iconicedu/shared-types';

/**
 * Visual message grouping (Slack-style): consecutive messages collapse under
 * one avatar/header when they come from the same sender in quick succession.
 *
 * A message joins the group above it only when ALL of these hold:
 * - same sender and same visibility audience;
 * - sent at most MESSAGE_GROUP_WINDOW_MINUTES after the previous message;
 * - sent at most MESSAGE_GROUP_MAX_SPAN_MINUTES after the group's first
 *   message, so a steady poster cannot grow one group forever;
 * - sent on the same local calendar day (date separators never split a group);
 * - it does not quote another message (the quote needs its header for context).
 */
export const MESSAGE_GROUP_WINDOW_MINUTES = 5;
export const MESSAGE_GROUP_MAX_SPAN_MINUTES = 10;

export function getVisibilityGroupKey(message: MessageVM): string {
  const visibility = message.core.visibility;
  if (!visibility) return 'none';
  if (visibility.type === 'specific-users') {
    return `${visibility.type}:${[...visibility.userIds].sort().join(',')}`;
  }
  return visibility.type;
}

function minutesBetween(older: MessageVM, newer: MessageVM): number {
  return (
    (new Date(newer.core.createdAt).getTime() -
      new Date(older.core.createdAt).getTime()) /
    60_000
  );
}

function isSameLocalDay(a: MessageVM, b: MessageVM): boolean {
  return (
    new Date(a.core.createdAt).toDateString() ===
    new Date(b.core.createdAt).toDateString()
  );
}

/**
 * Whether `newerMessage` should render inside the same visual group as
 * `olderMessage` (the message directly above it). Pass `groupStartMessage`
 * (the first message of the group `olderMessage` belongs to) to enforce the
 * maximum group span; without it only the gap between neighbours is checked.
 */
export function areMessagesInSameVisualGroup(
  olderMessage: MessageVM,
  newerMessage: MessageVM,
  groupStartMessage: MessageVM = olderMessage,
): boolean {
  const gapMinutes = minutesBetween(olderMessage, newerMessage);
  const spanMinutes = minutesBetween(groupStartMessage, newerMessage);

  return (
    olderMessage.core.sender.ids.id === newerMessage.core.sender.ids.id &&
    gapMinutes >= 0 &&
    gapMinutes <= MESSAGE_GROUP_WINDOW_MINUTES &&
    spanMinutes <= MESSAGE_GROUP_MAX_SPAN_MINUTES &&
    isSameLocalDay(olderMessage, newerMessage) &&
    !newerMessage.social?.replyTo &&
    getVisibilityGroupKey(olderMessage) === getVisibilityGroupKey(newerMessage)
  );
}

function hasThreadReplies(message: MessageVM): boolean {
  return (message.social?.thread?.stats.messageCount ?? 0) > 0;
}

export type MessageGroupPosition = { isGroupStart: boolean; isGroupEnd: boolean };

/**
 * Walks messages oldest-first and returns each message's group position.
 * `breakBeforeMessageId` forces a new group at that message (e.g. where an
 * unread divider is drawn).
 */
export function computeMessageGroupPositions(
  messagesOldestFirst: MessageVM[],
  options?: {
    breakBeforeMessageId?: string | null;
    /**
     * End the group at any message that has thread replies, so the next
     * message shows its own header instead of hanging under the expanded thread.
     */
    breakAfterThreadParents?: boolean;
  },
): Map<string, MessageGroupPosition> {
  const positions = new Map<string, MessageGroupPosition>();
  const breakBeforeMessageId = options?.breakBeforeMessageId ?? null;
  const breakAfterThreadParents = options?.breakAfterThreadParents ?? false;
  let previous: MessageVM | null = null;
  let groupStart: MessageVM | null = null;

  for (const message of messagesOldestFirst) {
    const joinsPrevious =
      previous !== null &&
      groupStart !== null &&
      message.ids.id !== breakBeforeMessageId &&
      !(breakAfterThreadParents && hasThreadReplies(previous)) &&
      areMessagesInSameVisualGroup(previous, message, groupStart);

    if (!joinsPrevious) {
      if (previous) {
        const previousPosition = positions.get(previous.ids.id);
        if (previousPosition) previousPosition.isGroupEnd = true;
      }
      groupStart = message;
    }

    positions.set(message.ids.id, { isGroupStart: !joinsPrevious, isGroupEnd: false });
    previous = message;
  }

  if (previous) {
    const lastPosition = positions.get(previous.ids.id);
    if (lastPosition) lastPosition.isGroupEnd = true;
  }

  return positions;
}
