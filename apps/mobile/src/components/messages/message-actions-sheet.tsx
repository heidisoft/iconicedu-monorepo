import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Share,
  Alert,
  Animated,
} from 'react-native';
import { MESSAGE_EDIT_WINDOW_MINUTES, type MessageVM } from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import { EmojiPicker, QUICK_EMOJIS } from './emoji-picker';
import { ReportMessageForm } from './report-message-form';
import type { BlockMemberHandler } from '@/hooks/use-block-member';
import type { ReportMessageHandler } from '@/hooks/use-report-message';
import { NativeSheet } from '@/components/sheets/native-sheet';
import {
  OptionIcon,
  OptionRow,
  optionSheetStyles,
} from '@/components/sheets/option-sheet';
import {
  MessageCircle,
  Bookmark,
  Copy,
  Forward,
  EyeOff,
  Flag,
  Ban,
  Trash2,
  SmilePlus,
  Pin,
  PinOff,
  Quote,
  Mail,
  Pencil,
} from 'lucide-react-native';

/**
 * Sender-only, text-only, not-deleted, within the server's edit window
 * (see MESSAGE_EDIT_WINDOW_MINUTES). This is a UX convenience check only —
 * the server is authoritative and re-validates on PATCH /messages/:id/text.
 */
export function isMessageEditEligible(
  message: MessageVM,
  isOwn: boolean,
  now: number = Date.now(),
): boolean {
  if (!isOwn) return false;
  if (message.core?.type !== 'text') return false;
  const createdAtMs = Date.parse(message.core.createdAt);
  if (Number.isNaN(createdAtMs)) return false;
  const windowMs = MESSAGE_EDIT_WINDOW_MINUTES * 60 * 1000;
  return now - createdAtMs <= windowMs;
}

// Facebook Messenger-style quick reactions
const QUICK_REACTIONS = QUICK_EMOJIS;

type MessageActionsSheetProps = {
  visible: boolean;
  message: MessageVM | null;
  isOwn: boolean;
  /** When true, hides reactions, thread reply, and destructive actions (supervised read-only mode). */
  isReadOnly?: boolean;
  /** Reactions and thread replies can each be off in a channel people take part in. */
  canReact?: boolean;
  canReply?: boolean;
  onClose: () => void;
  onReact: (messageId: string, emoji: string) => void;
  onThread: (message: MessageVM) => void;
  onDelete: (messageId: string) => void;
  onSave?: (messageId: string, saved: boolean) => void;
  onHide?: (messageId: string) => void;
  /**
   * Gated by `enableMessagePinning` and decided by the caller: people with
   * `messages.moderate`, and educators, who may pin in channels they belong to.
   * The API checks again and enforces the 25-active-pins cap; its errors surface
   * from `onTogglePin` via `Alert`.
   */
  enablePinning?: boolean;
  /** `messages.moderate`: may delete other people's messages. The API checks again. */
  canModerate?: boolean;
  isPinned?: boolean;
  onTogglePin?: (messageId: string, nextPinned: boolean) => Promise<void> | void;
  /** When provided (feature-flag gated by the caller), shows a "Quote reply" row. */
  onQuoteReply?: (message: MessageVM) => void;
  /** When provided (feature-flag gated by the caller), shows a "Mark unread" row. */
  onMarkUnread?: (message: MessageVM) => void;
  /** Hides the "Mark unread" row when the channel is already showing as unread. */
  isChannelUnread?: boolean;
  onEdit?: (message: MessageVM) => void;
  /** When provided (feature-flag gated by the caller), shows a "Report message" row. */
  onReport?: ReportMessageHandler;
  /** When provided, offers to block a parent or tutor; staff and students can't be. */
  onBlock?: BlockMemberHandler;
};

// ─── Animated reaction bubble (Facebook Messenger style) ──────────────────────

function ReactionBubble({
  emoji,
  onPress,
  colors,
}: {
  emoji: string;
  onPress: (e: string) => void;
  colors: AppColors;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePress = useCallback(() => {
    // Trigger callback immediately, animate simultaneously
    onPress(emoji);
    Animated.sequence([
      Animated.spring(scale, {
        toValue: 1.5,
        useNativeDriver: true,
        damping: 4,
        stiffness: 350,
      }),
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        damping: 10,
        stiffness: 200,
      }),
    ]).start();
  }, [emoji, onPress, scale]);

  return (
    <TouchableOpacity onPress={handlePress} activeOpacity={0.75}>
      <Animated.View
        style={[
          bubbleStyles.bubble,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
          { transform: [{ scale }] },
        ]}
      >
        <Text style={bubbleStyles.emoji}>{emoji}</Text>
      </Animated.View>
    </TouchableOpacity>
  );
}

const bubbleStyles = StyleSheet.create({
  bubble: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: { fontSize: 26 },
});

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    reactionsRow: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingBottom: 18,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: C.border,
      justifyContent: 'space-around',
      alignItems: 'center',
    },
    moreEmojiBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: C.inputBg,
      borderWidth: 1,
      borderColor: C.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}

