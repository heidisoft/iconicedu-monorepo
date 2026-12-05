import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useCollapsibleHeaderScroll } from '@/hooks/use-collapsible-header';
import {
  ActivityIndicator,
  Linking,
  AppState,
  FlatList,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  BriefcaseBusiness,
  ExternalLink,
  FileText,
  GraduationCap,
  LifeBuoy,
  MoreVertical,
  MessageSquare,
  Pause,
  Play,
  Presentation,
  ShieldUser,
  Sparkles,
  User,
} from 'lucide-react-native';
import type {
  AudioRecordingMessageVM,
  FileAttachmentVM,
  FileMessageVM,
  ImageAttachmentVM,
  ImageMessageVM,
  LinkPreviewMessageVM,
  MessageMentionVM,
  MessageVM,
} from '@iconicedu/shared-types';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import type { AudioStatus } from 'expo-audio';
import * as WebBrowser from 'expo-web-browser';
import { useTheme } from '@/providers/theme-provider';
import type { MessageListProps } from '@/components/messages/message-list';
import {
  findLatestUnreadIncomingMessageId,
  findThreadParentMessageId,
} from '@/components/messages/message-list';
import {
  areMessagesInSameVisualGroup,
  computeMessageGroupPositions,
} from '@/components/messages/message-grouping';
import {
  applyOptimisticReaction,
  mergeLatestThreadPage,
  selectVisibleThreadReplies,
} from '@/components/messages/thread-comment-utils';
import { useThreadReplyFocusState } from '@/components/messages/thread-reply-focus';
import {
  ThreadBranch,
  threadLineContinues,
  type ThreadBranchGeometry,
} from '@/components/messages/thread-branch';
import { usePullToRefreshIndicator } from '@/hooks/use-pull-to-refresh-indicator';
import {
  findInlineUnreadStartIndex,
  MessageAvatar,
  RichMessageContent,
  SocialBar,
  VisibilityBadge,
  getAvatarInfo,
  isEmojiOnlyText,
  isRichMessageType,
} from '@/components/messages/message-item';
import {
  ChatImageViewer,
  type ChatImageViewerItem,
} from '@/components/messages/chat-image-viewer';
import { ChatPdfViewer } from '@/components/messages/chat-pdf-viewer';
import { PendingMessageRow } from '@/components/messages/pending-message-row';
import {
  FeedConversationSkeleton,
  FeedOlderPostsSkeleton,
  FeedThreadRepliesSkeleton,
} from '@/components/messages/conversation-skeletons';
import { LoadEarlierControl } from '@/components/messages/load-earlier-control';
import {
  ConversationReveal,
  animateNextLayout,
} from '@/components/messages/conversation-reveal';
import type { AttachmentPayload } from '@/components/messages/attachment-sheet';
import type { MessageAudienceParticipant } from '@/components/messages/message-visibility';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import { openMessageLink, splitMessageTextByLinks } from '@/lib/messages/link-opening';
import {
  parseMessageLines,
  messageTextHasListLines,
} from '@/lib/messages/list-formatting';
import {
  useOnlineProfileIds,
  type PresenceDisplayStatus,
} from '@/hooks/use-online-profile-ids';
import { fetchThreadMessages } from '@/lib/api/queries';
import { useMarkRead } from '@/hooks/use-mark-read';
import { supabase } from '@/lib/supabase/client';
import { ReplyReferenceBlock } from '@/components/messages/reply-reference-block';
import { useTourMessageAnchor } from '@/components/tour/tour-message-target';
import { isOutsideMessageAudience } from '@iconicedu/utils';

const CHANNEL_FILES_BUCKET = 'channel-files';

// Classroom feed palette. Aligned to the shared forest-green + pastel tokens in
// @/lib/theme, with a dark variant so the feed follows the app theme.
type FeedColors = {
  page: string;
  text: string;
  muted: string;
  border: string;
  blue: string;
  warn: string;
  bubbleOther: string;
  bubbleOwn: string;
};

const FEED_LIGHT: FeedColors = {
  page: '#ffffff',
  text: '#1f2a26',
  muted: '#6b7469',
  border: '#e4e6dd',
  blue: '#25493c',
  warn: '#b45309',
  bubbleOther: '#eceffa',
  bubbleOwn: '#e2f0e2',
};

const FEED_DARK: FeedColors = {
  page: '#1c211d',
  text: '#f3f5f0',
  muted: '#a0a89c',
  border: '#2c332b',
  blue: '#8fbfa6',
  warn: '#e8b06a',
  bubbleOther: '#262b3a',
  bubbleOwn: '#233026',
};

const FEED = {
  gap: 16,
  radius: 12,
  avatar: 44,
  commentAvatar: 28,
};

function isPdfAttachment(input: {
  name?: string | null;
  mimeType?: string | null;
}): boolean {
  const mimeType = input.mimeType?.toLowerCase() ?? '';
  const name = input.name?.toLowerCase() ?? '';
  return mimeType === 'application/pdf' || name.endsWith('.pdf');
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1_048_576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function formatMs(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function findUnreadStartMessageId(input: {
  messages: MessageVM[];
  lastReadMessageId?: string | null;
  lastReadAt?: string | null;
  unreadCount?: number;
  currentProfileId?: string;
  manuallyUnreadFromMessageId?: string | null;
}): string | null {
  const {
    messages,
    lastReadMessageId,
    lastReadAt,
    unreadCount,
    currentProfileId,
    manuallyUnreadFromMessageId,
  } = input;
  const normalizedUnreadCount = Math.max(0, unreadCount ?? 0);
  if (messages.length === 0) return null;

  const findIncomingId = (startIndex: number): string | null => {
    for (let index = startIndex; index < messages.length; index += 1) {
      const message = messages[index];
      if (!currentProfileId || message.core.sender.ids.id !== currentProfileId) {
        return message.ids.id;
      }
    }
    return null;
  };

  // A manual "mark unread" carries an explicit anchor — the message the user
  // selected — which takes priority over the read-position heuristics below.
  // Those all walk forward from lastReadMessageId/lastReadAt, which manual
  // unread never moves, so they'd otherwise find nothing to show.
  if (manuallyUnreadFromMessageId) {
    const anchorIndex = messages.findIndex(
      (message) => message.ids.id === manuallyUnreadFromMessageId,
    );
    if (anchorIndex >= 0) return manuallyUnreadFromMessageId;
  }

  if (lastReadMessageId) {
    const lastReadIndex = messages.findIndex(
      (message) => message.ids.id === lastReadMessageId,
    );
    if (lastReadIndex >= 0) return findIncomingId(lastReadIndex + 1);
  }

  if (lastReadAt) {
    const lastReadAtTime = new Date(lastReadAt).getTime();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (new Date(messages[index]!.core.createdAt).getTime() <= lastReadAtTime) {
        return findIncomingId(index + 1);
      }
    }
    return findIncomingId(0);
  }

  if (normalizedUnreadCount <= 0) return null;
  return findIncomingId(Math.max(0, messages.length - normalizedUnreadCount));
}

const FONT = {
  body: 15,
  bodyLine: 20,
  emoji: 36,
  emojiLine: 42,
  title: 14,
  titleLine: 17,
  meta: 13,
  metaLine: 16,
  small: 12,
  smallLine: 15,
};

type FeedMessageListProps = MessageListProps;
type FeedMessageGroup = {
  id: string;
  messages: MessageVM[];
};

function getMessageText(message: MessageVM): string {
  return (message as { content?: { text?: string } }).content?.text ?? '';
}

function getMentions(message: MessageVM): MessageMentionVM[] | undefined {
  return (message as { content?: { mentions?: MessageMentionVM[] } }).content?.mentions;
}

export function buildFeedMessageGroups(messages: MessageVM[]): FeedMessageGroup[] {
  return messages.reduce<FeedMessageGroup[]>((groups, message) => {
    const previousGroup = groups[groups.length - 1];
    const previousMessage =
      previousGroup?.messages[previousGroup.messages.length - 1] ?? null;

    const canJoinPreviousGroup =
      previousGroup &&
      previousMessage &&
      areMessagesInSameVisualGroup(previousMessage, message, previousGroup.messages[0]);

    if (canJoinPreviousGroup) {
      previousGroup.messages.push(message);
      previousGroup.id = `${previousGroup.messages[0]!.ids.id}:${message.ids.id}`;
      return groups;
    }

    groups.push({ id: message.ids.id, messages: [message] });
    return groups;
  }, []);
}

function getRoleLabel(kind?: string | null): string {
  if (kind === 'guardian') return 'Parent';
  if (kind === 'child') return 'Student';
  if (kind === 'staff') return 'Support';
  if (kind === 'educator') return 'Tutor';
  if (kind === 'system') return 'System';
  return 'Member';
}

const ROLE_ICON_MAP = {
  educator: Presentation,
  guardian: ShieldUser,
  child: User,
  staff: BriefcaseBusiness,
  system: Sparkles,
} as const;

function getRoleIcon(kind?: string | null) {
  return ROLE_ICON_MAP[kind as keyof typeof ROLE_ICON_MAP] ?? User;
}

function formatFeedDate(iso: string): string {
  const date = new Date(iso);
  const dateText = date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeText = date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${dateText} / ${timeText}`;
}

function formatRelative(iso: string): string {
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w ago`;
}

function buildSegments(text: string, mentions?: MessageMentionVM[]) {
  if (!mentions?.length) return [{ kind: 'text' as const, value: text }];
  const parts: Array<{ kind: 'text' | 'mention'; value: string }> = [];
  const sorted = [...mentions].sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const mention of sorted) {
    if (mention.start > cursor) {
      parts.push({ kind: 'text', value: text.slice(cursor, mention.start) });
    }
    parts.push({ kind: 'mention', value: mention.displayName });
    cursor = mention.end;
  }
  if (cursor < text.length) parts.push({ kind: 'text', value: text.slice(cursor) });
  return parts;
}

