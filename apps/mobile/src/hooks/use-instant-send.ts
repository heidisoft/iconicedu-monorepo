import { useCallback, useRef } from 'react';
import type {
  MessageMentionVM,
  MessageReplyReferenceVM,
  MessageVM,
} from '@iconicedu/shared-types';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { generateClientMessageId } from '@/lib/messages/client-message-id';
import {
  buildOptimisticTextMessage,
  resolveOptimisticSender,
} from '@/lib/messages/optimistic-message';

type InstantSendInput = {
  orgId?: string | null;
  profileId?: string | null;
  senderName: string;
  senderKind?: string | null;
  senderAvatarUrl?: string | null;
  messages: MessageVM[] | undefined;
  addOptimisticMessage: (message: MessageVM) => void;
  dropOptimisticMessage: (messageId: string) => void;
  sendingMessageIds: Set<string>;
};

export type InstantSendHandle = {
  /** Send this as `clientMessageId` — the server stores it as the message id. */
  clientMessageId: string;
  /** Remove the instant copy after a failed send. */
  rollback: () => void;
};

/**
 * Behind `enable-mobile-instant-send`: shows a sent text message in the list
 * immediately (Messenger-style) instead of waiting for the realtime refetch.
 */
export function useInstantSend(input: InstantSendInput) {
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableMobileInstantSend);
  const inputRef = useRef(input);
  inputRef.current = input;

  const begin = useCallback(
    (message: {
      text: string;
      clientMessageId?: string;
      mentions?: MessageMentionVM[];
      audienceProfileIds?: string[];
      replyTo?: MessageReplyReferenceVM;
    }): InstantSendHandle | null => {
      const current = inputRef.current;
      if (!enabled || !current.orgId || !current.profileId || !message.text.trim()) {
        return null;
      }
      const clientMessageId = message.clientMessageId ?? generateClientMessageId();
      current.addOptimisticMessage(
        buildOptimisticTextMessage({
          id: clientMessageId,
          orgId: current.orgId,
          text: message.text,
          mentions: message.mentions,
          audienceProfileIds: message.audienceProfileIds,
          replyTo: message.replyTo,
          sender: resolveOptimisticSender(current.messages, {
            profileId: current.profileId,
            orgId: current.orgId,
            displayName: current.senderName,
            kind: current.senderKind,
            avatarUrl: current.senderAvatarUrl,
          }),
        }),
      );
      return {
        clientMessageId,
        rollback: () => current.dropOptimisticMessage(clientMessageId),
      };
    },
    [enabled],
  );

  /** True while a message is still on its way — actions on it would 404. */
  const isSending = useCallback(
    (messageId: string) => inputRef.current.sendingMessageIds.has(messageId),
    [],
  );

  return { enabled, begin, isSending };
}
