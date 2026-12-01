import type {
  MessageMentionVM,
  MessageReplyReferenceVM,
  MessageVM,
  TextMessageVM,
  UserProfileVM,
} from '@iconicedu/shared-types';

/**
 * Instant send (enable-mobile-instant-send): the composer's text is rendered as
 * a regular message the moment it is sent, under the same id the server will
 * store it with (`clientMessageId` becomes the message id), so the confirmed
 * copy replaces it in place with no flash or reorder.
 */

type SenderFallback = {
  profileId: string;
  orgId: string;
  displayName: string;
  kind?: string | null;
  avatarUrl?: string | null;
  themeKey?: string | null;
};

/**
 * Reuse the sender object from the viewer's latest message so the instant copy
 * renders exactly like their confirmed ones; otherwise build a minimal one.
 */
export function resolveOptimisticSender(
  messages: MessageVM[] | undefined,
  fallback: SenderFallback,
): UserProfileVM {
  if (messages) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const sender = messages[i]!.core.sender;
      if (sender.ids.id === fallback.profileId) return sender;
    }
  }
  return {
    ids: { id: fallback.profileId, orgId: fallback.orgId },
    kind: fallback.kind ?? 'guardian',
    profile: {
      displayName: fallback.displayName,
      avatar: fallback.avatarUrl
        ? { source: 'upload', url: fallback.avatarUrl }
        : { source: 'seed', seed: fallback.displayName },
    },
    ui: { themeKey: fallback.themeKey ?? null },
  } as unknown as UserProfileVM;
}

export function buildReplyReference(target: MessageVM): MessageReplyReferenceVM {
  const text =
    'content' in target && target.content && 'text' in target.content
      ? (target.content.text ?? '')
      : '';
  return {
    messageId: target.ids.id,
    senderId: target.core.sender.ids.id,
    senderName: target.core.sender.profile.displayName ?? '',
    snippet: text.slice(0, 140),
    type: target.core.type,
  };
}

export function buildOptimisticTextMessage(input: {
  id: string;
  orgId: string;
  text: string;
  sender: UserProfileVM;
  mentions?: MessageMentionVM[];
  audienceProfileIds?: string[];
  replyTo?: MessageReplyReferenceVM;
  createdAt?: string;
}): TextMessageVM {
  return {
    ids: { id: input.id, orgId: input.orgId },
    core: {
      type: 'text',
      sender: input.sender,
      createdAt: input.createdAt ?? new Date().toISOString(),
      visibility: input.audienceProfileIds?.length
        ? {
            type: 'specific-users',
            userIds: Array.from(
              new Set([input.sender.ids.id, ...input.audienceProfileIds]),
            ),
          }
        : { type: 'all' },
    },
    social: {
      reactions: [],
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    },
    content: {
      text: input.text.trim(),
      ...(input.mentions?.length ? { mentions: input.mentions } : {}),
    },
  };
}

/**
 * Server messages first, then in-flight ones the server hasn't returned yet.
 * Returns the server array untouched when nothing is in flight.
 */
export function mergeOptimisticMessages(
  serverMessages: MessageVM[] | undefined,
  optimisticMessages: MessageVM[],
): MessageVM[] | undefined {
  if (!optimisticMessages.length) return serverMessages;
  const confirmed = new Set((serverMessages ?? []).map((m) => m.ids.id));
  const inFlight = optimisticMessages.filter((m) => !confirmed.has(m.ids.id));
  if (!inFlight.length) return serverMessages;
  return [...(serverMessages ?? []), ...inFlight];
}