function FeedTextLine({
  text,
  mentions,
  size,
  lineHeight,
  color,
  mentionColor,
  style,
}: {
  text: string;
  mentions?: MessageMentionVM[];
  size: number;
  lineHeight: number;
  color: string;
  mentionColor: string;
  style?: object;
}) {
  const renderTextParts = (value: string, keyPrefix: string) =>
    splitMessageTextByLinks(value).map((part, index) =>
      part.kind === 'link' ? (
        <Text
          key={`${keyPrefix}-${index}`}
          accessibilityRole="link"
          style={{ color: mentionColor, textDecorationLine: 'underline' }}
          onPress={() => openMessageLink(part.url)}
        >
          {part.value}
        </Text>
      ) : (
        <Text key={`${keyPrefix}-${index}`}>{part.value}</Text>
      ),
    );

  return (
    <Text style={[stylesLight.feedText, { color, fontSize: size, lineHeight }, style]}>
      {buildSegments(text, mentions).map((segment, index) =>
        segment.kind === 'mention' ? (
          <Text key={index} style={{ color: mentionColor, fontWeight: '700' }}>
            {segment.value}
          </Text>
        ) : (
          renderTextParts(segment.value, String(index))
        ),
      )}
    </Text>
  );
}

function FeedText({
  text,
  mentions,
  size = FONT.body,
  lineHeight = FONT.bodyLine,
  color,
  mentionColor,
}: {
  text: string;
  mentions?: MessageMentionVM[];
  size?: number;
  lineHeight?: number;
  color: string;
  mentionColor: string;
}) {
  if (!messageTextHasListLines(text)) {
    return (
      <FeedTextLine
        text={text}
        mentions={mentions}
        size={size}
        lineHeight={lineHeight}
        color={color}
        mentionColor={mentionColor}
      />
    );
  }

  // Block render: bullet/numbered lines get a marker + indentation. Mentions
  // aren't remapped onto list lines here (an edge case — mentions can't be
  // authored alongside list formatting on this branch).
  const lines = parseMessageLines(text);
  return (
    <View style={{ gap: 2 }}>
      {lines.map((line, i) => {
        if (line.kind === 'plain') {
          if (!line.content) return <View key={i} style={{ height: 8 }} />;
          return (
            <FeedTextLine
              key={i}
              text={line.content}
              mentions={mentions}
              size={size}
              lineHeight={lineHeight}
              color={color}
              mentionColor={mentionColor}
            />
          );
        }
        return (
          <View
            key={i}
            testID="message-list-row"
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
          >
            <Text
              testID="message-list-marker"
              style={[
                stylesLight.feedText,
                { color, fontSize: size, lineHeight },
                // feedText is `width: '100%'`; on the marker that took the whole
                // row and left the item text zero-width. Size it to itself.
                {
                  width: 'auto',
                  maxWidth: undefined,
                  minWidth: 16,
                  flexGrow: 0,
                  flexShrink: 0,
                },
              ]}
            >
              {line.kind === 'bullet' ? '•' : `${line.number}.`}
            </Text>
            <View testID="message-list-row-body" style={{ flex: 1, minWidth: 0 }}>
              <FeedTextLine
                text={line.content}
                size={size}
                lineHeight={lineHeight}
                color={color}
                mentionColor={mentionColor}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function FeedHeader({
  message,
  compact = false,
  presenceStatus,
  onProfilePress,
  onMorePress,
  currentProfileId,
  audienceParticipants,
}: {
  message: MessageVM;
  compact?: boolean;
  presenceStatus?: PresenceDisplayStatus | null;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  onMorePress?: (message: MessageVM) => void;
  currentProfileId?: string;
  audienceParticipants?: MessageAudienceParticipant[];
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const senderName = message.core.sender.profile.displayName;
  const { url, seed } = getAvatarInfo(message);
  const RoleIcon = getRoleIcon(message.core.sender.kind);
  const handleProfilePress = () => onProfilePress?.(message.core.sender);
  return (
    <View style={styles.headerRow}>
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={handleProfilePress}
        disabled={!onProfilePress}
        accessibilityLabel={`${senderName} profile avatar`}
      >
        <MessageAvatar
          name={senderName}
          src={url}
          seed={seed}
          role={message.core.sender.kind}
          presence={message.core.sender.presence}
          presenceStatus={presenceStatus}
          size={compact ? FEED.commentAvatar : FEED.avatar}
          badgeSizeOverride={compact ? 11 : 18}
        />
      </TouchableOpacity>
      <View style={styles.headerText}>
        <View style={styles.headerTitleRow}>
          <View style={styles.headerIdentity}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={handleProfilePress}
              disabled={!onProfilePress}
              style={styles.senderNameButton}
              accessibilityLabel={`${senderName} profile name`}
            >
              <Text
                style={[
                  styles.senderName,
                  { color: colors.text },
                  compact && styles.commentSenderName,
                ]}
                numberOfLines={1}
              >
                {senderName}
              </Text>
            </TouchableOpacity>
            <View style={styles.roleRow}>
              <RoleIcon size={13} color={colors.textMuted} strokeWidth={2} />
              <Text
                style={[
                  styles.roleText,
                  { color: colors.textMuted },
                  compact && styles.commentRoleText,
                ]}
                numberOfLines={1}
              >
                {getRoleLabel(message.core.sender.kind)}
              </Text>
            </View>
          </View>
          <View style={styles.headerRight}>
            <View style={styles.headerTimeRow}>
              <Text
                style={[styles.timestamp, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {compact
                  ? formatRelative(message.core.createdAt)
                  : formatFeedDate(message.core.createdAt)}
              </Text>
              {!compact && (
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => onMorePress?.(message)}
                  disabled={!onMorePress}
                  accessibilityLabel="More message actions"
                  hitSlop={8}
                >
                  <MoreVertical size={21} color={colors.text} />
                </TouchableOpacity>
              )}
            </View>
            {!compact ? (
              <View style={styles.visibilityBadgeSlot}>
                <VisibilityBadge
                  message={message}
                  colors={colors}
                  currentProfileId={currentProfileId}
                  audienceParticipants={audienceParticipants}
                />
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

function getImageAttachments(message: MessageVM): ImageAttachmentVM[] {
  if (message.core.type !== 'image') return [];
  const imageMessage = message as ImageMessageVM;
  return imageMessage.attachments?.length
    ? imageMessage.attachments
    : imageMessage.attachment
      ? [imageMessage.attachment]
      : [];
}

function FeedImageGrid({
  message,
  onSendAnnotation,
}: {
  message: MessageVM;
  onSendAnnotation?: (attachment: AttachmentPayload) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const attachments = getImageAttachments(message);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);

  useEffect(() => {
    const withPaths = attachments.filter((attachment) => attachment.storagePath);
    if (!withPaths.length) return;

    let cancelled = false;
    Promise.all(
      withPaths.map(async (attachment) => {
        const { data, error } = await supabase.storage
          .from(CHANNEL_FILES_BUCKET)
          .createSignedUrl(attachment.storagePath!, 3600);
        if (!error && data?.signedUrl) {
          return [attachment.storagePath!, data.signedUrl] as [string, string];
        }
        return null;
      }),
    ).then((entries) => {
      if (cancelled) return;
      setSignedUrls(
        Object.fromEntries(entries.filter((entry): entry is [string, string] => !!entry)),
      );
    });

    return () => {
      cancelled = true;
    };
  }, [attachments]);

  if (!attachments.length) return null;

  const sourceFor = (attachment: ImageAttachmentVM) =>
    attachment.storagePath
      ? (signedUrls[attachment.storagePath] ?? attachment.url)
      : attachment.url;
  const viewerItems: ChatImageViewerItem[] = attachments.map((attachment, index) => ({
    key: attachment.storagePath ?? attachment.url ?? `${message.ids.id}-${index}`,
    originalUrl: attachment.url,
    previewUrl: sourceFor(attachment),
    storagePath: attachment.storagePath ?? null,
    filename: attachment.name ?? null,
    mimeType: 'image/*',
  }));
  const openViewer = (index: number) => {
    setViewerIndex(index);
    setViewerVisible(true);
  };

  if (attachments.length === 1) {
    const first = attachments[0]!;
    return (
      <>
        <TouchableOpacity
          testID="feed-image-grid-single"
          style={styles.singleImageWrap}
          activeOpacity={0.9}
          onPress={() => openViewer(0)}
          accessibilityLabel={`View ${first.name} full size`}
        >
          <Image
            source={{ uri: sourceFor(first) }}
            style={styles.singleImage}
            resizeMode="cover"
          />
        </TouchableOpacity>
        <ChatImageViewer
          visible={viewerVisible}
          items={viewerItems}
          initialIndex={viewerIndex}
          colors={colors}
          onClose={() => setViewerVisible(false)}
          onSend={onSendAnnotation}
        />
      </>
    );
  }

  if (attachments.length === 2) {
    return (
      <View testID="feed-image-grid-two" style={styles.twoImageGrid}>
        {attachments.map((attachment, index) => (
          <TouchableOpacity
            key={`${attachment.storagePath ?? attachment.url}-${index}`}
            style={styles.twoImage}
            activeOpacity={0.9}
            onPress={() => openViewer(index)}
            accessibilityLabel={`View ${attachment.name} full size`}
          >
            <Image
              source={{ uri: sourceFor(attachment) }}
              style={styles.mediaFill}
              resizeMode="cover"
            />
          </TouchableOpacity>
        ))}
        <ChatImageViewer
          visible={viewerVisible}
          items={viewerItems}
          initialIndex={viewerIndex}
          colors={colors}
          onClose={() => setViewerVisible(false)}
          onSend={onSendAnnotation}
        />
      </View>
    );
  }

  const visible = attachments.slice(0, 5);
  const overflow = Math.max(0, attachments.length - 4);
  return (
    <View testID="feed-image-grid-collage" style={styles.collageGrid}>
      <TouchableOpacity
        style={styles.collageLarge}
        activeOpacity={0.9}
        onPress={() => openViewer(0)}
        accessibilityLabel={`View ${visible[0]!.name} full size`}
      >
        <Image
          source={{ uri: sourceFor(visible[0]!) }}
          style={styles.mediaFill}
          resizeMode="cover"
        />
      </TouchableOpacity>
      <View style={styles.collageSmallGrid}>
        {visible.slice(1, 5).map((attachment, index) => {
          const isOverflowTile = index === 3 && overflow > 0;
          return (
            <TouchableOpacity
              key={`${attachment.storagePath ?? attachment.url}-${index}`}
              style={styles.collageSmallWrap}
              activeOpacity={0.9}
              onPress={() => openViewer(index + 1)}
              accessibilityLabel={`View ${attachment.name} full size`}
            >
              <Image
                source={{ uri: sourceFor(attachment) }}
                style={styles.collageSmall}
                resizeMode="cover"
              />
              {isOverflowTile ? (
                <View style={styles.overflowOverlay}>
                  <Text style={styles.overflowText}>{`${overflow}+`}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>
      <ChatImageViewer
        visible={viewerVisible}
        items={viewerItems}
        initialIndex={viewerIndex}
        colors={colors}
        onClose={() => setViewerVisible(false)}
        onSend={onSendAnnotation}
      />
    </View>
  );
}

function getFileAttachments(message: MessageVM): FileAttachmentVM[] {
  if (message.core.type !== 'file') return [];
  const fileMessage = message as FileMessageVM;
  return fileMessage.attachments?.length
    ? fileMessage.attachments
    : fileMessage.attachment
      ? [fileMessage.attachment]
      : [];
}

function FeedFileAttachments({
  message,
  onSendAnnotation,
}: {
  message: MessageVM;
  onSendAnnotation?: (attachment: AttachmentPayload) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const attachments = getFileAttachments(message);
  const [openingFile, setOpeningFile] = useState<string | null>(null);
  const [pdfViewerDocument, setPdfViewerDocument] = useState<{
    url: string;
    storagePath?: string | null;
    filename?: string | null;
  } | null>(null);

  const handleOpen = useCallback(
    async (attachment: FileAttachmentVM) => {
      const key = attachment.storagePath ?? attachment.url;
      if (openingFile === key) return;
      if (isPdfAttachment(attachment)) {
        setPdfViewerDocument({
          url: attachment.url,
          storagePath: attachment.storagePath,
          filename: attachment.name,
        });
        return;
      }
      setOpeningFile(key);
      try {
        let openUrl = attachment.url;
        if (attachment.storagePath) {
          const { data, error } = await supabase.storage
            .from(CHANNEL_FILES_BUCKET)
            .createSignedUrl(attachment.storagePath, 300);
          if (error || !data?.signedUrl) throw new Error();
          openUrl = data.signedUrl;
        }
        await WebBrowser.openBrowserAsync(openUrl, {
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        });
      } catch {
        await Linking.openURL(attachment.url).catch(() => null);
      } finally {
        setOpeningFile(null);
      }
    },
    [openingFile],
  );

  if (!attachments.length) return null;

  return (
    <>
      <View
        style={[
          styles.fileCard,
          { borderColor: colors.border, backgroundColor: colors.card },
        ]}
      >
        {attachments.map((attachment, index) => {
          const key = attachment.storagePath ?? attachment.url;
          const isOpening = openingFile === key;
          return (
            <TouchableOpacity
              key={`${key}-${index}`}
              style={[
                styles.fileRow,
                index > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                },
              ]}
              activeOpacity={0.75}
              disabled={isOpening}
              onPress={() => handleOpen(attachment)}
              accessibilityLabel={`Open ${attachment.name}`}
            >
              <View style={[styles.fileIcon, { backgroundColor: colors.tealBg }]}>
                {isOpening ? (
                  <ActivityIndicator size="small" color={colors.teal} />
                ) : (
                  <FileText size={20} color={colors.teal} />
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}
                  numberOfLines={1}
                >
                  {attachment.name}
                </Text>
                {!!attachment.size && (
                  <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 1 }}>
                    {formatFileSize(attachment.size)}
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
      {!!pdfViewerDocument && (
        <ChatPdfViewer
          visible={!!pdfViewerDocument}
          url={pdfViewerDocument.url}
          storagePath={pdfViewerDocument.storagePath}
          filename={pdfViewerDocument.filename}
          colors={colors}
          onClose={() => setPdfViewerDocument(null)}
          onSend={onSendAnnotation}
        />
      )}
    </>
  );
}

function FeedLinkPreview({ message }: { message: MessageVM }) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  if (message.core.type !== 'link-preview') return null;
  const linkMessage = message as LinkPreviewMessageVM;
  if (!linkMessage.link) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      style={[
        styles.linkCard,
        { borderColor: colors.border, backgroundColor: colors.card },
      ]}
      onPress={() => openMessageLink(linkMessage.link.url)}
      accessibilityLabel={`Open link: ${linkMessage.link.title}`}
    >
      {!!linkMessage.link.imageUrl && (
        <Image
          source={{ uri: linkMessage.link.imageUrl }}
          style={styles.linkImage}
          resizeMode="cover"
        />
      )}
      <View style={styles.linkBody}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.linkTitle, { color: colors.text }]} numberOfLines={1}>
            {linkMessage.link.title}
          </Text>
          {!!linkMessage.link.description && (
            <Text
              style={[styles.linkDescription, { color: colors.textMuted }]}
              numberOfLines={2}
            >
              {linkMessage.link.description}
            </Text>
          )}
          <Text style={[styles.linkSite, { color: colors.textFaint }]} numberOfLines={1}>
            {linkMessage.link.siteName || linkMessage.link.url}
          </Text>
        </View>
        <ExternalLink size={17} color={colors.textMuted} />
      </View>
    </TouchableOpacity>
  );
}

function FeedAudioPlayer({ message }: { message: AudioRecordingMessageVM }) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const audioMessage = message as AudioRecordingMessageVM;
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(
    (audioMessage.audio.durationSeconds ?? 0) * 1000,
  );
  const playerRef = React.useRef<AudioPlayer | null>(null);
  const subRef = React.useRef<{ remove(): void } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const storagePath = audioMessage.audio.storagePath;
    if (!storagePath) return;
    supabase.storage
      .from(CHANNEL_FILES_BUCKET)
      .createSignedUrl(storagePath, 3600)
      .then(({ data, error }) => {
        if (!cancelled && !error && data?.signedUrl) setSignedUrl(data.signedUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [audioMessage.audio.storagePath]);

  useEffect(
    () => () => {
      subRef.current?.remove();
      playerRef.current?.pause();
      playerRef.current?.remove?.();
    },
    [],
  );

  const handlePress = useCallback(async () => {
    const url = signedUrl ?? audioMessage.audio.url;
    if (!url) return;
    if (playerRef.current) {
      if (isPlaying) {
        playerRef.current.pause();
      } else {
        playerRef.current.play();
      }
      return;
    }
    setLoading(true);
    try {
      await setAudioModeAsync({ playsInSilentMode: true });
      const player = createAudioPlayer({ uri: url });
      subRef.current = player.addListener(
        'playbackStatusUpdate',
        (status: AudioStatus) => {
          setIsPlaying(status.playing);
          setPositionMs(Math.round(status.currentTime * 1000));
          if (status.duration) setDurationMs(Math.round(status.duration * 1000));
          if (status.didJustFinish) {
            setIsPlaying(false);
            setPositionMs(0);
          }
        },
      );
      playerRef.current = player;
      player.play();
      setIsPlaying(true);
    } finally {
      setLoading(false);
    }
  }, [audioMessage.audio.url, isPlaying, signedUrl]);

  const waveform =
    audioMessage.audio.waveform?.slice(0, 28) ??
    Array.from({ length: 28 }, (_, index) =>
      Math.max(0.28, Math.sin(((index + 2) / 28) * Math.PI) * 0.5 + 0.45),
    );
  const progress = durationMs > 0 ? positionMs / durationMs : 0;
  const isUnsupportedOnIOS =
    Platform.OS === 'ios' &&
    (audioMessage.audio.mimeType?.includes('webm') ||
      audioMessage.audio.mimeType?.includes('ogg'));

  return (
    <View
      style={[
        styles.audioCard,
        { borderColor: colors.border, backgroundColor: colors.card },
      ]}
    >
      {isUnsupportedOnIOS ? (
        <Text style={styles.unsupportedAudioText}>
          This audio format is not supported on iPhone
        </Text>
      ) : null}
      <View style={styles.audioRow}>
        <TouchableOpacity
          style={[
            styles.playButton,
            {
              backgroundColor: isPlaying ? colors.teal : colors.tealBg,
              borderColor: colors.teal + '33',
            },
          ]}
          onPress={handlePress}
          disabled={loading}
          accessibilityLabel={isPlaying ? 'Pause audio' : 'Play audio'}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.teal} />
          ) : isPlaying ? (
            <Pause size={15} color="#FFFFFF" fill="#FFFFFF" />
          ) : (
            <Play
              size={15}
              color={colors.teal}
              fill={colors.teal}
              style={{ marginLeft: 2 }}
            />
          )}
        </TouchableOpacity>
        <View style={{ flex: 1, gap: 5 }}>
          <View style={styles.audioTimeRow}>
            <Text style={[styles.audioTime, { color: colors.textFaint }]}>
              {formatMs(positionMs)}
            </Text>
            <Text style={[styles.audioTime, { color: colors.textFaint }]}>
              {formatMs(durationMs)}
            </Text>
          </View>
          <View style={styles.waveformRow}>
            {waveform.map((value, index) => (
              <View
                key={index}
                style={{
                  flex: 1,
                  height: Math.max(8, Math.round(value * 16)),
                  borderRadius: 99,
                  backgroundColor:
                    index / waveform.length <= progress ? colors.teal : colors.border,
                }}
              />
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

function FeedContentCard({
  message,
  compact = false,
  isOwn = false,
  onReplyReferencePress,
}: {
  message: MessageVM;
  compact?: boolean;
  isOwn?: boolean;
  onReplyReferencePress?: (messageId: string) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const text = getMessageText(message);
  const replyTo = message.social?.replyTo;
  if (!text && !replyTo) return null;
  const emojiOnly = isEmojiOnlyText(text);
  return (
    <>
      {!!replyTo && (
        <ReplyReferenceBlock
          replyTo={replyTo}
          colors={colors}
          onPress={onReplyReferencePress}
        />
      )}
      {!!text && (
        <View
          testID="feed-text-card"
          style={[
            styles.textCard,
            isOwn ? styles.ownBubbleCard : styles.otherBubbleCard,
            compact && styles.commentTextCard,
          ]}
        >
          <View style={styles.captionTextWrap}>
            <FeedText
              text={text}
              mentions={getMentions(message)}
              size={emojiOnly ? FONT.emoji : undefined}
              lineHeight={emojiOnly ? FONT.emojiLine : undefined}
              color={colors.text}
              mentionColor={colors.teal}
            />
            {message.core.type === 'text' && message.state?.isEdited === true && (
              <Text style={styles.editedIndicator} accessibilityLabel="Edited">
                (edited)
              </Text>
            )}
          </View>
        </View>
      )}
    </>
  );
}

function FeedActions({
  message,
  onReactionToggle,
  onThreadPress,
  onReplyPress,
  threadExpanded = false,
  disabled,
  compact = false,
  hideReplyButton = false,
  showActionControls = true,
}: {
  message: MessageVM;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadPress?: () => void;
  /** Replies in an existing thread; a reply button beside the replies pill. */
  onReplyPress?: () => void;
  threadExpanded?: boolean;
  disabled?: boolean;
  compact?: boolean;
  hideReplyButton?: boolean;
  showActionControls?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const hasReactions = Boolean(message.social.reactions?.length);
  const hasThread = Boolean(
    !hideReplyButton &&
    message.social.thread &&
    message.social.thread.stats.messageCount > 0,
  );

  if (!showActionControls && !hasReactions && !hasThread) {
    return null;
  }

  return (
    <View style={compact ? styles.commentActionsRow : styles.actionsRow}>
      <SocialBar
        reactions={message.social.reactions ?? []}
        thread={message.social.thread ?? null}
        threadUnreadCount={message.social.thread?.readState?.unreadCount}
        messageId={message.ids.id}
        colors={colors}
        onReactionToggle={disabled ? undefined : onReactionToggle}
        onThreadPress={onThreadPress}
        onReplyPress={onReplyPress}
        threadExpanded={threadExpanded}
        disabledActions={disabled ?? false}
        hideThreadButton={hideReplyButton}
        replyButtonLabel={!compact ? 'Reply' : undefined}
        showActionControls={showActionControls}
      />
    </View>
  );
}

function FeedMessageBlock({
  message,
  isLastInGroup,
  presenceByProfileId,
  channelId,
  currentProfileId,
  currentAccountId,
  onReactionToggle,
  onThreadOpen,
  onProfilePress,
  onLongPress,
  onSendAnnotation,
  isReadOnly,
  onReplyReferencePress,
  enableThreadReplyFocus = false,
  isFocusedThread = false,
  focusReplyId = null,
  threadInitiallyExpanded = false,
  onThreadExpandedChange,
}: {
  message: MessageVM;
  isLastInGroup: boolean;
  presenceByProfileId: Map<string, PresenceDisplayStatus>;
  channelId?: string;
  currentProfileId: string;
  currentAccountId?: string;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadOpen?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  onLongPress?: (message: MessageVM) => void;
  onSendAnnotation?: (attachment: AttachmentPayload) => void;
  isReadOnly?: boolean;
  onReplyReferencePress?: (messageId: string) => void;
  enableThreadReplyFocus?: boolean;
  isFocusedThread?: boolean;
  focusReplyId?: string | null;
  /** The thread starts open (open by default, or as the reader last left it). */
  threadInitiallyExpanded?: boolean;
  /** Lets the list remember which threads are open across cell remounts. */
  onThreadExpandedChange?: (messageId: string, expanded: boolean) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const {
    threadExpanded,
    setThreadExpanded,
    newReplyIds,
    highlightedReplyId,
    rememberNewReplies,
  } = useThreadReplyFocusState({
    enabled: enableThreadReplyFocus,
    thread: message.social.thread,
    isFocusedThread,
    focusReplyId,
    initialExpanded: threadInitiallyExpanded,
    onExpandedChange: onThreadExpandedChange
      ? (expanded) => onThreadExpandedChange(message.ids.id, expanded)
      : undefined,
  });
  // The parent arrives with its newest replies,
  // so the thread opens with them in the same frame and needs no request until
  // the reader asks for earlier replies.
  const previewReplies = message.social.thread?.previewReplies;
  const [threadReplies, setThreadReplies] = useState<MessageVM[]>(
    () => previewReplies ?? [],
  );
  const shownReplyIdsRef = useRef(replyIdsKey(threadReplies));
  shownReplyIdsRef.current = replyIdsKey(threadReplies);
  // Open threads show the latest replies; "View N earlier replies" shows the rest.
  const [showAllReplies, setShowAllReplies] = useState(false);
  // After the first load, refetches (realtime reply/reaction events) keep the
  // current replies on screen instead of swapping them for a spinner, so an
  // open thread doesn't collapse and re-expand.
  const hasLoadedRepliesRef = useRef(previewReplies !== undefined);
  // With previews, the whole thread is fetched only once "View earlier" needs it.
  const [fullThreadLoaded, setFullThreadLoaded] = useState(false);
  const [loadingEarlierReplies, setLoadingEarlierReplies] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadLoadFailed, setThreadLoadFailed] = useState(false);
  const [threadUnreadCount, setThreadUnreadCount] = useState(
    message.social.thread?.readState?.unreadCount ?? 0,
  );
  const thread = message.social.thread ?? null;
  // Read inside effects that must not re-run whenever a list refetch hands
  // this row a new (but unchanged) thread object.
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const { markThreadRead } = useMarkRead({
    orgId: message.ids.orgId,
    profileId: currentProfileId,
    accountId: currentAccountId ?? '',
    channelId: channelId ?? thread?.readState?.channelId ?? '',
  });
  const inlineUnreadStartIndex = findInlineUnreadStartIndex({
    replies: threadReplies,
    lastReadMessageId: thread?.readState?.lastReadMessageId,
    unreadCount: threadUnreadCount,
    currentUserId: currentProfileId,
  });

  const inlineUnreadStartReplyId =
    !enableThreadReplyFocus && inlineUnreadStartIndex >= 0
      ? (threadReplies[inlineUnreadStartIndex]?.ids.id ?? null)
      : null;
  // Consecutive replies from the same person collapse under one header, using
  // the same rule as the main list; the unread dot always starts a new group.
  const replyGroupPositions = useMemo(
    () =>
      computeMessageGroupPositions(threadReplies, {
        breakBeforeMessageId: inlineUnreadStartReplyId,
      }),
    [threadReplies, inlineUnreadStartReplyId],
  );

  const { visible: visibleReplies, hiddenCount: hiddenReplyCount } =
    selectVisibleThreadReplies({
      replies: threadReplies,
      expanded: showAllReplies,
      mustShowReplyIds: [inlineUnreadStartReplyId, highlightedReplyId],
    });
  // The first row after "View earlier" always needs its header.
  const replyGroupStarts = visibleReplies.map(
    (reply, index) =>
      index === 0 || (replyGroupPositions.get(reply.ids.id)?.isGroupStart ?? true),
  );
  // A reply with a header (avatar) gets its own curved branch off the thread line.
  const replyBranchStarts = visibleReplies.map(
    (reply, index) => replyGroupStarts[index]! || newReplyIds.has(reply.ids.id),
  );
  const replyBranchContinues = threadLineContinues(replyBranchStarts);
  // Replies still on the server behind the preview (previews only).
  const remoteEarlierReplyCount =
    previewReplies !== undefined && !fullThreadLoaded
      ? Math.max(0, (thread?.stats.messageCount ?? 0) - threadReplies.length)
      : 0;
  const earlierReplyCount = hiddenReplyCount + remoteEarlierReplyCount;
  const earlierRepliesLabel = `View ${earlierReplyCount} earlier ${
    earlierReplyCount === 1 ? 'reply' : 'replies'
  }`;

  useEffect(() => {
    setThreadUnreadCount(thread?.readState?.unreadCount ?? 0);
  }, [thread?.ids.id, thread?.readState?.unreadCount]);

  useEffect(() => {
    if (!threadExpanded) setShowAllReplies(false);
  }, [threadExpanded]);

  /**
   * Shows a set of replies and does the bookkeeping every load shares: "New"
   * tags, then marking the thread read up to its newest reply.
   */
  const applyLoadedReplies = useCallback(
    async (replies: MessageVM[], isCancelled: () => boolean) => {
      const current = threadRef.current;
      if (!current) return;
      // Ease the thread to its new size when the replies shown change (first
      // load, a new reply); an unchanged refresh lays out as it is.
      if (replyIdsKey(replies) !== shownReplyIdsRef.current) animateNextLayout();
      setThreadReplies(replies);
      hasLoadedRepliesRef.current = true;
      // Before marking the thread read, so the "New" tags stay while it is open.
      rememberNewReplies({
        replies,
        lastReadMessageId: current.readState?.lastReadMessageId,
        unreadCount: current.readState?.unreadCount,
        currentUserId: currentProfileId,
      });
      const resolvedChannelId = current.readState?.channelId ?? channelId ?? '';
      const lastReplyId = replies[replies.length - 1]?.ids.id ?? null;
      const lastReadMessageId = current.readState?.lastReadMessageId ?? null;
      if (resolvedChannelId && currentProfileId && currentAccountId) {
        if (lastReplyId !== lastReadMessageId) {
          await markThreadRead({
            orgId: message.ids.orgId,
            channelId: resolvedChannelId,
            parentMessageId: message.ids.id,
            threadId: current.ids.id,
            lastReadMessageId: lastReplyId,
          });
          if (!isCancelled()) setThreadUnreadCount(0);
        }
      }
    },
    [
      channelId,
      currentAccountId,
      currentProfileId,
      markThreadRead,
      message.ids.id,
      message.ids.orgId,
      rememberNewReplies,
    ],
  );

  const fetchWholeThread = useCallback(() => {
    const current = threadRef.current;
    if (!current) return Promise.resolve([] as MessageVM[]);
    return fetchThreadMessages(
      message.ids.orgId,
      current.readState?.channelId ?? channelId ?? '',
      current.ids.id,
      message.ids.id,
      currentProfileId,
      currentAccountId ?? '',
    );
  }, [channelId, currentAccountId, currentProfileId, message.ids.id, message.ids.orgId]);

  const threadId = thread?.ids.id;
  const threadMessageCount = thread?.stats.messageCount;
  const threadLastReplyAt = thread?.stats.lastReplyAt;
  useEffect(() => {
    if (!threadExpanded || !threadRef.current) return;
    let cancelled = false;
    const isCancelled = () => cancelled;

    // A refreshed parent carries the newest replies: fold them into what is
    // shown (keeping earlier replies already loaded, including a whole thread
    // fetched for "View earlier"), no request needed.
    if (previewReplies !== undefined) {
      setThreadLoadFailed(false);
      void applyLoadedReplies(
        mergeLatestThreadPage(
          hasLoadedRepliesRef.current ? threadReplies : [],
          previewReplies,
        ),
        isCancelled,
      );
      return () => {
        cancelled = true;
      };
    }

    const isFirstLoad = !hasLoadedRepliesRef.current;
    if (isFirstLoad) setThreadLoading(true);
    setThreadLoadFailed(false);
    fetchWholeThread()
      .then((replies) => {
        if (cancelled) return;
        return applyLoadedReplies(replies, isCancelled);
      })
      .catch((error) => {
        if (cancelled) return;
        // A failed background refresh keeps the replies already shown.
        if (isFirstLoad) {
          setThreadReplies([]);
          setThreadLoadFailed(true);
        }
        reportMobileObservedError({
          error,
          source: 'mobile.messages.feed_message_list.thread_expand',
          message: 'Failed to load feed thread replies',
          context: {
            threadId: threadRef.current?.ids.id,
            messageId: message.ids.id,
          },
        });
      })
      .finally(() => {
        if (!cancelled) setThreadLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // threadReplies is read only to keep earlier pages when previews refresh;
    // depending on it would loop. The thread is read through threadRef so an
    // unchanged thread in a refetched list does not reload its replies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    threadExpanded,
    threadId,
    threadMessageCount,
    threadLastReplyAt,
    previewReplies,
    applyLoadedReplies,
    fetchWholeThread,
    message.ids.id,
  ]);

  // "View N earlier replies": reveal hidden replies, fetching the rest of the
  // thread first when only the preview is loaded.
  const handleViewEarlierReplies = useCallback(async () => {
    if (remoteEarlierReplyCount <= 0) {
      animateNextLayout();
      setShowAllReplies(true);
      return;
    }
    if (loadingEarlierReplies) return;
    setLoadingEarlierReplies(true);
    try {
      const replies = await fetchWholeThread();
      animateNextLayout();
      setThreadReplies(replies);
      setFullThreadLoaded(true);
      setShowAllReplies(true);
    } catch (error) {
      reportMobileObservedError({
        error,
        source: 'mobile.messages.feed_message_list.thread_view_earlier',
        message: 'Failed to load earlier feed thread replies',
        context: { threadId: threadRef.current?.ids.id, messageId: message.ids.id },
      });
    } finally {
      setLoadingEarlierReplies(false);
    }
  }, [fetchWholeThread, loadingEarlierReplies, message.ids.id, remoteEarlierReplyCount]);

  const handleThreadPress = () => {
    if (!thread) {
      onThreadOpen?.(message);
      return;
    }
    animateNextLayout();
    setThreadExpanded((value) => !value);
  };

  const handleThreadReplyReactionToggle = useCallback(
    (messageId: string, emoji: string) => {
      setThreadReplies((replies) =>
        replies.map((reply) =>
          reply.ids.id === messageId
            ? {
                ...reply,
                social: {
                  ...reply.social,
                  reactions: applyOptimisticReaction(
                    reply.social?.reactions,
                    emoji,
                    currentAccountId,
                  ),
                },
              }
            : reply,
        ),
      );
      onReactionToggle?.(messageId, emoji);
    },
    [currentAccountId, onReactionToggle],
  );

  return (
    <Pressable onLongPress={() => onLongPress?.(message)} delayLongPress={350}>
      <View style={styles.groupedMessageBlock}>
        {isRichMessageType(message.core.type) ? (
          <RichMessageContent message={message} colors={colors} />
        ) : null}
        {!isRichMessageType(message.core.type) ? (
          <FeedImageGrid message={message} onSendAnnotation={onSendAnnotation} />
        ) : null}
        {!isRichMessageType(message.core.type) ? (
          <FeedFileAttachments message={message} onSendAnnotation={onSendAnnotation} />
        ) : null}
        {!isRichMessageType(message.core.type) && message.core.type === 'link-preview' ? (
          <FeedLinkPreview message={message} />
        ) : null}
        {!isRichMessageType(message.core.type) &&
        message.core.type === 'audio-recording' ? (
          <FeedAudioPlayer message={message as AudioRecordingMessageVM} />
        ) : null}
        {!isRichMessageType(message.core.type) ? (
          <FeedContentCard
            message={message}
            isOwn={message.core.sender.ids.id === currentProfileId}
            onReplyReferencePress={onReplyReferencePress}
          />
        ) : null}
        <FeedActions
          message={message}
          disabled={isReadOnly}
          onReactionToggle={onReactionToggle}
          onThreadPress={handleThreadPress}
          onReplyPress={onThreadOpen ? () => onThreadOpen(message) : undefined}
          threadExpanded={threadExpanded}
          showActionControls={isLastInGroup}
        />
        {threadExpanded ? (
          <View style={styles.commentsWrap}>
            {threadLoading ? (
              <FeedThreadRepliesSkeleton
                rows={Math.min(thread?.stats.messageCount ?? 1, 2)}
                colors={colors}
              />
            ) : (
              <>
                {threadLoadFailed ? (
                  <Text style={[styles.threadLoadError, { color: colors.textMuted }]}>
                    Could not load replies.
                  </Text>
                ) : null}
                {earlierReplyCount > 0 ? (
                  <ThreadBranch
                    kind="pass"
                    continues
                    color={colors.border}
                    geometry={FEED_THREAD_GEOMETRY}
                  >
                    {loadingEarlierReplies ? (
                      <FeedThreadRepliesSkeleton
                        rows={1}
                        colors={colors}
                        indented={false}
                      />
                    ) : (
                      <TouchableOpacity
                        testID="feed-thread-view-earlier"
                        onPress={() => void handleViewEarlierReplies()}
                        disabled={loadingEarlierReplies}
                        activeOpacity={0.7}
                        hitSlop={6}
                        accessibilityLabel={earlierRepliesLabel}
                        style={styles.viewEarlierReplies}
                      >
                        <Text
                          style={[
                            styles.viewEarlierRepliesText,
                            { color: colors.textMuted },
                          ]}
                        >
                          {earlierRepliesLabel}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </ThreadBranch>
                ) : null}
                {visibleReplies.map((reply, index) => {
                  const startsBranch = replyBranchStarts[index]!;
                  return (
                    <React.Fragment key={reply.ids.id}>
                      {inlineUnreadStartReplyId === reply.ids.id ? (
                        <ThreadBranch
                          kind="pass"
                          continues
                          color={colors.border}
                          geometry={FEED_THREAD_GEOMETRY}
                        >
                          <View
                            testID="feed-thread-unread-dot"
                            style={[
                              styles.threadUnreadDot,
                              { backgroundColor: colors.teal },
                            ]}
                          />
                        </ThreadBranch>
                      ) : null}
                      <ThreadBranch
                        kind={startsBranch ? 'branch' : 'pass'}
                        continues={replyBranchContinues[index]!}
                        color={colors.border}
                        geometry={FEED_THREAD_GEOMETRY}
                        // A continued reply sits close under the one above.
                        paddingTop={startsBranch ? 12 : 4}
                        branchY={12 + FEED.commentAvatar / 2}
                      >
                        <FeedComment
                          message={reply}
                          currentProfileId={currentProfileId}
                          presenceStatus={
                            presenceByProfileId.get(reply.core.sender.ids.id) ?? null
                          }
                          onReactionToggle={handleThreadReplyReactionToggle}
                          onThreadPress={() => onThreadOpen?.(message)}
                          onProfilePress={onProfilePress}
                          onLongPress={onLongPress}
                          isReadOnly={isReadOnly}
                          isNew={newReplyIds.has(reply.ids.id)}
                          isHighlighted={highlightedReplyId === reply.ids.id}
                          isGroupStart={replyGroupStarts[index]!}
                          isGroupEnd={
                            replyGroupPositions.get(reply.ids.id)?.isGroupEnd ?? true
                          }
                        />
                      </ThreadBranch>
                    </React.Fragment>
                  );
                })}
              </>
            )}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * Feed thread line: under the centre of the parent post's avatar, with replies
 * indented past it so each branch can curve into its avatar.
 */
const FEED_THREAD_GEOMETRY: ThreadBranchGeometry = {
  lineX: FEED.avatar / 2,
  gutter: FEED.avatar,
  radius: 12,
};

function FeedComment({
  message,
  currentProfileId,
  onReactionToggle,
  onThreadPress,
  onProfilePress,
  onLongPress,
  isReadOnly,
  presenceStatus,
  isNew = false,
  isHighlighted = false,
  isGroupStart = true,
  isGroupEnd = true,
}: {
  message: MessageVM;
  currentProfileId?: string;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadPress?: () => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  onLongPress?: (message: MessageVM) => void;
  isReadOnly?: boolean;
  presenceStatus?: PresenceDisplayStatus | null;
  /** Tags a reply the reader had not seen when the thread opened. */
  isNew?: boolean;
  /** Tints the reply a notification pointed at. */
  isHighlighted?: boolean;
  /** First reply of a same-sender run: shows the avatar and name/time header. */
  isGroupStart?: boolean;
  /** Last reply of a same-sender run: shows the reaction/reply controls. */
  isGroupEnd?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const senderName = message.core.sender.profile.displayName;
  const { url, seed } = getAvatarInfo(message);
  const handleProfilePress = () => onProfilePress?.(message.core.sender);
  const isOwn = Boolean(
    currentProfileId && message.core.sender.ids.id === currentProfileId,
  );
  // A live "New" reply keeps its header so the badge stays visible.
  const showHeader = isGroupStart || isNew;
  return (
    <Pressable
      testID={isHighlighted ? 'feed-comment-highlighted' : 'feed-comment-card'}
      accessibilityHint={isNew ? 'New reply' : undefined}
      accessibilityLabel={showHeader ? undefined : `${senderName}, continued reply`}
      style={[
        styles.commentRow,
        isHighlighted && {
          backgroundColor: colors.tealBg,
          borderRadius: 12,
          marginHorizontal: -6,
          paddingHorizontal: 6,
          paddingVertical: 4,
        },
      ]}
      onLongPress={() => onLongPress?.(message)}
      delayLongPress={350}
    >
      {/* Like a parent post: avatar and name on one line, the bubble below it
          starting under the avatar. Continued replies show only the bubble. */}
      {showHeader ? (
        <View style={styles.commentHeaderLine}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={handleProfilePress}
            disabled={!onProfilePress}
            accessibilityLabel={`${senderName} profile avatar`}
          >
            <MessageAvatar
              name={senderName}
              src={url}
              seed={seed}
              role={null}
              presence={message.core.sender.presence}
              presenceStatus={presenceStatus}
              size={FEED.commentAvatar}
              badgeSizeOverride={11}
            />
          </TouchableOpacity>
          <View style={styles.commentHeaderRow} testID="feed-comment-metadata">
            <View style={{ flex: 1, minWidth: 0 }}>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={handleProfilePress}
                disabled={!onProfilePress}
                accessibilityLabel={`${senderName} profile name`}
              >
                <Text
                  style={[styles.commentSenderName, { color: colors.text }]}
                  numberOfLines={1}
                >
                  {senderName}
                </Text>
              </TouchableOpacity>
            </View>
            {isNew ? (
              <View
                testID="feed-comment-new-badge"
                style={{
                  borderRadius: 999,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  backgroundColor: colors.tealBg,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    lineHeight: 13,
                    fontWeight: '700',
                    color: colors.teal,
                    textTransform: 'uppercase',
                  }}
                >
                  New
                </Text>
              </View>
            ) : null}
            <Text
              style={[styles.commentTimestamp, { color: colors.textMuted }]}
              numberOfLines={1}
            >
              {formatRelative(message.core.createdAt)}
            </Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => onLongPress?.(message)}
              disabled={!onLongPress}
              accessibilityLabel="More message actions"
              hitSlop={8}
            >
              <MoreVertical size={18} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
      <View
        testID="feed-comment-bubble"
        style={[
          styles.commentCard,
          isOwn ? styles.ownBubbleCard : styles.otherBubbleCard,
        ]}
      >
        <View style={styles.commentTextWrap}>
          <FeedText
            text={getMessageText(message)}
            mentions={getMentions(message)}
            color={colors.text}
            mentionColor={colors.teal}
          />
          {message.core.type === 'text' && message.state?.isEdited === true && (
            <Text style={styles.editedIndicator} accessibilityLabel="Edited">
              (edited)
            </Text>
          )}
        </View>
      </View>
      <FeedActions
        message={message}
        compact
        disabled={isReadOnly}
        onReactionToggle={onReactionToggle}
        onThreadPress={onThreadPress}
        showActionControls={isGroupEnd}
      />
    </Pressable>
  );
}

function FeedPost({
  messages,
  presenceByProfileId,
  showUnreadDot,
  channelId,
  currentProfileId,
  currentAccountId,
  onReactionToggle,
  onThreadOpen,
  onProfilePress,
  onLongPress,
  onSendAnnotation,
  isReadOnly,
  onReplyReferencePress,
  audienceParticipants,
  enableThreadReplyFocus = false,
  focusParentMessageId = null,
  focusReplyId = null,
  isThreadExpanded,
  onThreadExpandedChange,
}: {
  messages: MessageVM[];
  presenceByProfileId: Map<string, PresenceDisplayStatus>;
  showUnreadDot?: boolean;
  channelId?: string;
  currentProfileId: string;
  currentAccountId?: string;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadOpen?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  onLongPress?: (message: MessageVM) => void;
  onSendAnnotation?: (attachment: AttachmentPayload) => void;
  isReadOnly?: boolean;
  onReplyReferencePress?: (messageId: string) => void;
  audienceParticipants?: MessageAudienceParticipant[];
  enableThreadReplyFocus?: boolean;
  focusParentMessageId?: string | null;
  focusReplyId?: string | null;
  /** Whether a message's thread starts open (the list's memory, else the default). */
  isThreadExpanded?: (messageId: string) => boolean;
  onThreadExpandedChange?: (messageId: string, expanded: boolean) => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const headerMessage = messages[messages.length - 1]!;
  const tourMessageAnchor = useTourMessageAnchor(messages.map((m) => m.ids.id));
  const senderPresenceStatus =
    presenceByProfileId.get(headerMessage.core.sender.ids.id) ?? null;

  return (
    <Pressable
      {...tourMessageAnchor}
      testID="feed-message-post"
      style={[styles.post, { borderColor: colors.border, backgroundColor: colors.card }]}
      onLongPress={() => onLongPress?.(headerMessage)}
      delayLongPress={350}
    >
      {showUnreadDot ? (
        <View
          testID="feed-unread-dot"
          style={[styles.unreadDot, { backgroundColor: colors.teal }]}
        />
      ) : null}
      <FeedHeader
        message={headerMessage}
        presenceStatus={senderPresenceStatus}
        onProfilePress={onProfilePress}
        onMorePress={onLongPress}
        currentProfileId={currentProfileId}
        audienceParticipants={audienceParticipants}
      />
      <View style={styles.postBody}>
        {messages.map((message, index) => (
          <FeedMessageBlock
            key={message.ids.id}
            message={message}
            isLastInGroup={index === messages.length - 1}
            presenceByProfileId={presenceByProfileId}
            channelId={channelId}
            currentProfileId={currentProfileId}
            currentAccountId={currentAccountId}
            onReactionToggle={onReactionToggle}
            onThreadOpen={onThreadOpen}
            onProfilePress={onProfilePress}
            onLongPress={onLongPress}
            onSendAnnotation={onSendAnnotation}
            // Staff can review private messages they are not part of, read-only.
            isReadOnly={
              isReadOnly ||
              isOutsideMessageAudience({
                visibility: message.core.visibility,
                senderProfileId: message.core.sender.ids.id,
                viewerProfileId: currentProfileId,
              })
            }
            onReplyReferencePress={onReplyReferencePress}
            enableThreadReplyFocus={enableThreadReplyFocus}
            isFocusedThread={focusParentMessageId === message.ids.id}
            focusReplyId={focusParentMessageId === message.ids.id ? focusReplyId : null}
            threadInitiallyExpanded={isThreadExpanded?.(message.ids.id) ?? false}
            onThreadExpandedChange={onThreadExpandedChange}
          />
        ))}
      </View>
    </Pressable>
  );
}

/** Threads show their latest replies inline until the reader closes them. */
const FEED_THREADS_OPEN_BY_DEFAULT = true;

const replyIdsKey = (replies: MessageVM[]) =>
  replies.map((reply) => reply.ids.id).join(',');

/** Quiet time (no size changes) after the first scroll before the list shows. */
const LIST_SETTLE_MS = 120;
/** Longest the skeleton covers a list that keeps changing size. */
const LIST_SETTLE_MAX_MS = 900;

/** Lets the initial jump to the latest post settle before focusing a thread. */
const FOCUS_SCROLL_DELAY_MS = 350;

export const FeedMessageList: React.FC<FeedMessageListProps> = ({
  messages,
  channelId,
  currentProfileId,
  currentAccountId,
  audienceParticipants,
  onLoadMore,
  loading = false,
  loadingOlder = false,
  hasOlderMessages = true,
  refreshing = false,
  onRefresh,
  onReactionToggle,
  onThreadOpen,
  onProfilePress,
  onMessageLongPress,
  pendingUploads,
  onRetryUpload,
  isReadOnly,
  onUnreadViewed,
  isScreenActive = true,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  lastReadMessageId,
  lastReadAt,
  unreadCount,
  manuallyUnreadFromMessageId,
  onSendAnnotation,
  enableThreadReplyFocus = false,
  focusThreadId = null,
  focusReplyId = null,
  collapsibleHeader,
  contentInsetTop = 0,
}) => {
  // Only user pulls show the spinner; realtime background refetches stay silent.
  const pullToRefresh = usePullToRefreshIndicator(refreshing, onRefresh);
  // Threads start open on their latest replies. Posts unmount when scrolled
  // far away, so the list remembers each thread the reader opened or closed.
  const threadExpandedByIdRef = useRef<Map<string, boolean>>(new Map());
  useEffect(() => {
    threadExpandedByIdRef.current = new Map();
  }, [channelId]);
  const isThreadExpanded = useCallback(
    (messageId: string) =>
      threadExpandedByIdRef.current.get(messageId) ?? FEED_THREADS_OPEN_BY_DEFAULT,
    [],
  );
  const handleThreadExpandedChange = useCallback(
    (messageId: string, expanded: boolean) => {
      threadExpandedByIdRef.current.set(messageId, expanded);
    },
    [],
  );
  const { colors, isDark } = useTheme();
  const styles = isDark ? stylesDark : stylesLight;
  const flatListRef = React.useRef<FlatList<FeedMessageGroup>>(null);
  const focusParentMessageId = useMemo(
    () =>
      enableThreadReplyFocus ? findThreadParentMessageId(messages, focusThreadId) : null,
    [enableThreadReplyFocus, messages, focusThreadId],
  );
  const scrolledFocusKeyRef = React.useRef<string | null>(null);
  const didInitialScrollRef = React.useRef(false);
  const latestMessageIdRef = React.useRef<string | undefined>(undefined);
  const pendingScrollToLatestRef = React.useRef(false);
  const scrollOffsetRef = React.useRef(0);
  const contentHeightRef = React.useRef(0);
  const reactionStartContentHeightRef = React.useRef(0);
  const preserveOffsetAfterReactionRef = React.useRef(false);
  const isNearLatestRef = React.useRef(true);
  const headerScroll = useCollapsibleHeaderScroll(collapsibleHeader);
  const attachHeaderScroll = headerScroll.attach;
  const setListRef = React.useCallback(
    (node: FlatList<FeedMessageGroup> | null) => {
      flatListRef.current = node;
      attachHeaderScroll(node);
    },
    [attachHeaderScroll],
  );
  const sortedMessages = useMemo(
    () =>
      [...messages]
        .filter(
          (message) =>
            !message.social.thread?.parent.messageId ||
            message.social.thread.parent.messageId === message.ids.id,
        )
        .sort(
          (a, b) =>
            new Date(a.core.createdAt).getTime() - new Date(b.core.createdAt).getTime(),
        ),
    [messages],
  );
  const latestIncomingMessageId = useMemo(
    () =>
      findLatestUnreadIncomingMessageId({
        messages: sortedMessages,
        lastReadMessageId,
        lastReadAt,
        unreadCount,
        currentProfileId,
        manuallyUnreadFromMessageId,
      }),
    [
      currentProfileId,
      lastReadAt,
      lastReadMessageId,
      sortedMessages,
      unreadCount,
      manuallyUnreadFromMessageId,
    ],
  );
  const unreadStartMessageId = useMemo(
    () =>
      findUnreadStartMessageId({
        messages: sortedMessages,
        lastReadMessageId,
        lastReadAt,
        unreadCount,
        currentProfileId,
        manuallyUnreadFromMessageId,
      }),
    [
      currentProfileId,
      lastReadAt,
      lastReadMessageId,
      sortedMessages,
      unreadCount,
      manuallyUnreadFromMessageId,
    ],
  );
  const unreadStartIndex = useMemo(
    () =>
      unreadStartMessageId
        ? sortedMessages.findIndex((message) => message.ids.id === unreadStartMessageId)
        : -1,
    [sortedMessages, unreadStartMessageId],
  );
  const groupedMessages = useMemo(
    () => buildFeedMessageGroups(sortedMessages),
    [sortedMessages],
  );
  // Tapping a "reply to" quote block scrolls to the group containing the
  // original message (feed groups several messages per post, so this is a
  // best-effort scroll to the post rather than a per-message highlight).
  const handleReplyReferencePress = useCallback(
    (messageId: string) => {
      const groupIndex = groupedMessages.findIndex((group) =>
        group.messages.some((groupMessage) => groupMessage.ids.id === messageId),
      );
      if (groupIndex < 0) return;
      try {
        flatListRef.current?.scrollToIndex({
          index: groupIndex,
          animated: true,
          viewPosition: 0.5,
        });
      } catch {
        // best-effort — an unmeasured index just won't animate-scroll
      }
    },
    [groupedMessages],
  );
  // Bring a notification's thread into view once its post is loaded. This runs
  // after the initial jump to the latest post, and stops that jump from pulling
  // the list back down while the thread opens.
  useEffect(() => {
    if (!focusParentMessageId) return;
    const focusKey = `${focusThreadId}:${focusReplyId ?? ''}`;
    if (scrolledFocusKeyRef.current === focusKey) return;
    const groupIndex = groupedMessages.findIndex((group) =>
      group.messages.some((groupMessage) => groupMessage.ids.id === focusParentMessageId),
    );
    if (groupIndex < 0) return;
    const timer = setTimeout(() => {
      scrolledFocusKeyRef.current = focusKey;
      pendingScrollToLatestRef.current = false;
      didInitialScrollRef.current = true;
      isNearLatestRef.current = false;
      try {
        flatListRef.current?.scrollToIndex({
          index: groupIndex,
          animated: true,
          viewPosition: 0,
        });
      } catch {
        // best-effort — an unmeasured index just won't animate-scroll
      }
    }, FOCUS_SCROLL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [focusParentMessageId, focusThreadId, focusReplyId, groupedMessages]);
  const unreadMessageIds = useMemo(() => {
    if (unreadStartIndex < 0) return new Set<string>();
    return new Set(
      sortedMessages
        .slice(unreadStartIndex)
        .filter((message) => message.core.sender.ids.id !== currentProfileId)
        .map((message) => message.ids.id),
    );
  }, [currentProfileId, sortedMessages, unreadStartIndex]);
  const orgId = sortedMessages[0]?.ids.orgId ?? messages[0]?.ids.orgId ?? '';
  const participantProfileIds = useMemo(
    () => messages.map((message) => message.core.sender.ids.id),
    [messages],
  );
  const presenceByProfileId = useOnlineProfileIds(
    orgId,
    currentProfileId,
    participantProfileIds,
  );

  useEffect(() => {
    if (!onUnreadViewed || !latestIncomingMessageId || !isScreenActive || isReadOnly)
      return;
    if (AppState.currentState !== 'active') return;
    onUnreadViewed(latestIncomingMessageId);
  }, [isReadOnly, isScreenActive, latestIncomingMessageId, onUnreadViewed]);

  // The list stays hidden behind the skeleton until it has scrolled to the
  // latest post and its rows (and their threads) stop changing size, then
  // cross-fades in: no visible jump from the oldest post, no threads pushing
  // posts around on the way in.
  const [listSettled, setListSettled] = useState(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleSoon = useCallback(() => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => setListSettled(true), LIST_SETTLE_MS);
  }, []);
  useEffect(() => {
    // Never hold the list back for long, whatever its rows are doing.
    const fallback = setTimeout(() => setListSettled(true), LIST_SETTLE_MAX_MS);
    return () => {
      clearTimeout(fallback);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    };
  }, []);

  const scrollToLatest = useCallback(
    (animated: boolean) => {
      requestAnimationFrame(() => {
        flatListRef.current?.scrollToEnd({ animated });
        pendingScrollToLatestRef.current = false;
        didInitialScrollRef.current = true;
        settleSoon();
      });
    },
    [settleSoon],
  );

  useEffect(() => {
    const latestMessageId = sortedMessages[sortedMessages.length - 1]?.ids.id;
    if (!latestMessageId) {
      latestMessageIdRef.current = undefined;
      didInitialScrollRef.current = false;
      pendingScrollToLatestRef.current = false;
      return;
    }

    const shouldScrollToLatest =
      !didInitialScrollRef.current || latestMessageId !== latestMessageIdRef.current;

    latestMessageIdRef.current = latestMessageId;

    if (!shouldScrollToLatest) {
      return;
    }

    pendingScrollToLatestRef.current = true;
    scrollToLatest(didInitialScrollRef.current);
  }, [scrollToLatest, sortedMessages]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    scrollOffsetRef.current = contentOffset.y;
    isNearLatestRef.current =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - 80;
  }, []);

  // Earlier posts load only when the reader taps "Load earlier posts".
  const handleLoadEarlier = useCallback(() => {
    void onLoadMore?.();
  }, [onLoadMore]);

  const handleReactionToggle = useCallback(
    (messageId: string, emoji: string) => {
      preserveOffsetAfterReactionRef.current = true;
      reactionStartContentHeightRef.current = contentHeightRef.current;
      pendingScrollToLatestRef.current = false;
      onReactionToggle?.(messageId, emoji);
    },
    [onReactionToggle],
  );

  const emptyNode: ReactNode = (
    <View
      style={[
        styles.emptyWrap,
        { backgroundColor: colors.pageBg, paddingTop: contentInsetTop },
      ]}
    >
      <View style={[styles.emptyIconWrap, { backgroundColor: colors.inputBg }]}>
        {emptyIcon === 'life-buoy' ? (
          <LifeBuoy size={28} color={colors.teal} />
        ) : emptyIcon === 'graduation-cap' ? (
          <GraduationCap size={28} color={colors.teal} />
        ) : (
          <MessageSquare size={28} color={colors.teal} />
        )}
      </View>
      <Text style={[styles.emptyTitle, { color: colors.text }]}>
        {emptyTitle ?? 'Start the conversation'}
      </Text>
      <Text style={[styles.emptyDescription, { color: colors.textMuted }]}>
        {emptyDescription ?? 'Share an update or question to begin the discussion.'}
      </Text>
    </View>
  );

  if (!loading && groupedMessages.length === 0 && !pendingUploads?.length) {
    return emptyNode;
  }

  if (loading && groupedMessages.length === 0 && !pendingUploads?.length) {
    return <FeedConversationSkeleton contentInsetTop={contentInsetTop} />;
  }

  const footerNode: ReactNode =
    pendingUploads?.length || loading ? (
      <View>
        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={colors.teal} />
          </View>
        ) : null}
        {pendingUploads?.length ? (
          <View style={{ paddingVertical: 8 }}>
            {pendingUploads.map((pending) => (
              <PendingMessageRow
                key={pending.id}
                pending={pending}
                colors={colors}
                onRetry={() => onRetryUpload?.(pending.id)}
              />
            ))}
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <ConversationReveal
      ready={listSettled}
      skeleton={<FeedConversationSkeleton contentInsetTop={contentInsetTop} />}
    >
      <FlatList
        ref={setListRef}
        testID="feed-message-list"
        data={groupedMessages}
        keyExtractor={(item) => item.id}
        style={{ flex: 1, backgroundColor: colors.pageBg }}
        contentContainerStyle={[
          styles.listContent,
          { backgroundColor: colors.pageBg },
          contentInsetTop ? { paddingTop: 14 + contentInsetTop } : null,
        ]}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={pullToRefresh.refreshing}
              onRefresh={pullToRefresh.onRefresh}
              tintColor={colors.teal}
              progressViewOffset={contentInsetTop}
            />
          ) : undefined
        }
        onScroll={handleScroll}
        // Every frame while the header follows the scroll (its UI-thread listener uses the same events).
        scrollEventThrottle={headerScroll.enabled ? 16 : 120}
        onScrollToIndexFailed={() => {
          // Item not yet measured — degrade gracefully rather than throwing.
        }}
        onLayout={() => {
          if (pendingScrollToLatestRef.current) {
            scrollToLatest(didInitialScrollRef.current);
          }
        }}
        onContentSizeChange={(_, contentHeight) => {
          if (preserveOffsetAfterReactionRef.current) {
            preserveOffsetAfterReactionRef.current = false;
            const offset = scrollOffsetRef.current;
            const previousContentHeight = reactionStartContentHeightRef.current;
            contentHeightRef.current = contentHeight;
            requestAnimationFrame(() => {
              flatListRef.current?.scrollToOffset({
                offset: Math.max(0, offset),
                animated: false,
              });
            });
            if (isNearLatestRef.current && contentHeight > previousContentHeight) {
              scrollToLatest(false);
            }
            return;
          }
          const previousContentHeight = contentHeightRef.current;
          contentHeightRef.current = contentHeight;
          // Still settling: wait for the size to stop changing before revealing.
          if (!listSettled && didInitialScrollRef.current) settleSoon();
          if (pendingScrollToLatestRef.current) {
            scrollToLatest(didInitialScrollRef.current);
            return;
          }
          if (isNearLatestRef.current && contentHeight > previousContentHeight) {
            scrollToLatest(false);
          }
        }}
        // Always on: threads open on their own as their replies load, so posts
        // above the viewport grow while the reader is scrolled up. Holding the
        // first visible post keeps the content (and the collapsing header, which
        // follows drag deltas) from jumping. Near the latest post, content growth
        // still scrolls to the end via onContentSizeChange.
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        renderItem={({ item }) => (
          <FeedPost
            messages={item.messages}
            presenceByProfileId={presenceByProfileId}
            showUnreadDot={item.messages.some((message) =>
              unreadMessageIds.has(message.ids.id),
            )}
            channelId={channelId}
            currentProfileId={currentProfileId}
            currentAccountId={currentAccountId}
            audienceParticipants={audienceParticipants}
            onReactionToggle={handleReactionToggle}
            onThreadOpen={onThreadOpen}
            onProfilePress={onProfilePress}
            onLongPress={onMessageLongPress}
            onSendAnnotation={onSendAnnotation}
            isReadOnly={isReadOnly}
            onReplyReferencePress={handleReplyReferencePress}
            enableThreadReplyFocus={enableThreadReplyFocus}
            focusParentMessageId={focusParentMessageId}
            focusReplyId={focusReplyId}
            isThreadExpanded={isThreadExpanded}
            onThreadExpandedChange={handleThreadExpandedChange}
          />
        )}
        ListHeaderComponent={
          onLoadMore ? (
            <LoadEarlierControl
              loading={loadingOlder}
              hasMore={hasOlderMessages}
              onPress={handleLoadEarlier}
              label="Load earlier posts"
              skeleton={<FeedOlderPostsSkeleton />}
              colors={colors}
            />
          ) : undefined
        }
        ListFooterComponent={footerNode}
      />
    </ConversationReveal>
  );
};

const makeStyles = (C: FeedColors) =>
  StyleSheet.create({
    listContent: {
      paddingHorizontal: FEED.gap,
      paddingTop: 14,
      paddingBottom: 22,
    },
    post: {
      position: 'relative',
      marginBottom: 14,
      paddingHorizontal: 12,
      paddingVertical: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderBottomColor: C.border,
      borderColor: C.border,
      borderRadius: 12,
      backgroundColor: '#FFFFFF',
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
    },
    headerText: {
      flex: 1,
      minWidth: 0,
    },
    headerTitleRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    headerIdentity: {
      flex: 1,
      minWidth: 0,
    },
    headerRight: {
      maxWidth: '58%',
      flexShrink: 0,
      alignItems: 'flex-end',
      gap: 4,
    },
    headerTimeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    visibilityBadgeSlot: {
      maxWidth: '100%',
      minHeight: 18,
      alignItems: 'flex-end',
    },
    unreadDot: {
      position: 'absolute',
      top: 10,
      right: 10,
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: C.blue,
    },
    senderNameButton: {
      flexShrink: 1,
      minWidth: 0,
    },
    senderName: {
      color: C.text,
      fontSize: FONT.title,
      lineHeight: FONT.titleLine,
      fontWeight: '700',
    },
    commentSenderName: {
      fontSize: FONT.title,
      lineHeight: FONT.titleLine,
    },
    timestamp: {
      color: C.muted,
      fontSize: FONT.meta,
      lineHeight: FONT.metaLine,
    },
    editedIndicator: {
      color: C.muted,
      fontSize: FONT.meta,
      lineHeight: FONT.metaLine,
      marginTop: 2,
    },
    roleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    roleText: {
      color: C.muted,
      fontSize: FONT.meta,
      lineHeight: FONT.metaLine,
    },
    commentRoleText: {
      fontSize: FONT.small,
      lineHeight: FONT.smallLine,
    },
    postBody: {
      marginTop: 16,
      gap: 3,
    },
    groupedMessageBlock: {
      gap: 8,
    },
    singleImageWrap: {
      overflow: 'hidden',
      borderRadius: FEED.radius,
    },
    singleImage: {
      width: '100%',
      aspectRatio: 4 / 3,
      borderRadius: FEED.radius,
    },
    twoImageGrid: {
      flexDirection: 'row',
      gap: 10,
    },
    twoImage: {
      flex: 1,
      aspectRatio: 1,
      borderRadius: FEED.radius,
      overflow: 'hidden',
    },
    mediaFill: {
      width: '100%',
      height: '100%',
    },
    collageGrid: {
      flexDirection: 'row',
      gap: 10,
    },
    collageLarge: {
      flex: 1,
      aspectRatio: 0.78,
      borderRadius: FEED.radius,
      overflow: 'hidden',
    },
    collageSmallGrid: {
      flex: 1,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    collageSmallWrap: {
      width: '47%',
      aspectRatio: 1,
      borderRadius: FEED.radius,
      overflow: 'hidden',
    },
    collageSmall: {
      width: '100%',
      height: '100%',
    },
    overflowOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(31,41,55,0.55)',
    },
    overflowText: {
      color: '#FFFFFF',
      fontSize: 20,
      fontWeight: '800',
    },
    textCard: {
      alignSelf: 'stretch',
      width: '100%',
      maxWidth: '100%',
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    otherBubbleCard: {
      backgroundColor: C.bubbleOther,
    },
    ownBubbleCard: {
      backgroundColor: C.bubbleOwn,
    },
    feedText: {
      width: '100%',
      maxWidth: '100%',
      flexShrink: 1,
      color: C.text,
    },
    captionTextWrap: {
      width: '100%',
      maxWidth: '100%',
      minWidth: 0,
      flexShrink: 1,
    },
    commentTextCard: {
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    fileCard: {
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 12,
    },
    fileRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 12,
    },
    fileIcon: {
      width: 40,
      height: 40,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    linkCard: {
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 12,
    },
    linkImage: {
      width: '100%',
      aspectRatio: 16 / 9,
    },
    linkBody: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      padding: 12,
    },
    linkTitle: {
      fontSize: 15,
      fontWeight: '700',
    },
    linkDescription: {
      marginTop: 3,
      fontSize: 13,
      lineHeight: 18,
    },
    linkSite: {
      marginTop: 6,
      fontSize: 12,
    },
    audioCard: {
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    audioRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    playButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
    },
    audioTimeRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    audioTime: {
      fontSize: 12,
    },
    unsupportedAudioText: {
      marginBottom: 8,
      color: C.warn,
      fontSize: 12,
      fontWeight: '600',
    },
    waveformRow: {
      minHeight: 20,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    actionsRow: {
      minHeight: 34,
    },
    commentActionsRow: {
      // commentRow's 6px gap plus SocialBar's own 4px top margin already
      // separate the controls from the bubble; pull back so they sit 6px under it.
      marginTop: -4,
    },
    commentsWrap: {
      // No gap: thread rows sit flush so the thread line runs unbroken
      // (ThreadBranch pads each row instead).
      paddingBottom: 4,
    },
    viewEarlierReplies: { alignSelf: 'flex-start', minHeight: 24, paddingTop: 8 },
    viewEarlierRepliesText: { fontSize: FONT.small, fontWeight: '600' },
    threadLoadError: {
      fontSize: FONT.small,
      lineHeight: FONT.smallLine,
      paddingVertical: 4,
    },
    threadUnreadDot: {
      alignSelf: 'center',
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: C.blue,
      marginVertical: 2,
    },
    commentRow: {
      gap: 6,
    },
    commentHeaderLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    commentCard: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    commentHeaderRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 24,
    },
    commentTimestamp: {
      color: C.muted,
      fontSize: FONT.small,
      lineHeight: FONT.smallLine,
    },
    commentTextWrap: {
      minWidth: 0,
    },
    emptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
      gap: 12,
      backgroundColor: C.page,
    },
    emptyIconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyTitle: {
      color: C.text,
      fontSize: 20,
      fontWeight: '700',
      textAlign: 'center',
    },
    emptyDescription: {
      color: C.muted,
      fontSize: 15,
      lineHeight: 20,
      textAlign: 'center',
    },
    loadingWrap: {
      alignItems: 'center',
      paddingVertical: 16,
    },
  });

const stylesLight = makeStyles(FEED_LIGHT);
const stylesDark = makeStyles(FEED_DARK);