// ─── Component ────────────────────────────────────────────────────────────────

export const MessageActionsSheet: React.FC<MessageActionsSheetProps> = ({
  visible,
  message,
  isOwn,
  isReadOnly = false,
  canReact = true,
  canReply = true,
  onClose,
  onReact,
  onThread,
  onDelete,
  onSave,
  onHide,
  enablePinning = false,
  canModerate = false,
  isPinned = false,
  onTogglePin,
  onQuoteReply,
  onMarkUnread,
  isChannelUnread = false,
  onEdit,
  onReport,
  onBlock,
}) => {
  const { colors } = useTheme();
  const s = React.useMemo(() => makeStyles(colors), [colors]);
  const [emojiPickerVisible, setEmojiPickerVisible] = useState(false);
  const [reporting, setReporting] = useState(false);
  useEffect(() => {
    setEmojiPickerVisible(false);
    setReporting(false);
  }, [visible, message?.ids.id]);
  const [saved, setSaved] = useState(false);
  const [pinning, setPinning] = useState(false);
  const messageId = message?.ids.id;
  const isMessageSaved =
    (message?.state as { isSaved?: boolean } | undefined)?.isSaved ?? false;

  // Sync saved state when the message changes
  useEffect(() => {
    setSaved(isMessageSaved);
  }, [messageId, isMessageSaved]);

  // Reset in-flight pin state when the message changes
  useEffect(() => {
    setPinning(false);
  }, [messageId]);

  const handleReact = useCallback(
    (emoji: string) => {
      if (!message) return;
      onReact(message.ids.id, emoji);
      onClose();
    },
    [message, onReact, onClose],
  );

  const handleThread = useCallback(() => {
    if (!message) return;
    onThread(message);
    onClose();
  }, [message, onThread, onClose]);

  const handleQuoteReply = useCallback(() => {
    if (!message) return;
    onQuoteReply?.(message);
    onClose();
  }, [message, onQuoteReply, onClose]);

  const handleMarkUnread = useCallback(() => {
    if (!message) return;
    onMarkUnread?.(message);
    onClose();
  }, [message, onMarkUnread, onClose]);

  const handleEdit = useCallback(() => {
    if (!message) return;
    onEdit?.(message);
    onClose();
  }, [message, onEdit, onClose]);

  const handleSave = useCallback(() => {
    if (!message) return;
    const next = !saved;
    setSaved(next);
    onSave?.(message.ids.id, next);
    onClose();
  }, [message, saved, onSave, onClose]);

  const handleTogglePin = useCallback(async () => {
    if (!message || !onTogglePin || pinning) return;
    const next = !isPinned;
    setPinning(true);
    try {
      await onTogglePin(message.ids.id, next);
      onClose();
    } catch (error) {
      Alert.alert(
        next ? 'Unable to pin message' : 'Unable to unpin message',
        error instanceof Error
          ? error.message
          : 'Something went wrong. Please try again.',
      );
    } finally {
      setPinning(false);
    }
  }, [message, onTogglePin, pinning, isPinned, onClose]);

  const handleCopyText = useCallback(async () => {
    const text = (message as { content?: { text?: string } })?.content?.text ?? '';
    if (text) {
      await Share.share({ message: text });
    }
    onClose();
  }, [message, onClose]);

  const handleForward = useCallback(async () => {
    const text = (message as { content?: { text?: string } })?.content?.text ?? '';
    if (text) {
      await Share.share({ message: text });
    } else {
      onClose();
    }
  }, [message, onClose]);

  const handleHide = useCallback(() => {
    if (!message) return;
    onHide?.(message.ids.id);
    onClose();
  }, [message, onHide, onClose]);

  const handleDelete = useCallback(() => {
    if (!message) return;
    Alert.alert(
      'Delete message?',
      'This action cannot be undone. This message will be permanently deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            onDelete(message.ids.id);
            onClose();
          },
        },
      ],
    );
  }, [message, onDelete, onClose]);

  const sender = message?.core.sender;
  const canBlock =
    !isOwn && !!onBlock && (sender?.kind === 'guardian' || sender?.kind === 'educator');
  const senderName = sender?.profile.displayName || 'this person';
  const handleBlock = () => {
    if (!sender || !onBlock) return;
    Alert.alert(
      `Block ${senderName}?`,
      'You won’t see what they post in the community, and neither of you can message the other directly. Class channels stay as they are. They aren’t told. You can undo this in Your community.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            onClose();
            onBlock(sender.ids.id).catch((error: unknown) =>
              Alert.alert(
                'Could not block them',
                error instanceof Error
                  ? error.message
                  : 'Something went wrong. Please try again.',
              ),
            );
          },
        },
      ],
    );
  };

  const textContent = (message as { content?: { text?: string } })?.content?.text ?? '';
  const canEdit = !isReadOnly && !!message && isMessageEditEligible(message, isOwn);

  if (!message) return null;

  return (
    <>
      {/* Stays content-sized when the picker swaps in, so it opens as small as
          the picker under a message rather than taking the whole screen. */}
      <NativeSheet visible={visible} onClose={onClose}>
        {emojiPickerVisible ? (
          <EmojiPicker
            visible
            embedded
            onClose={() => setEmojiPickerVisible(false)}
            onEmojiSelect={handleReact}
          />
        ) : reporting && onReport ? (
          <ReportMessageForm
            colors={colors}
            onSend={(reason, note) => onReport(message.ids.id, reason, note)}
            onBack={() => setReporting(false)}
            onDone={onClose}
          />
        ) : (
          <>
            {/* Quick reactions — hidden in read-only mode */}
            {!isReadOnly && canReact && (
              <View style={s.reactionsRow}>
                {QUICK_REACTIONS.map((e) => (
                  <ReactionBubble
                    key={e}
                    emoji={e}
                    onPress={handleReact}
                    colors={colors}
                  />
                ))}
                <TouchableOpacity
                  style={s.moreEmojiBtn}
                  onPress={() => setEmojiPickerVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="More reactions"
                >
                  <SmilePlus size={22} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            )}

            <View style={optionSheetStyles.body}>
              {!isReadOnly && canReply && (
                <OptionRow
                  leading={
                    <OptionIcon Icon={MessageCircle} tone="periwinkle" colors={colors} />
                  }
                  label="Reply in thread"
                  onPress={handleThread}
                  colors={colors}
                />
              )}
              {!isReadOnly && !!onQuoteReply && (
                <OptionRow
                  leading={<OptionIcon Icon={Quote} tone="periwinkle" colors={colors} />}
                  label="Quote reply"
                  onPress={handleQuoteReply}
                  colors={colors}
                />
              )}
              {!isReadOnly && !!onMarkUnread && !isOwn && !isChannelUnread && (
                <OptionRow
                  leading={<OptionIcon Icon={Mail} tone="periwinkle" colors={colors} />}
                  label="Mark unread"
                  onPress={handleMarkUnread}
                  colors={colors}
                />
              )}
              {canEdit && (
                <OptionRow
                  leading={<OptionIcon Icon={Pencil} tone="lime" colors={colors} />}
                  label="Edit message"
                  onPress={handleEdit}
                  colors={colors}
                />
              )}
              <OptionRow
                leading={<OptionIcon Icon={Bookmark} tone="peach" colors={colors} />}
                label={saved ? 'Saved' : 'Save message'}
                selected={saved}
                trailing="check"
                onPress={handleSave}
                colors={colors}
              />
              {enablePinning && (
                <OptionRow
                  leading={
                    <OptionIcon
                      Icon={isPinned ? PinOff : Pin}
                      tone="peach"
                      colors={colors}
                    />
                  }
                  label={
                    pinning
                      ? isPinned
                        ? 'Unpinning…'
                        : 'Pinning…'
                      : isPinned
                        ? 'Unpin message'
                        : 'Pin message'
                  }
                  accessibilityLabel={isPinned ? 'Unpin message' : 'Pin message'}
                  disabled={pinning}
                  onPress={() => {
                    void handleTogglePin();
                  }}
                  colors={colors}
                />
              )}
              {!!textContent && (
                <>
                  <OptionRow
                    leading={<OptionIcon Icon={Copy} tone="neutral" colors={colors} />}
                    label="Copy text"
                    onPress={handleCopyText}
                    colors={colors}
                  />
                  <OptionRow
                    leading={<OptionIcon Icon={Forward} tone="neutral" colors={colors} />}
                    label="Forward"
                    onPress={handleForward}
                    colors={colors}
                  />
                </>
              )}
              {!isReadOnly && isOwn && !!onHide && (
                <OptionRow
                  leading={<OptionIcon Icon={EyeOff} tone="neutral" colors={colors} />}
                  label="Hide message"
                  onPress={handleHide}
                  colors={colors}
                />
              )}
              {/* Offered even in a conversation they can only read. */}
              {!isOwn && !!onReport && (
                <OptionRow
                  leading={<OptionIcon Icon={Flag} tone="danger" colors={colors} />}
                  label="Report message"
                  onPress={() => setReporting(true)}
                  colors={colors}
                />
              )}
              {canBlock && (
                <OptionRow
                  leading={<OptionIcon Icon={Ban} tone="danger" colors={colors} />}
                  label={`Block ${senderName}`}
                  onPress={handleBlock}
                  colors={colors}
                />
              )}
              {((isOwn && !isReadOnly) || canModerate) && (
                <OptionRow
                  leading={<OptionIcon Icon={Trash2} tone="danger" colors={colors} />}
                  label="Delete message"
                  destructive
                  onPress={handleDelete}
                  colors={colors}
                />
              )}
            </View>
          </>
        )}
      </NativeSheet>
    </>
  );
};
