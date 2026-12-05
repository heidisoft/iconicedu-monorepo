import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import type { MessageVM } from '@iconicedu/shared-types';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import { fetchThreadMessages } from '@/lib/api/queries';
import { useMarkRead } from '@/hooks/use-mark-read';
import { MessageItem } from './message-item';
import { ThreadRepliesSkeleton } from './message-skeletons';
import { MessageInput } from './message-input';

type ThreadSheetProps = {
  visible: boolean;
  parentMessage: MessageVM | null;
  channelId: string;
  currentProfileId: string;
  currentAccountId: string;
  onClose: () => void;
  /**
   * threadParentId = the parent message's ids.id
   * threadId = the threads table row id (ThreadVM.ids.id) — set when the thread exists
   */
  onSend: (text: string, threadParentId: string, threadId?: string) => Promise<void>;
  onReactionToggle?: (messageId: string, emoji: string) => void;
};

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    flex: { flex: 1 },
    parentSection: {
      borderBottomWidth: 1,
      borderBottomColor: C.border,
      backgroundColor: C.inputBg,
      paddingVertical: 4,
    },
    repliesHeader: {
      fontSize: 14,
      fontWeight: '600',
      color: C.textMuted,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: C.border,
    },
    repliesSkeleton: { paddingHorizontal: 16, paddingTop: 4 },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 32,
    },
    emptyTxt: { fontSize: 14, color: C.textFaint },
  });
}

export const ThreadSheet: React.FC<ThreadSheetProps> = ({
  visible,
  parentMessage,
  channelId,
  currentProfileId,
  currentAccountId,
  onClose,
  onSend,
  onReactionToggle,
}) => {
  const { colors } = useTheme();
  const s = React.useMemo(() => makeStyles(colors), [colors]);
  const [replies, setReplies] = useState<MessageVM[]>([]);
  const [loading, setLoading] = useState(false);

  // threads.id from the loaded ThreadVM — used as the preferred fetch key
  const threadId = parentMessage?.social?.thread?.ids.id;
  const resolvedChannelId =
    channelId || parentMessage?.social?.thread?.readState?.channelId || '';

  const { markThreadRead } = useMarkRead({
    orgId: parentMessage?.ids.orgId ?? '',
    profileId: currentProfileId,
    accountId: currentAccountId,
    channelId: resolvedChannelId,
  });

  const loadReplies = useCallback(async () => {
    if (!parentMessage || !resolvedChannelId) return;
    setLoading(true);
    try {
      // Pass both threadId (preferred, threads table FK) and parentMessageId (fallback)
      const data = await fetchThreadMessages(
        parentMessage.ids.orgId,
        resolvedChannelId,
        threadId ?? parentMessage.ids.id, // threadId when available
        parentMessage.ids.id, // always the parent message id
        currentProfileId,
        currentAccountId,
      );
      setReplies(data);

      const lastReplyId = data[data.length - 1]?.ids.id ?? null;
      if (resolvedChannelId && threadId && currentProfileId && currentAccountId) {
        const alreadyUpToDate =
          (parentMessage.social?.thread?.readState?.unreadCount ?? 0) === 0 &&
          lastReplyId === parentMessage.social?.thread?.readState?.lastReadMessageId;
        if (!alreadyUpToDate) {
          await markThreadRead({
            orgId: parentMessage.ids.orgId,
            channelId: resolvedChannelId,
            parentMessageId: parentMessage.ids.id,
            threadId,
            lastReadMessageId: lastReplyId,
          });
        }
      }
    } catch (error) {
      reportMobileObservedError({
        error,
        source: 'mobile.messages.thread_sheet.load_replies',
        message: 'Failed to load thread replies in sheet',
        context: {
          threadId: threadId ?? parentMessage?.social?.thread?.ids.id,
          parentMessageId: parentMessage?.ids.id,
        },
      });
    } finally {
      setLoading(false);
    }
  }, [
    currentAccountId,
    currentProfileId,
    markThreadRead,
    parentMessage,
    resolvedChannelId,
    threadId,
  ]);

  useEffect(() => {
    if (visible && parentMessage) {
      loadReplies();
    } else {
      setReplies([]);
    }
  }, [visible, parentMessage]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSend = useCallback(
    async (text: string) => {
      if (!parentMessage) return;
      // Pass threadId so sendTextMessage can set messages.thread_id correctly
      await onSend(text, parentMessage.ids.id, threadId);
      await loadReplies();
      if (!threadId) {
        // When the first reply creates the thread row, a follow-up fetch helps the sheet
        // pick up the new thread-backed replies immediately even before parent props refresh.
        setTimeout(() => {
          void loadReplies();
        }, 250);
      }
    },
    [parentMessage, threadId, onSend, loadReplies],
  );

  if (!parentMessage) return null;

  return (
    <NativeSheet visible={visible} onClose={onClose} fullScreen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={s.flex}
      >
        <View style={{ flex: 1 }}>
          {/* Header */}
          <SheetHeader
            title="Thread"
            onClose={onClose}
            closeAccessibilityLabel="Close thread"
            divider
            colors={colors}
          />

          {/* Parent message */}
          <View style={s.parentSection}>
            <MessageItem
              message={parentMessage}
              isOwn={parentMessage.core.sender.ids.id === currentProfileId}
              isGroupStart
              colors={colors}
              onReactionToggle={onReactionToggle}
              currentProfileId={currentProfileId}
              currentAccountId={currentAccountId}
              hideRole
            />
          </View>

          {/* Reply count */}
          {!loading && replies.length > 0 && (
            <Text style={s.repliesHeader}>
              {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
            </Text>
          )}

          {/* Replies list */}
          {loading ? (
            <View style={s.repliesSkeleton}>
              <ThreadRepliesSkeleton rows={3} colors={colors} />
            </View>
          ) : replies.length === 0 ? (
            <View style={s.center}>
              <Text style={s.emptyTxt}>No replies yet — start the thread!</Text>
            </View>
          ) : (
            <FlatList
              data={replies}
              keyExtractor={(item) => item.ids.id}
              renderItem={({ item }) => (
                <MessageItem
                  message={item}
                  isOwn={item.core.sender.ids.id === currentProfileId}
                  isGroupStart
                  colors={colors}
                  onReactionToggle={onReactionToggle}
                  currentProfileId={currentProfileId}
                  currentAccountId={currentAccountId}
                  isThreadMessage
                  hideRole
                />
              )}
              contentContainerStyle={{ paddingVertical: 8 }}
            />
          )}

          {/* Reply input */}
          <MessageInput
            onSend={handleSend}
            placeholder="Reply in thread…"
            replyTo={parentMessage}
            onCancelReply={onClose}
            orgId={parentMessage?.ids.orgId ?? ''}
            channelId={resolvedChannelId}
            profileId={currentProfileId}
          />
        </View>
      </KeyboardAvoidingView>
    </NativeSheet>
  );
};
