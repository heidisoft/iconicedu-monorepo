import { openLiveSession } from '@/lib/messages/open-live-session';
import { MessageNotice } from './message-notice';
import { useSessionClock, useSessionJoinState } from '@/hooks/use-session-join-state';
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  StyleProp,
  TextStyle,
  TouchableOpacity,
  Pressable,
  Linking,
  ActivityIndicator,
  Platform,
  Alert,
} from 'react-native';
import type {
  MessageVM,
  ThreadVM,
  LessonAssignmentMessageVM,
  SessionSummaryMessageVM,
  SessionCompleteMessageVM,
  ProgressUpdateMessageVM,
  EventReminderMessageVM,
  HomeworkSubmissionMessageVM,
  FeedbackRequestMessageVM,
  SessionBookingMessageVM,
  PaymentReminderMessageVM,
  LiveSessionStartedMessageVM,
  FileMessageVM,
  AudioRecordingMessageVM,
  ImageMessageVM,
  ImageAttachmentVM,
  LinkPreviewMessageVM,
  MessageMentionVM,
  ReactionVM,
} from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';
import {
  getMessageVisibilityCopy,
  type MessageAudienceParticipant,
} from './message-visibility';
import type { PresenceDisplayStatus } from '@/hooks/use-online-profile-ids';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import { openMessageLink, splitMessageTextByLinks } from '@/lib/messages/link-opening';
import {
  parseMessageLines,
  messageTextHasListLines,
} from '@/lib/messages/list-formatting';
import {
  findInlineUnreadStartIndex,
  useThreadReplyFocusState,
} from '@/components/messages/thread-reply-focus';
import { fetchThreadMessages } from '@/lib/api/queries';
import { useMarkRead } from '@/hooks/use-mark-read';
import { EmojiPicker } from './emoji-picker';
import { computeMessageGroupPositions } from './message-grouping';
import {
  applyOptimisticReaction,
  countEarlierReplies,
  formatCommentTime,
  mergeLatestThreadPage,
  prependOlderReplies,
  selectVisibleThreadReplies,
  THREAD_COLLAPSED_REPLY_LIMIT,
  THREAD_PAGE_SIZE,
} from './thread-comment-utils';
import { ReplyReferenceBlock } from './reply-reference-block';
import {
  ThreadBranch,
  threadLineContinues,
  type ThreadBranchGeometry,
} from './thread-branch';
import {
  SmilePlus,
  CornerUpLeft,
  MessageCircle,
  Download,
  FileText,
  ExternalLink,
  Play,
  Pause,
  Video,
  BookOpenCheck,
  CalendarDays,
  ClipboardList,
  CreditCard,
  GraduationCap,
  Image as ImageIcon,
  LocateFixed,
  MessageSquareText,
  NotebookPen,
  TrendingUp,
  Check,
  EyeOff,
  X,
  Pin,
} from 'lucide-react-native';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import type { AudioStatus } from 'expo-audio';
import * as WebBrowser from 'expo-web-browser';
import { supabase } from '@/lib/supabase/client';
import { Tooltip, TooltipContent, TooltipTrigger } from '@iconicedu/ui-native';
import { RoleAvatarBadge } from '@/components/profile/role-avatar-badge';
import { RoleNameIndicator } from '@/components/profile/role-name-indicator';
import { useTheme } from '@/providers/theme-provider';
import { profileAvatarColors } from '@/lib/profile-avatar-colors';
import { ChatImageViewer, type ChatImageViewerItem } from './chat-image-viewer';
import { ChatPdfViewer } from './chat-pdf-viewer';
import { AnimatedCollapsible } from './animated-collapsible';
import { PendingThreadReplyRow, ThreadRepliesSkeleton } from './message-skeletons';
import { animateNextLayout } from './conversation-reveal';
import type { ThreadReplyReveal } from '@/hooks/use-thread-reply-reveal';
import { subscribeThreadReplyEvents } from '@/lib/messages/thread-reply-events';
import { useDelayedFlag } from '@/hooks/use-delayed-flag';
import type { AttachmentPayload } from './attachment-sheet';
import { isOutsideMessageAudience } from '@iconicedu/utils';

import { AvatarImage } from '@/components/profile/avatar-image';
import { useTourMessageAnchor } from '@/components/tour/tour-message-target';
const CHANNEL_FILES_BUCKET = 'channel-files';

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Full "date · time" for a scheduled session, rendered in the session's own
// timezone when it carries one (otherwise the device timezone). Using the
// timezone explicitly keeps the displayed date/time correct instead of silently
// shifting it to wherever the device happens to be.
export function formatSessionDateTime(iso: string, timezone?: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const zone = timezone?.trim();
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  };
  try {
    return new Intl.DateTimeFormat('en-US', {
      ...options,
      ...(zone ? { timeZone: zone } : {}),
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(date);
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1_048_576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function isPdfAttachment(input: {
  name?: string | null;
  mimeType?: string | null;
}): boolean {
  const mimeType = input.mimeType?.toLowerCase() ?? '';
  const name = input.name?.toLowerCase() ?? '';
  return mimeType === 'application/pdf' || name.endsWith('.pdf');
}

type AvatarInfo = { url: string | null; seed: string };

export function getAvatarInfo(message: MessageVM): AvatarInfo {
  const profile = message.core.sender.profile as {
    avatar?: { source?: string; url?: string | null; seed?: string | null };
  };
  const avatar = profile.avatar;
  const url = avatar?.source === 'url' ? (avatar.url ?? null) : null;
  const seed =
    avatar?.source === 'seed'
      ? (avatar.seed ?? message.core.sender.ids.id)
      : message.core.sender.ids.id;
  return { url, seed };
}

// ─── Inline avatar (avoids NativeWind sizing issues on Image) ─────────────────

const AVATAR_SIZE = 36;
export function avatarBgColor(seed: string, themeKey?: string | null): string {
  return profileAvatarColors({ seed, themeKey }).bg;
}

export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return name[0]?.toUpperCase() ?? '?';
}

export function MessageAvatar({
  name,
  src,
  seed,
  role,
  presence,
  presenceStatus,
  themeKey,
  size = AVATAR_SIZE,
  badgeSizeOverride,
}: {
  name: string;
  src: string | null;
  seed: string;
  role?: string | null;
  presence?: MessageVM['core']['sender']['presence'];
  presenceStatus?: PresenceDisplayStatus | null;
  themeKey?: string | null;
  size?: number;
  badgeSizeOverride?: number;
}) {
  const radius = size / 2;
  const initialsSize = Math.max(10, Math.round(size * 0.36));
  const badgeSize = badgeSizeOverride ?? Math.max(10, Math.round(size * 0.42));
  const resolvedPresenceStatus =
    presenceStatus ?? presence?.displayStatus ?? presence?.liveStatus ?? null;
  const presenceColor = getAvatarPresenceColor(resolvedPresenceStatus);
  const avatarColors = profileAvatarColors({ seed, themeKey });
  const presenceSize = Math.max(10, Math.round(size * 0.28));
  const presenceBadge = presenceColor ? (
    <View
      accessibilityLabel={`Status: ${resolvedPresenceStatus}`}
      style={[
        avatarStyles.presenceBadge,
        {
          width: presenceSize,
          height: presenceSize,
          borderRadius: presenceSize / 2,
          backgroundColor: presenceColor,
        },
      ]}
      testID="message-avatar-presence"
    />
  ) : null;

  if (src) {
    return (
      <View style={[avatarStyles.wrap, { width: size, height: size }]}>
        <AvatarImage
          uri={src}
          style={{ width: size, height: size, borderRadius: radius }}
          accessibilityLabel={name}
        />
        <RoleAvatarBadge role={role} size={badgeSize} />
        {presenceBadge}
      </View>
    );
  }
  return (
    <View style={[avatarStyles.wrap, { width: size, height: size }]}>
      <View
        style={[
          avatarStyles.circle,
          {
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: avatarColors.bg,
          },
        ]}
      >
        <Text
          style={[
            avatarStyles.initials,
            { color: avatarColors.fg, fontSize: initialsSize },
          ]}
        >
          {getInitials(name)}
        </Text>
      </View>
      <RoleAvatarBadge role={role} size={badgeSize} />
      {presenceBadge}
    </View>
  );
}

function getAvatarPresenceColor(
  status?: PresenceDisplayStatus | string | null,
): string | null {
  if (status === 'online') return '#22c55e';
  if (status === 'away' || status === 'idle') return '#eab308';
  if (
    status === 'busy' ||
    status === 'in_class' ||
    status === 'teaching' ||
    status === 'reviewing_work'
  ) {
    return '#dc2626';
  }
  if (status === 'offline') return '#4b5563';
  return null;
}

const avatarStyles = StyleSheet.create({
  wrap: { position: 'relative' },
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: { color: '#fff', fontSize: 14, fontWeight: '700', letterSpacing: 0 },
  presenceBadge: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
});

// Deterministic color per sender name (Slack-style)
// Muted, flat sender-name tints — the earthy avatar mid-tones, which stay legible
// on both the light and dark message surface without reading as an error colour.
const NAME_COLORS = ['#547fb4', '#7a6aac', '#bd6a8c', '#4f9d62', '#c08a3e', '#cc5b52'];
export function senderColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

type S = ReturnType<typeof makeStyles>;

// ─── Emoji-only detection (mirrors web shouldHideMessageQuickActions) ─────────

const EMOJI_ONLY_RE =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*)/gu;

export function isEmojiOnlyText(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.replace(EMOJI_ONLY_RE, '').replace(/\s+/g, '').length === 0
  );
}

// ─── Inline text formatting (bold / italic / mentions) ───────────────────────

type FmtSegment =
  | { kind: 'text'; value: string }
  | { kind: 'bold'; value: string }
  | { kind: 'italic'; value: string }
  | { kind: 'mention'; value: string };

function buildFmtSegments(text: string, mentions?: MessageMentionVM[]): FmtSegment[] {
  const rawParts: Array<{ isText: boolean; value: string }> = [];

  if (mentions && mentions.length > 0) {
    const sorted = [...mentions].sort((a, b) => a.start - b.start);
    let cur = 0;
    for (const m of sorted) {
      if (m.start > cur) rawParts.push({ isText: true, value: text.slice(cur, m.start) });
      rawParts.push({ isText: false, value: `@${m.displayName}` });
      cur = m.end;
    }
    if (cur < text.length) rawParts.push({ isText: true, value: text.slice(cur) });
  } else {
    rawParts.push({ isText: true, value: text });
  }

  const segs: FmtSegment[] = [];
  const RE = /(\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  for (const part of rawParts) {
    if (!part.isText) {
      segs.push({ kind: 'mention', value: part.value });
      continue;
    }
    RE.lastIndex = 0;
    let cur = 0;
    let m: RegExpExecArray | null;
    while ((m = RE.exec(part.value)) !== null) {
      if (m.index > cur)
        segs.push({ kind: 'text', value: part.value.slice(cur, m.index) });
      if (typeof m[2] === 'string') segs.push({ kind: 'bold', value: m[2] });
      else if (typeof m[3] === 'string') segs.push({ kind: 'italic', value: m[3] });
      cur = m.index + m[0].length;
    }
    if (cur < part.value.length)
      segs.push({ kind: 'text', value: part.value.slice(cur) });
  }
  return segs;
}

function renderFmtSegments(segs: FmtSegment[], colors: AppColors): React.ReactNode {
  const mentionBg = colors.tealBg;
  const mentionColor = colors.teal;
  return segs.map((seg, i) => {
    if (seg.kind === 'bold')
      return (
        <Text key={i} style={{ fontWeight: '700' }}>
          {splitMessageTextByLinks(seg.value).map((part, partIndex) =>
            part.kind === 'link' ? (
              <Text
                key={partIndex}
                accessibilityRole="link"
                style={{ color: colors.teal, textDecorationLine: 'underline' }}
                onPress={() => openMessageLink(part.url)}
              >
                {part.value}
              </Text>
            ) : (
              <Text key={partIndex}>{part.value}</Text>
            ),
          )}
        </Text>
      );
    if (seg.kind === 'italic')
      return (
        <Text key={i} style={{ fontStyle: 'italic' }}>
          {splitMessageTextByLinks(seg.value).map((part, partIndex) =>
            part.kind === 'link' ? (
              <Text
                key={partIndex}
                accessibilityRole="link"
                style={{ color: colors.teal, textDecorationLine: 'underline' }}
                onPress={() => openMessageLink(part.url)}
              >
                {part.value}
              </Text>
            ) : (
              <Text key={partIndex}>{part.value}</Text>
            ),
          )}
        </Text>
      );
    if (seg.kind === 'mention')
      return (
        <Text
          key={i}
          style={{
            backgroundColor: mentionBg,
            color: mentionColor,
            fontWeight: '600',
          }}
        >
          {` ${seg.value} `}
        </Text>
      );
    return splitMessageTextByLinks(seg.value).map((part, partIndex) =>
      part.kind === 'link' ? (
        <Text
          key={`${i}-${partIndex}`}
          accessibilityRole="link"
          style={{ color: colors.teal, textDecorationLine: 'underline' }}
          onPress={() => openMessageLink(part.url)}
        >
          {part.value}
        </Text>
      ) : (
        <Text key={`${i}-${partIndex}`}>{part.value}</Text>
      ),
    );
  });
}

/** Mentions carry absolute [start,end) offsets into the full text — narrow them
 * to a single line's [lineStart,lineEnd) range when rendering list lines. */
function mentionsForLineRange(
  mentions: MessageMentionVM[] | undefined,
  lineStart: number,
  lineEnd: number,
): MessageMentionVM[] | undefined {
  if (!mentions?.length) return undefined;
  const inRange = mentions
    .filter((m) => m.start >= lineStart && m.end <= lineEnd)
    .map((m) => ({ ...m, start: m.start - lineStart, end: m.end - lineStart }));
  return inRange.length ? inRange : undefined;
}

function FormattedText({
  text,
  mentions,
  style,
  isOwn: _isOwn,
}: {
  text: string;
  mentions?: MessageMentionVM[];
  style?: StyleProp<TextStyle>;
  isOwn?: boolean;
}) {
  const { colors } = useTheme();

  if (!messageTextHasListLines(text)) {
    const segs = buildFmtSegments(text, mentions);
    return (
      <Text testID="message-text-content" style={style}>
        {renderFmtSegments(segs, colors)}
      </Text>
    );
  }

  // Block render: one row per line so bullet/numbered lines get their own
  // marker + indentation. Non-list lines within the same message still render
  // as plain inline text.
  const lines = parseMessageLines(text);
  const rawLines = text.split('\n');
  let cursor = 0;
  return (
    <View testID="message-text-content" style={listStyles.block}>
      {lines.map((line, i) => {
        const rawLine = rawLines[i] ?? '';
        const lineStart = cursor;
        // Advance cursor past this raw line (+1 for the '\n' that separated it).
        cursor += rawLine.length + 1;

        // Mention offsets are relative to the full raw text. For plain lines
        // `line.content` IS the raw line, so remapping is straightforward. List
        // lines have their marker stripped from `content`, so remapping mention
        // offsets onto them is an edge case we intentionally skip (mentions
        // can't be authored alongside list formatting on this branch anyway).
        const lineMentions =
          line.kind === 'plain'
            ? mentionsForLineRange(mentions, lineStart, lineStart + rawLine.length)
            : undefined;
        const segs = buildFmtSegments(line.content, lineMentions);

        if (line.kind === 'plain') {
          if (!line.content) {
            return <View key={i} style={listStyles.blankLine} />;
          }
          return (
            <Text key={i} style={style}>
              {renderFmtSegments(segs, colors)}
            </Text>
          );
        }

        return (
          <View key={i} testID="message-list-row" style={listStyles.listRow}>
            <Text testID="message-list-marker" style={[style, listStyles.listMarker]}>
              {line.kind === 'bullet' ? '•' : `${line.number}.`}
            </Text>
            <View testID="message-list-row-body" style={listStyles.listRowBody}>
              <Text style={style}>{renderFmtSegments(segs, colors)}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const listStyles = StyleSheet.create({
  block: { gap: 2 },
  blankLine: { height: 8 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  // The marker reuses the message text style, which is `width: '100%'` for the
  // plain-text path. Left as is, the marker claimed the whole row and the item
  // text rendered with zero width (only the bullets showed). Size it to itself.
  listMarker: {
    width: 'auto',
    maxWidth: undefined,
    minWidth: 16,
    flexGrow: 0,
    flexShrink: 0,
  },
  listRowBody: { flex: 1, minWidth: 0 },
});

// ─── Social bar: reactions + thread pill in one row ──────────────────────────

type SocialBarProps = {
  reactions: ReactionVM[];
  thread: ThreadVM | null;
  threadUnreadCount?: number;
  messageId: string;
  colors: AppColors;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadPress?: () => void;
  /** Replies in an existing thread; shown as a reply button beside the thread pill. */
  onReplyPress?: () => void;
  threadExpanded?: boolean;
  hideActions?: boolean;
  /** When true, emoji + reply buttons are shown but grayed-out and non-interactive. */
  disabledActions?: boolean;
  /** When true, the thread pill and reply button are hidden (used in thread replies). */
  hideThreadButton?: boolean;
  replyButtonLabel?: string;
  showActionControls?: boolean;
};

export function SocialBar({
  reactions,
  thread,
  threadUnreadCount,
  messageId,
  colors,
  onReactionToggle,
  onThreadPress,
  onReplyPress,
  threadExpanded,
  hideActions,
  disabledActions,
  hideThreadButton,
  replyButtonLabel,
  showActionControls = true,
}: SocialBarProps) {
  const [emojiPickerVisible, setEmojiPickerVisible] = useState(false);
  const hasThread = !!thread && thread.stats.messageCount > 0;
  const showsActionButtons = !hideActions && showActionControls;
  const showsThreadPill = hasThread && !hideThreadButton;

  if (!reactions.length && !showsActionButtons && !showsThreadPill) {
    return null;
  }

  const actionBtnStyle = {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };

  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
          marginTop: 4,
          minHeight: showsActionButtons || showsThreadPill ? 30 : undefined,
          alignItems: 'center',
        }}
      >
        {/* Existing reaction pills */}
        {reactions.map((r) => (
          <TouchableOpacity
            key={r.emoji}
            onPress={() => onReactionToggle?.(messageId, r.emoji)}
            activeOpacity={0.75}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              backgroundColor: r.reactedByMe ? colors.tealBg : colors.pageBg,
              borderWidth: 1,
              borderColor: r.reactedByMe ? colors.teal : colors.border,
              borderRadius: 20,
              paddingHorizontal: 10,
              paddingVertical: 5,
            }}
          >
            <Text style={{ fontSize: 15 }}>{r.emoji}</Text>
            <Text
              style={{
                fontSize: 13,
                color: r.reactedByMe ? colors.teal : colors.text,
                fontWeight: '600',
              }}
            >
              {r.count}
            </Text>
          </TouchableOpacity>
        ))}

        {showsActionButtons && (
          <>
            {/* Emoji reaction add button */}
            <TouchableOpacity
              onPress={disabledActions ? undefined : () => setEmojiPickerVisible(true)}
              activeOpacity={disabledActions ? 1 : 0.7}
              style={[actionBtnStyle, disabledActions && { opacity: 0.4 }]}
              accessibilityLabel="Add emoji reaction"
              accessibilityState={{ disabled: disabledActions ?? false }}
            >
              <SmilePlus size={16} color={colors.textMuted} />
            </TouchableOpacity>

            {/* Thread pill if exists, reply button if not — hidden inside thread view */}
            {!hideThreadButton &&
              (hasThread ? (
                <>
                  <ThreadPill
                    thread={thread!}
                    colors={colors}
                    // Expanding an existing thread only reads it, so it stays available in
                    // read-only views (replying inside is disabled separately).
                    onPress={onThreadPress ?? (() => {})}
                    expanded={threadExpanded}
                    unreadCount={threadUnreadCount}
                  />
                  {onReplyPress ? (
                    <ThreadReplyButton
                      colors={colors}
                      onPress={onReplyPress}
                      disabled={disabledActions ?? false}
                      inline
                    />
                  ) : null}
                </>
              ) : (
                <ThreadReplyButton
                  colors={colors}
                  onPress={onThreadPress}
                  disabled={disabledActions ?? false}
                  inline
                  label={replyButtonLabel}
                />
              ))}
          </>
        )}

        {/* Thread pill always visible when thread exists, unless inside a thread. */}
        {!showsActionButtons && showsThreadPill && (
          <ThreadPill
            thread={thread!}
            colors={colors}
            // Read-only viewers can still expand a thread to read the replies.
            onPress={onThreadPress ?? (() => {})}
            expanded={threadExpanded}
            unreadCount={threadUnreadCount}
          />
        )}
      </View>

      <EmojiPicker
        visible={emojiPickerVisible}
        onClose={() => setEmojiPickerVisible(false)}
        onEmojiSelect={(emoji) => {
          onReactionToggle?.(messageId, emoji);
        }}
      />
    </>
  );
}

// ─── Thread pill ──────────────────────────────────────────────────────────────

function ThreadPill({
  thread,
  colors,
  onPress,
  expanded,
  unreadCount,
}: {
  thread: ThreadVM;
  colors: AppColors;
  onPress: () => void;
  expanded?: boolean;
  unreadCount?: number;
}) {
  const count = thread.stats.messageCount;
  const participants = thread.participants.slice(0, 3);
  const resolvedUnreadCount = unreadCount ?? thread.readState?.unreadCount ?? 0;
  const hasUnread = resolvedUnreadCount > 0;

  const replyLabel = `${count} ${count === 1 ? 'reply' : 'replies'}`;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`${expanded ? 'Hide' : 'Show'} ${replyLabel}${
        hasUnread ? `, ${resolvedUnreadCount} new` : ''
      }`}
      accessibilityState={{ expanded: expanded ?? false }}
      hitSlop={4}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: expanded ? colors.tealBg : colors.pageBg,
        borderWidth: 1,
        borderColor: expanded ? colors.teal : colors.border,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 5,
      }}
    >
      {/* Chat bubble icon */}
      <MessageCircle size={13} color={expanded ? colors.teal : colors.textMuted} />

      {/* Reply count */}
      <Text
        style={{
          fontSize: 13,
          color: expanded ? colors.teal : colors.textMuted,
          fontWeight: '600',
        }}
      >
        {count} {count === 1 ? 'reply' : 'replies'}
      </Text>

      {hasUnread && (
        <View
          testID="thread-unread-new-badge"
          style={{
            borderRadius: 999,
            paddingHorizontal: 6,
            paddingVertical: 2,
            backgroundColor: colors.tealBg,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              lineHeight: 13,
              fontWeight: '700',
              color: colors.teal,
              textTransform: 'uppercase',
            }}
          >
            New
          </Text>
        </View>
      )}

      {hasUnread && (
        <View
          testID="thread-unread-count-badge"
          style={{
            minWidth: 20,
            height: 20,
            borderRadius: 10,
            paddingHorizontal: 6,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.teal,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 14,
              fontWeight: '700',
              color: colors.tealFg,
            }}
          >
            {resolvedUnreadCount}
          </Text>
        </View>
      )}

      {/* Overlapping participant initials/avatars */}
      {participants.length > 0 && (
        <View style={{ flexDirection: 'row', marginLeft: 2 }}>
          {participants.map((p, i) => {
            const name = p.profile.displayName;
            const avatarProfile = p.profile as {
              avatar?: { source?: string; url?: string | null; seed?: string | null };
              kind?: string | null;
              ui?: { themeKey?: string | null } | null;
            };
            const src =
              avatarProfile.avatar?.source === 'url'
                ? (avatarProfile.avatar.url ?? null)
                : null;
            const seed =
              avatarProfile.avatar?.source === 'seed'
                ? (avatarProfile.avatar.seed ?? p.ids.id)
                : p.ids.id;
            const avatarColors = profileAvatarColors({
              seed,
              themeKey: avatarProfile.ui?.themeKey,
            });
            return src ? (
              <View
                key={p.ids.id}
                style={{
                  width: 20,
                  height: 20,
                  marginLeft: i > 0 ? -6 : 0,
                  zIndex: participants.length - i,
                  position: 'relative',
                }}
              >
                <AvatarImage
                  uri={src}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: colors.pageBg,
                  }}
                />
                <RoleAvatarBadge
                  role={avatarProfile.kind}
                  size={10}
                  style={{ top: -2 }}
                />
              </View>
            ) : (
              <View
                key={p.ids.id}
                style={{
                  width: 20,
                  height: 20,
                  marginLeft: i > 0 ? -6 : 0,
                  zIndex: participants.length - i,
                  position: 'relative',
                }}
              >
                <View
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    backgroundColor: avatarColors.bg,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1.5,
                    borderColor: colors.pageBg,
                  }}
                >
                  <Text
                    style={{ color: avatarColors.fg, fontSize: 9, fontWeight: '700' }}
                  >
                    {getInitials(name)[0]}
                  </Text>
                </View>
                <RoleAvatarBadge
                  role={avatarProfile.kind}
                  size={10}
                  style={{ top: -2 }}
                />
              </View>
            );
          })}
        </View>
      )}
    </TouchableOpacity>
  );
}

export { findInlineUnreadStartIndex };

function InlineUnreadDivider({ count, colors }: { count?: number; colors: AppColors }) {
  const label = count && count > 0 ? `New messages (${count})` : 'New messages';
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8, gap: 8 }}
    >
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      <View
        style={{
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.inputBg,
          borderRadius: 999,
          paddingHorizontal: 10,
          paddingVertical: 4,
        }}
      >
        <Text
          style={{
            fontSize: 11,
            fontWeight: '700',
            textTransform: 'uppercase',
            letterSpacing: 0.5,
            color: colors.textMuted,
          }}
        >
          {label}
        </Text>
      </View>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
    </View>
  );
}

export function VisibilityBadge({
  message,
  colors,
  currentProfileId,
  audienceParticipants,
}: {
  message: MessageVM;
  colors: AppColors;
  currentProfileId?: string;
  audienceParticipants?: MessageAudienceParticipant[];
}) {
  const sender = message.core.sender;
  const copy = getMessageVisibilityCopy({
    visibility: message.core.visibility,
    currentProfileId,
    // The sender may not be a channel member (e.g. staff posting as an observer).
    participants: [
      ...(audienceParticipants ?? []),
      ...(sender?.ids.id &&
      !(audienceParticipants ?? []).some(
        (participant) => participant.id === sender.ids.id,
      )
        ? [
            {
              id: sender.ids.id,
              name: sender.profile.displayName,
              role: sender.kind ?? null,
            },
          ]
        : []),
    ],
  });
  if (!copy) return null;
  // Staff can review private messages they are not part of, read-only.
  const isStaffReview = isOutsideMessageAudience({
    visibility: message.core.visibility,
    senderProfileId: message.core.sender.ids.id,
    viewerProfileId: currentProfileId,
  });

  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger
        accessibilityRole="button"
        accessibilityLabel={`${copy.summary}${isStaffReview ? '. Staff view, read-only' : ''}. Tap to show names`}
        hitSlop={8}
      >
        <View
          testID="message-visibility-badge"
          style={[
            visibilityBadgeStyles.badge,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
            },
          ]}
        >
          <EyeOff size={10} color={colors.textMuted} />
          <Text
            style={[visibilityBadgeStyles.label, { color: colors.textMuted }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {copy.summary}
          </Text>
        </View>
      </TooltipTrigger>
      <TooltipContent
        sideOffset={6}
        className="rounded-xl px-3 py-2"
        style={visibilityBadgeStyles.tooltip}
      >
        <View style={{ gap: 3 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#f8fafc' }}>
            Visible to
          </Text>
          {copy.audienceNames.map((name, index) => (
            <Text
              key={`${name}:${index}`}
              style={{ fontSize: 12, fontWeight: '500', color: '#f8fafc' }}
            >
              {name}
            </Text>
          ))}
          {isStaffReview ? (
            <Text
              testID="message-staff-review-note"
              style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}
            >
              Staff view · you can read this but not reply
            </Text>
          ) : null}
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

const visibilityBadgeStyles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    maxWidth: 190,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 4,
    gap: 4,
  },
  label: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: '600',
  },
  tooltip: {
    maxWidth: 280,
    borderRadius: 12,
  },
});

// ─── Pinned indicator (issue #264 P2) ─────────────────────────────────────

export function PinnedIndicator({ colors }: { colors: AppColors }) {
  return (
    <View testID="message-pinned-indicator" style={{ marginHorizontal: 2 }}>
      <Pin size={11} color={colors.teal} fill={colors.teal} />
    </View>
  );
}

// ─── Inline thread comments (comment-style replies under a parent bubble) ────
// Replies sit in a bubble-width column attached to the parent by a connector
// rule: small avatar, one quiet "Name · 2h" header, the same chat bubble and
// the same SocialBar (reactions, emoji, reply) as main-list messages.
// Consecutive replies from one person share a header (message-grouping), and
// long threads collapse to the latest few with "View N earlier replies".

const THREAD_COMMENT_AVATAR = 28;
/** Space above a reply that starts a new author's run. */
const THREAD_ROW_GAP = 10;
/**
 * Thread line along the left edge of the bubble column, with replies indented
 * past it so each branch curves into the reply's avatar (same style as the feed).
 */
const THREAD_GEOMETRY: ThreadBranchGeometry = { lineX: 8, gutter: 24, radius: 10 };
/** How long a sent reply's placeholder may wait for the real reply to load. */
const PENDING_REPLY_BACKSTOP_MS = 10_000;
/** A thread load shorter than this opens straight onto the replies, no skeleton. */
const THREAD_SKELETON_DELAY_MS = 180;

function ThreadCommentRow({
  message,
  colors,
  currentProfileId,
  isGroupStart,
  showActions,
  isReadOnly,
  isNew = false,
  isHighlighted = false,
  onReply,
  onReactionToggle,
  onLongPress,
  onProfilePress,
}: {
  message: MessageVM;
  colors: AppColors;
  currentProfileId?: string;
  /** First reply of a same-sender run: shows the avatar and name/time header. */
  isGroupStart: boolean;
  /** Last reply of a same-sender run: shows the add-reaction / reply controls. */
  showActions: boolean;
  isReadOnly: boolean;
  /** Tags a reply the reader had not seen when the thread opened. */
  isNew?: boolean;
  /** Tints the reply a notification pointed at. */
  isHighlighted?: boolean;
  onReply?: () => void;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onLongPress?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
}) {
  const senderName = message.core.sender.profile.displayName;
  const isOwn = !!currentProfileId && message.core.sender.ids.id === currentProfileId;
  const displayName = isOwn ? 'You' : senderName;
  const { url: src, seed } = getAvatarInfo(message);
  const text = (message as { content?: { text?: string } }).content?.text ?? '';
  const mentions = (message as { content?: { mentions?: MessageMentionVM[] } }).content
    ?.mentions;
  const isEdited = message.core.type === 'text' && message.state?.isEdited === true;
  // A "New" reply keeps its header so the badge stays visible.
  const showHeader = isGroupStart || isNew;

  return (
    <Pressable
      testID={isHighlighted ? 'inline-reply-highlighted' : 'thread-comment-row'}
      accessibilityHint={isNew ? 'New reply' : undefined}
      accessibilityLabel={showHeader ? undefined : `${displayName}, continued reply`}
      onLongPress={onLongPress ? () => onLongPress(message) : undefined}
      delayLongPress={350}
      style={[
        // Spacing above comes from the ThreadBranch wrapper, so the line is unbroken.
        { flexDirection: 'row', gap: 8 },
        isHighlighted && {
          backgroundColor: colors.tealBg,
          borderRadius: 10,
          marginHorizontal: -6,
          paddingHorizontal: 6,
          paddingVertical: 4,
        },
      ]}
    >
      {showHeader ? (
        <Pressable
          onPress={onProfilePress ? () => onProfilePress(message.core.sender) : undefined}
          disabled={!onProfilePress}
          hitSlop={4}
          accessibilityLabel={`${senderName} profile avatar`}
        >
          <MessageAvatar
            name={senderName}
            src={src}
            seed={seed}
            role={null}
            themeKey={message.core.sender.ui?.themeKey}
            size={THREAD_COMMENT_AVATAR}
            badgeSizeOverride={12}
          />
        </Pressable>
      ) : (
        <View
          testID="thread-comment-avatar-spacer"
          style={{ width: THREAD_COMMENT_AVATAR }}
        />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        {showHeader ? (
          <View
            testID="thread-comment-header"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              marginBottom: 2,
            }}
          >
            <RoleNameIndicator
              name={displayName}
              role={null}
              iconSize={12}
              textStyle={{ fontSize: 14, fontWeight: '600', color: colors.text }}
            />
            <Text style={{ fontSize: 13, color: colors.textMuted }}>
              · {formatCommentTime(message.core.createdAt)}
            </Text>
            {isNew && (
              <View
                testID="inline-reply-new-badge"
                style={{
                  marginLeft: 2,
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
            )}
          </View>
        ) : null}
        <View
          testID="thread-comment-bubble"
          style={{
            alignSelf: 'stretch',
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: isOwn ? colors.bubbleOwn : colors.bubbleOther,
          }}
        >
          <FormattedText
            text={text}
            mentions={mentions}
            style={{ fontSize: 15, lineHeight: 20, color: colors.text }}
          />
          {isEdited && (
            <Text
              style={{ fontSize: 11, color: colors.textFaint, marginTop: 2 }}
              accessibilityLabel="Edited"
            >
              (edited)
            </Text>
          )}
        </View>
        {/* Same reaction pills, emoji button and reply button as main-list messages. */}
        <SocialBar
          reactions={message.social?.reactions ?? []}
          thread={null}
          messageId={message.ids.id}
          colors={colors}
          onReactionToggle={isReadOnly ? undefined : onReactionToggle}
          onThreadPress={onReply}
          disabledActions={isReadOnly || !onReply}
          showActionControls={showActions}
        />
      </View>
    </Pressable>
  );
}

function ThreadComments({
  replies,
  colors,
  currentProfileId,
  isReadOnly,
  newReplyIds,
  highlightedReplyId,
  unreadStartReplyId,
  unreadCount,
  onReply,
  onReactionToggle,
  onLongPress,
  onProfilePress,
  totalReplyCount,
  hasOlderReplies = false,
  loadingOlderReplies = false,
  onLoadOlderReplies,
  hasTrailingBranch = false,
}: {
  replies: MessageVM[];
  colors: AppColors;
  currentProfileId?: string;
  isReadOnly: boolean;
  newReplyIds: ReadonlySet<string>;
  highlightedReplyId?: string | null;
  /** Where the "New messages" divider goes (null when there is none). */
  unreadStartReplyId: string | null;
  unreadCount?: number;
  onReply?: () => void;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onLongPress?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  /** Reply count from the thread stats, for the "View N earlier" label. */
  totalReplyCount?: number;
  /** More replies exist on the server before the oldest loaded one. */
  hasOlderReplies?: boolean;
  loadingOlderReplies?: boolean;
  onLoadOlderReplies?: () => void;
  /** Another branch follows these replies (a reply still sending). */
  hasTrailingBranch?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const { visible, hiddenCount } = selectVisibleThreadReplies({
    replies,
    expanded: showAll,
    mustShowReplyIds: [unreadStartReplyId, highlightedReplyId],
  });
  const groupPositions = useMemo(
    () =>
      computeMessageGroupPositions(replies, { breakBeforeMessageId: unreadStartReplyId }),
    [replies, unreadStartReplyId],
  );
  const firstVisibleId = visible[0]?.ids.id;
  // The first row after "View earlier" always needs its header; a header row
  // (avatar) gets its own branch off the thread line. A "New" reply keeps its
  // header too (see ThreadCommentRow).
  const branchStarts = visible.map(
    (reply) =>
      (groupPositions.get(reply.ids.id)?.isGroupStart ?? true) ||
      reply.ids.id === firstVisibleId ||
      newReplyIds.has(reply.ids.id),
  );
  const lineContinues = threadLineContinues(branchStarts, {
    trailingBranch: hasTrailingBranch,
  });
  const canLoadOlder = hasOlderReplies && !!onLoadOlderReplies;
  const earlierCount = countEarlierReplies({
    hiddenLoaded: hiddenCount,
    loaded: replies.length,
    total: totalReplyCount,
    hasOlderOnServer: canLoadOlder,
  });
  const earlierLabel =
    earlierCount > 0
      ? `View ${earlierCount} earlier ${earlierCount === 1 ? 'reply' : 'replies'}`
      : 'View earlier replies';
  // First reveal the loaded-but-collapsed replies, then page older ones in.
  const handleViewEarlier = () => {
    setShowAll(true);
    if (hiddenCount === 0 && canLoadOlder) onLoadOlderReplies?.();
  };

  return (
    <View testID="thread-comments">
      {loadingOlderReplies ? (
        <ThreadBranch
          kind="pass"
          continues
          color={colors.border}
          geometry={THREAD_GEOMETRY}
        >
          <ThreadRepliesSkeleton rows={1} colors={colors} />
        </ThreadBranch>
      ) : earlierCount > 0 || canLoadOlder ? (
        <ThreadBranch
          kind="pass"
          continues
          color={colors.border}
          geometry={THREAD_GEOMETRY}
        >
          <TouchableOpacity
            testID="thread-view-earlier"
            onPress={handleViewEarlier}
            disabled={loadingOlderReplies}
            activeOpacity={0.7}
            hitSlop={6}
            accessibilityLabel={earlierLabel}
            accessibilityState={{ busy: loadingOlderReplies }}
            style={{ paddingTop: 6, alignSelf: 'flex-start', minHeight: 24 }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textMuted }}>
              {earlierLabel}
            </Text>
          </TouchableOpacity>
        </ThreadBranch>
      ) : null}
      {visible.map((reply, index) => {
        const position = groupPositions.get(reply.ids.id);
        const startsBranch = branchStarts[index]!;
        return (
          <React.Fragment key={reply.ids.id}>
            {unreadStartReplyId === reply.ids.id && (
              <ThreadBranch
                kind="pass"
                continues
                color={colors.border}
                geometry={THREAD_GEOMETRY}
              >
                <InlineUnreadDivider count={unreadCount} colors={colors} />
              </ThreadBranch>
            )}
            <ThreadBranch
              kind={startsBranch ? 'branch' : 'pass'}
              continues={lineContinues[index]!}
              color={colors.border}
              geometry={THREAD_GEOMETRY}
              // A continued reply sits close under the one above.
              paddingTop={startsBranch ? THREAD_ROW_GAP : 2}
              branchY={THREAD_ROW_GAP + THREAD_COMMENT_AVATAR / 2}
            >
              <ThreadCommentRow
                message={reply}
                colors={colors}
                currentProfileId={currentProfileId}
                isGroupStart={
                  (position?.isGroupStart ?? true) || reply.ids.id === firstVisibleId
                }
                showActions={position?.isGroupEnd ?? true}
                isReadOnly={isReadOnly}
                isNew={newReplyIds.has(reply.ids.id)}
                isHighlighted={highlightedReplyId === reply.ids.id}
                onReply={onReply}
                onReactionToggle={onReactionToggle}
                onLongPress={onLongPress}
                onProfilePress={onProfilePress}
              />
            </ThreadBranch>
          </React.Fragment>
        );
      })}
    </View>
  );
}

export function ThreadReplyButton({
  colors,
  onPress,
  disabled,
  inline = false,
  label,
}: {
  colors: AppColors;
  onPress?: () => void;
  disabled?: boolean;
  inline?: boolean;
  label?: string;
}) {
  return (
    <TouchableOpacity
      onPress={disabled ? undefined : onPress}
      activeOpacity={disabled ? 1 : 0.75}
      accessibilityLabel="Reply to thread"
      accessibilityState={{ disabled: disabled ?? false }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: inline ? 'auto' : 'flex-start',
        marginTop: inline ? 0 : 8,
        paddingHorizontal: 8,
        paddingVertical: inline ? 4 : 5,
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.card,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <CornerUpLeft size={14} color={colors.textMuted} />
      {label ? (
        <Text style={{ color: colors.textMuted, fontSize: 14, fontWeight: '600' }}>
          {label}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

// ─── Card sub-renderers ───────────────────────────────────────────────────────

function CardHeader({
  icon: Icon,
  label,
  tag,
  colors,
  s,
}: {
  icon: React.ComponentType<{ size?: number; color?: string }>;
  label: string;
  tag?: string;
  colors: AppColors;
  s: S;
}) {
  return (
    <View style={s.cardHeader}>
      <Icon size={16} color={colors.teal} />
      <Text style={[s.cardHeaderLabel, { color: colors.teal }]}>{label}</Text>
      {!!tag && (
        <View style={[s.subjectTag, { backgroundColor: colors.tealBg }]}>
          <Text style={[s.subjectTagText, { color: colors.teal }]}>{tag}</Text>
        </View>
      )}
    </View>
  );
}

function AssignmentCard({
  message,
  colors,
  s,
}: {
  message: LessonAssignmentMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { assignment } = message;
  const diffColor =
    { beginner: colors.success, intermediate: colors.warning, advanced: colors.red }[
      assignment.difficulty ?? 'intermediate'
    ] ?? colors.textMuted;
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader
        icon={BookOpenCheck}
        label="Assignment"
        tag={assignment.subject}
        colors={colors}
        s={s}
      />
      <Text style={[s.cardTitle, { color: colors.text }]}>{assignment.title}</Text>
      <Text style={[s.cardDesc, { color: colors.textMuted }]}>
        {assignment.description}
      </Text>
      <View style={s.cardMeta}>
        <Text style={[s.metaChip, { color: colors.textMuted }]}>
          Due {formatDate(assignment.dueAt)}
        </Text>
        {!!assignment.estimatedDuration && (
          <Text style={[s.metaChip, { color: colors.textMuted }]}>
            {assignment.estimatedDuration} min
          </Text>
        )}
        {!!assignment.difficulty && (
          <Text style={[s.metaChip, { color: diffColor, fontWeight: '600' }]}>
            {assignment.difficulty[0]!.toUpperCase() + assignment.difficulty.slice(1)}
          </Text>
        )}
      </View>
      {assignment.attachments?.map((att, i) => (
        <View key={i} style={[s.attachRow, { borderColor: colors.border }]}>
          <FileText size={14} color={colors.textMuted} />
          <Text style={[s.attachName, { color: colors.text }]} numberOfLines={1}>
            {att.name}
          </Text>
        </View>
      ))}
    </View>
  );
}

function SessionSummaryCard({
  message,
  colors,
  s,
}: {
  message: SessionSummaryMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { session } = message;
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader icon={ClipboardList} label="Session Summary" colors={colors} s={s} />
      <Text style={[s.cardTitle, { color: colors.text }]}>{session.title}</Text>
      <Text style={[s.metaChip, { color: colors.textMuted, marginBottom: 4 }]}>
        {formatDate(session.startAt)}
        {session.durationMinutes ? ` · ${session.durationMinutes} min` : ''}
      </Text>
      <Text style={[s.cardDesc, { color: colors.textMuted }]}>{session.summary}</Text>
      {!!session.highlights?.length && (
        <View style={{ marginTop: 10 }}>
          <Text style={[s.sectionLabel, { color: colors.text }]}>Highlights</Text>
          {session.highlights.map((h, i) => (
            <Text key={i} style={[s.listItem, { color: colors.textMuted }]}>
              ✓ {h}
            </Text>
          ))}
        </View>
      )}
      {!!session.nextSteps?.length && (
        <View style={{ marginTop: 8 }}>
          <Text style={[s.sectionLabel, { color: colors.text }]}>Next Steps</Text>
          {session.nextSteps.map((step, i) => (
            <Text key={i} style={[s.listItem, { color: colors.textMuted }]}>
              → {step}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function ProgressCard({
  message,
  colors,
  s,
}: {
  message: ProgressUpdateMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { progress } = message;
  const target = progress.targetValue ?? Math.max(progress.currentValue * 1.3, 100);
  const currRatio = Math.min(progress.currentValue / target, 1);
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader
        icon={TrendingUp}
        label="Progress Update"
        tag={progress.subject}
        colors={colors}
        s={s}
      />
      <Text style={[s.cardTitle, { color: colors.text }]}>{progress.metric}</Text>
      <View style={{ marginVertical: 10 }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginBottom: 6,
          }}
        >
          <Text style={{ color: colors.textMuted, fontSize: 14 }}>
            Before: {progress.previousValue}%
          </Text>
          <Text style={{ color: colors.teal, fontSize: 14, fontWeight: '700' }}>
            Now: {progress.currentValue}%
          </Text>
        </View>
        <View style={[s.progressTrack, { backgroundColor: colors.inputBg }]}>
          <View
            style={[
              s.progressFill,
              {
                width: `${Math.round(currRatio * 100)}%` as `${number}%`,
                backgroundColor: colors.teal,
              },
            ]}
          />
        </View>
        {!!progress.targetValue && (
          <Text style={{ color: colors.textFaint, fontSize: 12, marginTop: 4 }}>
            Target: {progress.targetValue}%
          </Text>
        )}
      </View>
      <View style={[s.improvementBadge, { backgroundColor: colors.tealBg }]}>
        <Text style={{ color: colors.teal, fontWeight: '700', fontSize: 14 }}>
          +{progress.improvement} improvement
        </Text>
      </View>
      <Text style={[s.cardDesc, { color: colors.textMuted, marginTop: 8 }]}>
        {progress.summary}
      </Text>
    </View>
  );
}

function EventCard({
  message,
  colors,
  s,
}: {
  message: EventReminderMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { event } = message;
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader icon={CalendarDays} label="Event Reminder" colors={colors} s={s} />
      <Text style={[s.cardTitle, { color: colors.text }]}>{event.title}</Text>
      <Text style={[s.metaChip, { color: colors.textMuted }]}>
        {formatDate(event.startAt)} · {formatTime(event.startAt)}
        {event.endAt ? ` – ${formatTime(event.endAt)}` : ''}
      </Text>
      {!!event.location && (
        <View style={s.metaRow}>
          <LocateFixed size={13} color={colors.textMuted} />
          <Text style={[s.metaChip, { color: colors.textMuted }]}>{event.location}</Text>
        </View>
      )}
      {!!event.meetingLink && (
        <TouchableOpacity
          style={[s.joinBtn, { backgroundColor: colors.teal }]}
          onPress={() => void openLiveSession(event.meetingLink!)}
        >
          <Text style={{ color: colors.tealFg, fontWeight: '700', fontSize: 14 }}>
            Join Meeting
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function HomeworkCard({
  message,
  colors,
  s,
}: {
  message: HomeworkSubmissionMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { homework } = message;
  const statusColor =
    homework.status === 'graded'
      ? colors.success
      : homework.status === 'needs-revision'
        ? colors.warning
        : colors.teal;
  const statusLabel = {
    submitted: 'Submitted',
    graded: 'Graded',
    'needs-revision': 'Needs Revision',
  }[homework.status];
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader icon={NotebookPen} label="Homework Submitted" colors={colors} s={s} />
      <Text style={[s.cardTitle, { color: colors.text }]}>
        {homework.assignmentTitle}
      </Text>
      <View style={[s.statusBadge, { backgroundColor: statusColor + '22' }]}>
        <Text style={{ color: statusColor, fontWeight: '600', fontSize: 13 }}>
          {statusLabel}
        </Text>
      </View>
      {homework.attachments.map((att, i) => (
        <View key={i} style={[s.attachRow, { borderColor: colors.border }]}>
          {att.type === 'image' ? (
            <ImageIcon size={14} color={colors.textMuted} />
          ) : (
            <FileText size={14} color={colors.textMuted} />
          )}
          <Text style={[s.attachName, { color: colors.text }]} numberOfLines={1}>
            {att.name}
          </Text>
        </View>
      ))}
      {!!homework.grade && (
        <Text style={[s.metaChip, { color: colors.textMuted, marginTop: 6 }]}>
          Grade: {homework.grade}
        </Text>
      )}
      {!!homework.feedback && (
        <Text style={[s.cardDesc, { color: colors.textMuted }]}>{homework.feedback}</Text>
      )}
    </View>
  );
}

function FeedbackRequestCard({
  message,
  colors,
  s,
}: {
  message: FeedbackRequestMessageVM;
  colors: AppColors;
  s: S;
}) {
  const prompt = message.feedback?.prompt ?? message.content?.text ?? '';
  const rating = message.feedback?.rating;
  const comment = message.feedback?.comment;
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader
        icon={MessageSquareText}
        label="Feedback Request"
        tag={message.feedback?.sessionTitle ?? undefined}
        colors={colors}
        s={s}
      />
      {!!prompt && (
        <Text style={[s.cardDesc, { color: colors.textMuted }]}>{prompt}</Text>
      )}
      {rating !== null && rating !== undefined && (
        <Text style={[s.metaChip, { color: colors.textMuted, marginTop: 4 }]}>
          {'★'.repeat(rating)}
          {'☆'.repeat(Math.max(0, 5 - rating))} {rating}/5
        </Text>
      )}
      {!!comment && (
        <Text style={[s.cardDesc, { color: colors.textMuted, marginTop: 4 }]}>
          {comment}
        </Text>
      )}
    </View>
  );
}

function SessionBookingCard({
  message,
  colors,
  s,
}: {
  message: SessionBookingMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { session } = message;
  const endAt = session.durationMinutes
    ? new Date(Date.parse(session.startAt) + session.durationMinutes * 60_000)
    : undefined;
  const joinState = useSessionJoinState(
    session.startAt,
    endAt && Number.isFinite(endAt.getTime()) ? endAt.toISOString() : undefined,
  );
  const joinDisabled =
    joinState.disabled ||
    session.status === 'cancelled' ||
    session.status === 'completed';
  const statusColor =
    {
      scheduled: colors.textMuted,
      confirmed: colors.success,
      cancelled: colors.red,
      completed: colors.teal,
    }[session.status] ?? colors.textMuted;
  const statusLabel = {
    scheduled: 'Scheduled',
    confirmed: 'Confirmed',
    cancelled: 'Cancelled',
    completed: 'Completed',
  }[session.status];
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader
        icon={GraduationCap}
        label="Session Booked"
        tag={session.subject}
        colors={colors}
        s={s}
      />
      <Text style={[s.cardTitle, { color: colors.text }]}>{session.title}</Text>
      <Text style={[s.metaChip, { color: colors.textMuted }]}>
        {formatDate(session.startAt)} · {formatTime(session.startAt)}
        {session.durationMinutes ? ` · ${session.durationMinutes} min` : ''}
      </Text>
      <View style={[s.statusBadge, { backgroundColor: statusColor + '22' }]}>
        <Text style={{ color: statusColor, fontWeight: '600', fontSize: 13 }}>
          {statusLabel}
        </Text>
      </View>
      {!!session.meetingLink && (
        <TouchableOpacity
          style={[
            s.joinBtn,
            { backgroundColor: joinDisabled ? colors.inputBg : colors.teal },
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: joinDisabled }}
          disabled={joinDisabled}
          onPress={() => void openLiveSession(session.meetingLink!)}
        >
          <Text
            style={{
              color: joinDisabled ? colors.textMuted : colors.tealFg,
              fontWeight: '700',
              fontSize: 14,
            }}
          >
            {session.status === 'cancelled'
              ? 'Unavailable'
              : session.status === 'completed'
                ? 'Class ended'
                : joinState.label}
          </Text>
        </TouchableOpacity>
      )}
      {joinState.live && !joinDisabled && (
        <Text style={[s.metaChip, { color: colors.teal }]}>Live now</Text>
      )}
    </View>
  );
}

function PaymentReminderCard({
  message,
  colors,
  s,
}: {
  message: PaymentReminderMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { payment } = message;
  const statusColor =
    { pending: colors.warning, paid: colors.success, overdue: colors.red }[
      payment.status
    ] ?? colors.textMuted;
  const statusLabel = { pending: 'Pending', paid: 'Paid', overdue: 'Overdue' }[
    payment.status
  ];
  return (
    <View style={[s.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <CardHeader icon={CreditCard} label="Payment Reminder" colors={colors} s={s} />
      <Text style={[s.cardTitle, { color: colors.text }]}>
        {payment.currency} {payment.amount.toLocaleString()}
      </Text>
      <View style={[s.statusBadge, { backgroundColor: statusColor + '22' }]}>
        <Text style={{ color: statusColor, fontWeight: '600', fontSize: 13 }}>
          {statusLabel}
        </Text>
      </View>
      <Text style={[s.metaChip, { color: colors.textMuted, marginTop: 6 }]}>
        Due {formatDate(payment.dueAt)}
      </Text>
      {!!payment.description && (
        <Text style={[s.cardDesc, { color: colors.textMuted }]}>
          {payment.description}
        </Text>
      )}
    </View>
  );
}

function SessionCompleteBar({
  message,
  colors,
  s,
}: {
  message: SessionCompleteMessageVM;
  colors: AppColors;
  s: S;
}) {
  const { session } = message;
  const [confirmed, setConfirmed] = useState(Boolean(session.completedAt));
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  const timezone =
    'timezone' in session && typeof session.timezone === 'string'
      ? session.timezone
      : null;
  const sessionWhen = formatSessionDateTime(session.startAt, timezone);

  return (
    <View style={s.sessionCompleteRow}>
      <View style={[s.sessionCompleteLine, { backgroundColor: colors.border }]} />
      <View style={s.sessionCompleteCenter}>
        <View
          style={[
            s.sessionCompleteIcon,
            { backgroundColor: colors.tealBg, borderColor: colors.teal },
          ]}
        >
          <Check size={14} color={colors.teal} />
        </View>
        <Text
          style={[s.sessionCompleteTitle, { color: colors.textMuted }]}
          numberOfLines={2}
        >
          {session.title}
        </Text>
        {!!sessionWhen && (
          <Text style={{ fontSize: 11, color: colors.textFaint }}>{sessionWhen}</Text>
        )}
        {confirmed ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              marginTop: 2,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.teal }}>
              Marked complete
            </Text>
            <TouchableOpacity
              onPress={() => setDismissed(true)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Dismiss completed session"
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                backgroundColor: colors.card,
              }}
            >
              <X size={13} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            onPress={() => setConfirmed(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Mark session complete"
            style={{
              marginTop: 2,
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: colors.tealBg,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: '700', color: colors.teal }}>
              Mark complete
            </Text>
          </TouchableOpacity>
        )}
      </View>
      <View style={[s.sessionCompleteLine, { backgroundColor: colors.border }]} />
    </View>
  );
}

// ─── LiveSessionStartedCard ───────────────────────────────────────────────────

const DEFAULT_LIVE_SESSION_DURATION_MS = 30 * 60 * 1000;

function liveSessionEndTime(msg: LiveSessionStartedMessageVM): number {
  const ls = msg.liveSession;
  if (!ls || ls.status === 'ended') return -Infinity;
  const startedAt = Date.parse(ls.startedAt);
  const endsAt = ls.endsAt ? Date.parse(ls.endsAt) : NaN;
  return Number.isFinite(endsAt)
    ? endsAt
    : Number.isFinite(startedAt)
      ? startedAt + DEFAULT_LIVE_SESSION_DURATION_MS
      : NaN;
}

function LiveSessionStartedCard({
  message,
  colors,
  s,
}: {
  message: LiveSessionStartedMessageVM;
  colors: AppColors;
  s: S;
}) {
  // Business logic mirrors packages/ui-web/.../live-session-started-message.utils.ts
  const liveSession = message.liveSession as
    | {
        status?: string;
        title?: string;
        startedByDisplayName?: string;
        provider?: string;
        joinUrl?: string;
        occurrenceLabel?: string;
        endsAt?: string;
        startedAt?: string;
      }
    | undefined;

  const endTime = liveSessionEndTime(message);
  const now = useSessionClock(Date.now() < endTime, [endTime]);
  const ended = endTime <= now;
  const title = ended ? 'Class ended' : (liveSession?.title ?? 'Live session');
  const buttonLabel = ended ? 'Class ended' : 'Join';

  return (
    <View
      style={[
        s.card,
        {
          borderColor: colors.border,
          backgroundColor: ended ? colors.inputBg : colors.card,
          gap: 12,
        },
      ]}
    >
      {/* Title + description + occurrence — mirrors web space-y-1 block */}
      <View style={{ gap: 4 }}>
        {!ended && <Text style={[s.metaChip, { color: colors.teal }]}>Live now</Text>}
        <Text
          style={{
            fontSize: 15,
            fontWeight: '600',
            color: ended ? colors.textMuted : colors.text,
          }}
        >
          {title}
        </Text>
        {!!liveSession && (
          <>
            <Text style={{ fontSize: 15, color: colors.textMuted }}>
              {liveSession.startedByDisplayName}{' '}
              {ended
                ? `ended this ${liveSession.provider ?? ''} live session.`
                : `started this ${liveSession.provider ?? ''} live session.`}
            </Text>
            {!!liveSession.occurrenceLabel && (
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                For {liveSession.occurrenceLabel}
              </Text>
            )}
          </>
        )}
      </View>

      {/* Join / Ended button — mirrors web <Button size="sm" variant={ended ? 'outline' : 'default'}> */}
      <TouchableOpacity
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          alignSelf: 'flex-start',
          borderRadius: 8,
          paddingVertical: 7,
          paddingHorizontal: 14,
          backgroundColor: ended ? colors.inputBg : colors.teal,
          borderWidth: ended ? 1 : 0,
          borderColor: colors.border,
        }}
        disabled={ended}
        activeOpacity={0.8}
        onPress={() => {
          if (!ended && liveSession?.joinUrl) {
            void openLiveSession(liveSession.joinUrl);
          }
        }}
      >
        <Video size={16} color={ended ? colors.textMuted : colors.tealFg} />
        <Text
          style={{
            fontSize: 14,
            fontWeight: '600',
            color: ended ? colors.textMuted : colors.tealFg,
          }}
        >
          {buttonLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Styles factory ───────────────────────────────────────────────────────────

function makeStyles(colors: AppColors) {
  return StyleSheet.create({
    // ── Outer row: avatar + content, aligned to top ──────────────────────────
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 2,
      gap: 12,
    },
    rowOwn: { flexDirection: 'row-reverse' },
    rowGroupStart: { paddingTop: 10 },

    // ── Avatar slot (always 36px to reserve space) ───────────────────────────
    avatarSlot: { width: 36, flexShrink: 0, alignItems: 'center' },

    // ── Content column ────────────────────────────────────────────────────────
    contentCol: { flex: 1, alignItems: 'flex-start', gap: 3 },
    contentColOwn: { alignItems: 'flex-end' },

    // ── Name + time row (inside bubble) ──────────────────────────────────────
    nameRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      gap: 6,
      marginBottom: 2,
    },
    nameRowOwn: { justifyContent: 'flex-end' },
    senderName: { fontSize: 15, fontWeight: '700' },
    msgTime: { fontSize: 12, color: colors.textFaint },

    // ── Message bubble ────────────────────────────────────────────────────────
    bubble: {
      width: '85%',
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    bubbleOther: {
      backgroundColor: colors.bubbleOther,
    },
    bubbleOwn: {
      backgroundColor: colors.bubbleOwn,
    },

    // ── Text inside bubble ────────────────────────────────────────────────────
    textContent: {
      width: '100%',
      flexShrink: 1,
      flexWrap: 'wrap',
      fontSize: 15,
      lineHeight: 20,
      color: colors.text,
    },
    textContentOwn: { color: colors.text },
    editedIndicator: {
      fontSize: 11,
      color: colors.textFaint,
      marginTop: 2,
    },
    editedIndicatorOwn: { color: colors.textFaint },
    emojiOnlyTextContent: {
      fontSize: 36,
      lineHeight: 42,
    },

    // ── File attachment ────────────────────────────────────────────────────────
    // width:'85%' (not maxWidth) gives a definite pixel width → flex:1 inside rows resolves
    fileBubble: {
      width: '85%' as const,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    fileCaptionBubble: {
      width: '85%' as const,
      maxWidth: '85%' as const,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    // File list: standalone card matching web "max-w-sm rounded-xl border border-border bg-muted/30"
    fileListWrap: {
      width: '85%' as const,
      borderWidth: 1,
      borderRadius: 12,
      overflow: 'hidden',
    },
    fileRowPadded: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
    // Icon: matches web "h-10 w-10 bg-primary/10 rounded-md"
    fileIcon: {
      width: 40,
      height: 40,
      borderRadius: 8,
      backgroundColor: colors.tealBg,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // ── Audio player — inner card matches web: rounded-2xl border bg-card px-3 py-3 ──
    audioCard: {
      borderWidth: 1,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    audioRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    playBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Waveform container: h-6 (24pt) with inner padding to match web rounded-xl border bg-muted/70 px-2
    waveformRow: {
      flexDirection: 'row' as const,
      alignItems: 'flex-end' as const,
      gap: 2,
      height: 24,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: 'transparent',
      paddingHorizontal: 4,
    },

    // ── Image message (matches web: rounded-xl, border, download btn overlay) ──
    imageWrapper: {
      maxWidth: 320,
      borderRadius: 12,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    imageGalleryWrapper: {
      maxWidth: '90%',
      flexDirection: 'row' as const,
      flexWrap: 'wrap' as const,
      gap: 8,
    },
    imageCaption: { marginBottom: 6 },
    imagePreview: { width: '100%' },
    galleryItem: {
      width: '48%',
      height: 192,
      borderRadius: 12,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    galleryItemImg: { width: '100%', height: '100%' },
    imageDownloadBtn: {
      position: 'absolute' as const,
      top: 12,
      right: 12,
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: 'rgba(0,0,0,0.5)',
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },

    // ── Link preview card ──────────────────────────────────────────────────────
    // width set inline as '85%' so the card is a direct child of contentCol — flex:1 inside resolves
    linkCard: { borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
    linkCardImgWrapper: {
      width: '100%',
      aspectRatio: 16 / 9,
      backgroundColor: colors.card,
      overflow: 'hidden',
    },
    linkCardImg: { width: '100%', height: '100%' },
    linkCardBody: { padding: 12 },
    linkCardTitle: { fontSize: 15, fontWeight: '600', marginBottom: 4 },
    linkCardDesc: { fontSize: 13, lineHeight: 17 },
    linkCardMeta: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 6,
      marginTop: 8,
    },
    linkCardFavicon: { width: 12, height: 12 },
    linkCardSite: { fontSize: 13, flex: 1 },

    // ── Structured cards (self-contained, no outer bubble) ────────────────────
    card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 4 },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    cardHeaderLabel: { fontSize: 14, fontWeight: '700', flex: 1 },
    subjectTag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
    subjectTagText: { fontSize: 12, fontWeight: '600' },
    cardTitle: { fontSize: 17, fontWeight: '700', marginBottom: 2 },
    cardDesc: { fontSize: 14, lineHeight: 19 },
    cardMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
    metaChip: { fontSize: 13 },
    sectionLabel: { fontSize: 13, fontWeight: '700', marginBottom: 4 },
    listItem: { fontSize: 14, lineHeight: 19 },
    attachRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderTopWidth: 1,
      paddingTop: 8,
      marginTop: 8,
    },
    attachName: { flex: 1, fontSize: 13, fontWeight: '500' },
    joinBtn: {
      borderRadius: 10,
      paddingVertical: 10,
      alignItems: 'center',
      marginTop: 10,
    },
    statusBadge: {
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 4,
      alignSelf: 'flex-start',
      marginTop: 4,
    },
    progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
    progressFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 4 },
    improvementBadge: {
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 4,
      alignSelf: 'flex-start',
      marginTop: 4,
    },

    // ── Session complete divider ───────────────────────────────────────────────
    sessionCompleteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 16,
      gap: 10,
    },
    sessionCompleteLine: { flex: 1, height: 1 },
    sessionCompleteCenter: { alignItems: 'center', gap: 4 },
    sessionCompleteIcon: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sessionCompleteTitle: {
      fontSize: 13,
      fontWeight: '600',
      textAlign: 'center',
      maxWidth: 160,
    },

    // ── Inline thread expansion ────────────────────────────────────────────────
    // Same width as the parent bubble and aligned with it (left for incoming,
    // right for own), with a connector rule so the replies read as attached
    // to that bubble rather than as new messages in the conversation.
    inlineThread: {
      width: '85%',
      paddingBottom: 2,
    },
    // The collapsible stretches across the content column, so own messages
    // push the thread right to sit under the (right-aligned) parent bubble.
    inlineThreadOwn: { alignSelf: 'flex-end' },
    threadLoadError: {
      color: colors.textMuted,
      fontSize: 12,
      lineHeight: 18,
      paddingVertical: 4,
    },
  });
}

// ─── Card type set ────────────────────────────────────────────────────────────

const CARD_TYPES = new Set([
  'lesson-assignment',
  'session-summary',
  'progress-update',
  'event-reminder',
  'homework-submission',
  'feedback-request',
  'session-booking',
  'payment-reminder',
  'live-session-started',
]);

export function isRichMessageType(type: string): boolean {
  return type === 'session-complete' || CARD_TYPES.has(type);
}

export function RichMessageContent({
  message,
  colors,
}: {
  message: MessageVM;
  colors: AppColors;
}) {
  const s = makeStyles(colors);
  const type = message.core.type;

  if (type === 'session-complete') {
    return (
      <SessionCompleteBar
        message={message as SessionCompleteMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'lesson-assignment') {
    return (
      <AssignmentCard
        message={message as LessonAssignmentMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'session-summary') {
    return (
      <SessionSummaryCard
        message={message as SessionSummaryMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'progress-update') {
    return (
      <ProgressCard message={message as ProgressUpdateMessageVM} colors={colors} s={s} />
    );
  }

  if (type === 'event-reminder') {
    return (
      <EventCard message={message as EventReminderMessageVM} colors={colors} s={s} />
    );
  }

  if (type === 'homework-submission') {
    return (
      <HomeworkCard
        message={message as HomeworkSubmissionMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'feedback-request') {
    return (
      <FeedbackRequestCard
        message={message as FeedbackRequestMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'session-booking') {
    return (
      <SessionBookingCard
        message={message as SessionBookingMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'payment-reminder') {
    return (
      <PaymentReminderCard
        message={message as PaymentReminderMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  if (type === 'live-session-started') {
    return (
      <LiveSessionStartedCard
        message={message as LiveSessionStartedMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  return null;
}

// ─── Main component ───────────────────────────────────────────────────────────

export type MessageItemProps = {
  message: MessageVM;
  channelId?: string;
  isOwn: boolean;
  isGroupStart: boolean;
  colors: AppColors;
  onLongPress?: (message: MessageVM) => void;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadOpen?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  currentProfileId?: string;
  currentAccountId?: string;
  audienceParticipants?: MessageAudienceParticipant[];
  isReadOnly?: boolean;
  isThreadMessage?: boolean;
  /** Hides role decoration while preserving the sender name, for compact thread views. */
  hideRole?: boolean;
  showActionControls?: boolean;
  onSendAnnotation?: (attachment: AttachmentPayload) => void;
  messageUiThemeKey?: 'classic' | 'feed';
  /** Gated by `enableMessagePinning` — shows a small pin indicator next to the sender/time. */
  isPinned?: boolean;
  /** Called when the user taps the quoted "reply to" block on a message. */
  onReplyReferencePress?: (messageId: string) => void;
  /** True while this message is the active search-result navigation target — briefly tints the row, and also briefly highlights this message's bubble after scrolling to it via a reply tap. */
  isHighlighted?: boolean;
  /**
   * Gated by `enableThreadReplyFocus`: open this message's thread on its own
   * when it has unread replies, and tag the replies that were new "New".
   */
  enableThreadReplyFocus?: boolean;
  /** Gated by `enableThreadReplyFocus`: a notification targeted this thread, so open it. */
  isFocusedThread?: boolean;
  /** The reply a notification pointed at, highlighted briefly once the thread opens. */
  focusReplyId?: string | null;
  /** The list remembers this thread open (it was open before scrolling away). */
  threadInitiallyExpanded?: boolean;
  /** The viewer is replying in this thread from the composer: open it and show the reply. */
  threadReveal?: ThreadReplyReveal | null;
  /** Lets the list remember which threads are open across cell remounts. */
  onThreadExpandedChange?: (messageId: string, expanded: boolean) => void;
};

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  channelId,
  isOwn,
  isGroupStart,
  colors,
  onLongPress,
  onReactionToggle,
  onThreadOpen,
  onProfilePress,
  currentProfileId,
  currentAccountId,
  audienceParticipants,
  isReadOnly,
  isThreadMessage = false,
  hideRole = false,
  showActionControls = true,
  onSendAnnotation,
  messageUiThemeKey = 'classic',
  isPinned = false,
  onReplyReferencePress,
  isHighlighted = false,
  enableThreadReplyFocus = false,
  isFocusedThread = false,
  focusReplyId = null,
  threadInitiallyExpanded = false,
  threadReveal = null,
  onThreadExpandedChange,
}) => {
  const tourMessageAnchor = useTourMessageAnchor(message.ids.id);
  const { markThreadRead } = useMarkRead({
    orgId: message.ids.orgId,
    profileId: currentProfileId ?? '',
    accountId: currentAccountId ?? '',
    channelId: channelId ?? '',
  });
  const s = useMemo(() => makeStyles(colors), [colors]);
  const {
    threadExpanded,
    setThreadExpanded,
    newReplyIds,
    highlightedReplyId,
    highlightReply,
    rememberNewReplies,
  } = useThreadReplyFocusState({
    enabled: enableThreadReplyFocus,
    thread: message.social?.thread,
    isFocusedThread,
    focusReplyId,
    initialExpanded: threadInitiallyExpanded,
    revealKey: threadReveal && threadReveal.status !== 'failed' ? threadReveal.key : null,
    onExpandedChange: onThreadExpandedChange
      ? (expanded) => onThreadExpandedChange(message.ids.id, expanded)
      : undefined,
  });
  // The parent arrives with its newest replies,
  // so the thread opens with them in the same frame instead of fetching after
  // the list renders (and stays instant when the row remounts on scroll).
  const previewReplies = message.social?.thread?.previewReplies;
  const [threadReplies, setThreadReplies] = useState<MessageVM[]>(
    () => previewReplies ?? [],
  );
  const threadRepliesRef = useRef(threadReplies);
  threadRepliesRef.current = threadReplies;
  // Replies loaded when the viewer sent theirs; the first own reply outside
  // this set is the one they just sent, highlighted once it loads.
  const revealBaselineRef = useRef<ReadonlySet<string> | null>(null);
  // The viewer's reply shown in the thread from send until the real one loads.
  const [pendingReplyText, setPendingReplyText] = useState<string | null>(null);
  useEffect(() => {
    if (!threadReveal) return;
    if (threadReveal.status === 'failed') {
      // The screen keeps the draft / "Not sent" row; drop the placeholder.
      revealBaselineRef.current = null;
      setPendingReplyText(null);
      return;
    }
    revealBaselineRef.current ??= new Set(threadRepliesRef.current.map((r) => r.ids.id));
    if (threadReveal.status === 'sending') {
      setPendingReplyText(threadReveal.pendingText ?? null);
      return;
    }
    // Sent: the placeholder gives way once the reply loads; this is a backstop.
    const timer = setTimeout(() => setPendingReplyText(null), PENDING_REPLY_BACKSTOP_MS);
    return () => clearTimeout(timer);
  }, [threadReveal]);

  // Edits and deletes of replies come from the screen, outside this state.
  const [repliesReloadNonce, setRepliesReloadNonce] = useState(0);
  useEffect(() => {
    if (isThreadMessage) return;
    return subscribeThreadReplyEvents((event) => {
      if (event.type === 'reload') {
        if (hasLoadedRepliesRef.current) setRepliesReloadNonce((n) => n + 1);
        return;
      }
      if (!threadRepliesRef.current.some((r) => r.ids.id === event.messageId)) return;
      setThreadReplies((replies) =>
        event.type === 'removed'
          ? replies.filter((reply) => reply.ids.id !== event.messageId)
          : replies.map((reply) =>
              reply.ids.id === event.messageId
                ? ({
                    ...reply,
                    content: { text: event.text, mentions: event.mentions },
                    state: {
                      ...reply.state,
                      isEdited: true,
                      editedAt: new Date().toISOString(),
                    },
                  } as MessageVM)
                : reply,
            ),
      );
    });
  }, [isThreadMessage]);
  // After the first load, refetches (realtime reply/reaction events) keep the
  // current replies on screen instead of swapping them for a spinner, so an
  // open thread doesn't collapse and re-expand.
  const hasLoadedRepliesRef = useRef(previewReplies !== undefined);
  // Inline threads load the newest THREAD_PAGE_SIZE replies (or start from the
  // preview); older pages load on demand.
  const [hasOlderReplies, setHasOlderReplies] = useState(
    () =>
      previewReplies !== undefined &&
      (message.social?.thread?.stats.messageCount ?? 0) > previewReplies.length,
  );
  const [loadingOlderReplies, setLoadingOlderReplies] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [hasLoadedReplies, setHasLoadedReplies] = useState(previewReplies !== undefined);
  // Where "New messages" sits, captured when the replies load. Marking the
  // thread read moments later must not pull the divider out mid-expand.
  const [frozenUnreadStart, setFrozenUnreadStart] = useState<{
    replyId: string;
    count: number;
  } | null>(null);
  const unreadStartCapturedRef = useRef(false);
  const [threadLoadFailed, setThreadLoadFailed] = useState(false);
  const [threadUnreadCount, setThreadUnreadCount] = useState(
    message.social?.thread?.readState?.unreadCount ?? 0,
  );
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioPositionMs, setAudioPositionMs] = useState(0);
  const [audioDurationMs, setAudioDurationMs] = useState(0);
  const soundRef = useRef<AudioPlayer | null>(null);
  const audioSubRef = useRef<{ remove(): void } | null>(null);
  const markThreadReadRef = useRef(markThreadRead);
  const [openingFile, setOpeningFile] = useState<string | null>(null);
  const [imageSignedUrls, setImageSignedUrls] = useState<Record<string, string>>({});
  const [audioSignedUrl, setAudioSignedUrl] = useState<string | null>(null);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [imageViewerIndex, setImageViewerIndex] = useState(0);
  const [pdfViewerDocument, setPdfViewerDocument] = useState<{
    url: string;
    storagePath?: string | null;
    filename?: string | null;
  } | null>(null);

  // Release sound when the message item unmounts
  useEffect(() => {
    return () => {
      audioSubRef.current?.remove();
      soundRef.current?.remove();
    };
  }, []);

  const type = message.core.type;

  // Pre-generate signed URLs for image attachments so <Image> can render them
  useEffect(() => {
    if (type !== 'image') return;
    const im = message as ImageMessageVM;
    const attachments: ImageAttachmentVM[] = im.attachments?.length
      ? im.attachments
      : im.attachment
        ? [im.attachment]
        : [];
    const withPaths = attachments.filter((a) => a.storagePath);
    if (!withPaths.length) return;

    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        withPaths.map(async (att) => {
          const { data, error } = await supabase.storage
            .from(CHANNEL_FILES_BUCKET)
            .createSignedUrl(att.storagePath!, 3600);
          if (!error && data?.signedUrl)
            return [att.storagePath!, data.signedUrl] as [string, string];
          return null;
        }),
      );
      if (cancelled) return;
      setImageSignedUrls(
        Object.fromEntries(entries.filter((e): e is [string, string] => !!e)),
      );
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, message.ids.id]);

  // Pre-generate signed URL for audio so playback works from the private bucket
  useEffect(() => {
    if (type !== 'audio-recording') return;
    const am = message as AudioRecordingMessageVM;
    const storagePath = am.audio.storagePath;
    if (!storagePath) return;

    let cancelled = false;
    supabase.storage
      .from(CHANNEL_FILES_BUCKET)
      .createSignedUrl(storagePath, 3600)
      .then(({ data, error }) => {
        if (!cancelled && !error && data?.signedUrl) {
          setAudioSignedUrl(data.signedUrl);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, message.ids.id]);

  const senderDisplayName = message.core.sender.profile.displayName;
  const { url: avatarUrl, seed: avatarSeed } = getAvatarInfo(message);
  const senderRole = hideRole ? null : message.core.sender.kind;
  const time = formatTime(message.core.createdAt);
  const reactions = message.social?.reactions ?? [];
  const thread = message.social?.thread ?? null;
  // Read inside the reply effect so a refetched list handing this row a new
  // (but unchanged) thread object does not reload the replies.
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const isFeedTheme = messageUiThemeKey === 'feed';
  const isCard = CARD_TYPES.has(type);
  const msgText = (message as { content?: { text?: string } }).content?.text ?? null;
  const hideActions = msgText !== null && isEmojiOnlyText(msgText);
  const audioMimeType =
    type === 'audio-recording'
      ? ((message as AudioRecordingMessageVM).audio?.mimeType ?? '')
      : '';

  useEffect(() => {
    setThreadUnreadCount(thread?.readState?.unreadCount ?? 0);
  }, [thread?.ids.id, thread?.readState?.unreadCount]);

  useEffect(() => {
    markThreadReadRef.current = markThreadRead;
  }, [markThreadRead]);

  useEffect(() => {
    if (!threadExpanded) {
      // Each opening shows the divider as it was when that opening loaded.
      unreadStartCapturedRef.current = false;
      setFrozenUnreadStart(null);
    }
    const thread = threadRef.current;
    if (!threadExpanded || !thread) {
      return;
    }

    let cancelled = false;
    // Previews are already here: nothing to wait for, so no loading state.
    const fromPreview = previewReplies !== undefined;
    const isFirstLoad = !hasLoadedRepliesRef.current;
    if (isFirstLoad && !fromPreview) setThreadLoading(true);
    setThreadLoadFailed(false);

    const loadReplies = async () => {
      const resolvedChannelId = thread.readState?.channelId ?? channelId ?? '';
      try {
        // The newest replies come with the parent when previews are on; a
        // refreshed parent brings fresh ones, so only older pages need requests.
        const replies =
          previewReplies ??
          (await fetchThreadMessages(
            message.ids.orgId,
            resolvedChannelId,
            thread.ids.id,
            message.ids.id,
            currentProfileId ?? '',
            currentAccountId ?? '',
            { limit: THREAD_PAGE_SIZE },
          ));
        if (cancelled) return;
        if (isFirstLoad) {
          // Replies fetched after the row rendered ease in over the skeleton;
          // preview replies were already on screen in the first frame.
          if (!fromPreview) animateNextLayout();
          setThreadReplies(replies);
          setHasOlderReplies(
            fromPreview
              ? thread.stats.messageCount > replies.length
              : replies.length >= THREAD_PAGE_SIZE,
          );
        } else {
          // Keep older pages the reader already opened; refresh the newest page.
          const shownIds = new Set(threadRepliesRef.current.map((reply) => reply.ids.id));
          if (replies.some((reply) => !shownIds.has(reply.ids.id))) animateNextLayout();
          setThreadReplies((loaded) => mergeLatestThreadPage(loaded, replies));
        }
        hasLoadedRepliesRef.current = true;
        setHasLoadedReplies(true);
        if (!unreadStartCapturedRef.current) {
          unreadStartCapturedRef.current = true;
          const unreadIndex = findInlineUnreadStartIndex({
            replies,
            lastReadMessageId: thread.readState?.lastReadMessageId,
            unreadCount: thread.readState?.unreadCount,
            currentUserId: currentProfileId,
          });
          const unreadReplyId =
            unreadIndex >= 0 ? replies[unreadIndex]?.ids.id : undefined;
          setFrozenUnreadStart(
            unreadReplyId
              ? {
                  replyId: unreadReplyId,
                  count: thread.readState?.unreadCount ?? replies.length - unreadIndex,
                }
              : null,
          );
        }
        const baseline = revealBaselineRef.current;
        if (baseline && currentProfileId) {
          const sent = [...replies]
            .reverse()
            .find(
              (reply) =>
                reply.core.sender.ids.id === currentProfileId &&
                !baseline.has(reply.ids.id),
            );
          if (sent) {
            revealBaselineRef.current = null;
            setPendingReplyText(null);
            highlightReply(sent.ids.id);
          }
        }
        // Before marking the thread read, so the "New" tags stay while it is open.
        rememberNewReplies({
          replies,
          lastReadMessageId: thread.readState?.lastReadMessageId,
          unreadCount: thread.readState?.unreadCount,
          currentUserId: currentProfileId,
        });
        const lastReplyId = replies[replies.length - 1]?.ids.id ?? null;
        const lastReadMessageId = thread.readState?.lastReadMessageId ?? null;
        if (resolvedChannelId && currentProfileId && currentAccountId) {
          if (lastReplyId !== lastReadMessageId) {
            await markThreadReadRef.current({
              orgId: message.ids.orgId,
              channelId: resolvedChannelId,
              parentMessageId: message.ids.id,
              threadId: thread.ids.id,
              lastReadMessageId: lastReplyId,
            });
            if (!cancelled) setThreadUnreadCount(0);
          }
        }
      } catch (error) {
        if (cancelled) return;
        // A failed background refresh keeps the replies already shown.
        if (isFirstLoad) {
          setThreadReplies([]);
          setThreadLoadFailed(true);
        }
        reportMobileObservedError({
          error,
          source: 'mobile.messages.message_item.thread_expand',
          message: 'Failed to load thread replies',
          context: {
            threadId: thread.ids.id,
            messageId: message.ids.id,
          },
        });
      } finally {
        if (!cancelled) setThreadLoading(false);
      }
    };

    void loadReplies();
    return () => {
      cancelled = true;
    };
    // The thread is read through threadRef: only these fields mean its replies
    // changed. Depending on the object refetched every open thread whenever
    // the list refreshed.
  }, [
    threadExpanded,
    thread?.ids.id,
    thread?.stats.messageCount,
    thread?.stats.lastReplyAt,
    thread?.readState?.channelId,
    previewReplies,
    channelId,
    message.ids.id,
    message.ids.orgId,
    currentProfileId,
    currentAccountId,
    rememberNewReplies,
    highlightReply,
    repliesReloadNonce,
  ]);

  const handleAudioPress = useCallback(
    async (url: string) => {
      if (soundRef.current) {
        // Sound already loaded — toggle play/pause
        if (isAudioPlaying) {
          soundRef.current.pause();
        } else {
          soundRef.current.play();
        }
      } else {
        // First press — load and play
        setAudioLoading(true);
        try {
          await setAudioModeAsync({ playsInSilentMode: true });
          const player = createAudioPlayer({ uri: url });
          audioSubRef.current = player.addListener(
            'playbackStatusUpdate',
            (status: AudioStatus) => {
              setIsAudioPlaying(status.playing);
              setAudioPositionMs(Math.round(status.currentTime * 1000));
              if (status.duration) setAudioDurationMs(Math.round(status.duration * 1000));
              if (status.didJustFinish) {
                // Reset to start after finishing
                soundRef.current?.seekTo(0).catch(() => null);
                setAudioPositionMs(0);
              }
            },
          );
          soundRef.current = player;
          player.play();
          setIsAudioPlaying(true);
        } catch {
          // WebM/Opus (recorded by Chrome on web) is not supported by iOS AVFoundation.
          // Show a targeted message so the user understands why it failed.
          if (Platform.OS === 'ios') {
            if (audioMimeType.includes('webm') || audioMimeType.includes('ogg')) {
              Alert.alert(
                'Format not supported',
                'This voice message was recorded in WebM format, which iPhone cannot play. Ask the sender to record on Safari, or listen on the web app.',
              );
            } else {
              Alert.alert('Playback error', 'Could not play this audio message.');
            }
          }
        } finally {
          setAudioLoading(false);
        }
      }
    },
    [audioMimeType, isAudioPlaying],
  );

  const handleFileOpen = useCallback(
    async (url: string, storagePath?: string) => {
      const key = storagePath ?? url;
      if (openingFile === key) return;
      setOpeningFile(key);
      try {
        let openUrl = url;
        if (storagePath) {
          const { data, error } = await supabase.storage
            .from(CHANNEL_FILES_BUCKET)
            .createSignedUrl(storagePath, 300);
          if (error || !data?.signedUrl) throw new Error();
          openUrl = data.signedUrl;
        }
        await WebBrowser.openBrowserAsync(openUrl, {
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        });
      } catch {
        // open falls back to system browser
        await Linking.openURL(url).catch(() => null);
      } finally {
        setOpeningFile(null);
      }
    },
    [openingFile],
  );

  const imageViewerItems = useMemo<ChatImageViewerItem[]>(() => {
    if (type !== 'image') return [];
    const im = message as ImageMessageVM;
    const attachments: ImageAttachmentVM[] = im.attachments?.length
      ? im.attachments
      : im.attachment
        ? [im.attachment]
        : [];
    return attachments.map((att, index) => ({
      key: att.storagePath ?? `${message.ids.id}-${index}`,
      originalUrl: att.url,
      previewUrl: att.storagePath ? imageSignedUrls[att.storagePath] : att.url,
      storagePath: att.storagePath,
      filename: att.name ?? null,
    }));
  }, [type, message, imageSignedUrls]);

  const openImageViewer = useCallback((index: number) => {
    setImageViewerIndex(index);
    setImageViewerVisible(true);
  }, []);

  // Threads open on their own (by default, from the list's memory, unread
  // replies) as their replies load, so they snap in without animating or moving
  // the list. Once the reader toggles a thread, it animates and holds the list.
  const [threadToggledByReader, setThreadToggledByReader] = useState(false);
  const handleThreadPress = useCallback(async () => {
    if (!thread) {
      onThreadOpen?.(message);
      return;
    }
    setThreadToggledByReader(true);
    const next = !threadExpanded;
    setThreadExpanded(next);
  }, [thread, threadExpanded, setThreadExpanded, message, onThreadOpen]);

  const handleThreadReplyPress = useCallback(() => {
    onThreadOpen?.(message);
  }, [message, onThreadOpen]);

  const loadOlderThreadReplies = useCallback(async () => {
    if (!thread || loadingOlderReplies || !hasOlderReplies) return;
    const oldest = threadReplies[0];
    if (!oldest) return;
    setLoadingOlderReplies(true);
    try {
      const olderPage = await fetchThreadMessages(
        message.ids.orgId,
        thread.readState?.channelId ?? channelId ?? '',
        thread.ids.id,
        message.ids.id,
        currentProfileId ?? '',
        currentAccountId ?? '',
        { limit: THREAD_PAGE_SIZE, before: oldest.core.createdAt },
      );
      animateNextLayout();
      setThreadReplies((loaded) => prependOlderReplies(loaded, olderPage));
      setHasOlderReplies(olderPage.length >= THREAD_PAGE_SIZE);
    } catch (error) {
      reportMobileObservedError({
        error,
        source: 'mobile.messages.message_item.thread_load_older',
        message: 'Failed to load older thread replies',
        context: { threadId: thread.ids.id, messageId: message.ids.id },
      });
    } finally {
      setLoadingOlderReplies(false);
    }
  }, [
    thread,
    loadingOlderReplies,
    hasOlderReplies,
    threadReplies,
    message.ids.orgId,
    message.ids.id,
    channelId,
    currentProfileId,
    currentAccountId,
  ]);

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

  // Inline thread under the parent bubble: comment-style replies in a column
  // as wide as the bubble and aligned with it (right for the viewer's own).
  // First opening: the replies aren't here yet (including the render before
  // the load effect starts). Reopening shows the replies already loaded.
  const awaitingFirstReplies =
    threadLoading ||
    (threadExpanded && !!thread && !hasLoadedReplies && !threadLoadFailed);
  // A quick load opens straight onto the replies (one smooth expand); only a
  // slow one opens onto the skeleton first.
  const showThreadSkeleton = useDelayedFlag(
    awaitingFirstReplies,
    THREAD_SKELETON_DELAY_MS,
  );
  const renderInlineThread = () => {
    if (isThreadMessage) return null;
    return (
      // Height animates open/closed (and through the skeleton → replies swap)
      // so the surrounding messages glide instead of jumping. A reply being
      // sent opens it too, even before the thread exists (first reply).
      // anchorTop: the message stays put and the replies open downward.
      <AnimatedCollapsible
        anchorTop
        instant={!threadToggledByReader}
        open={
          // A thread that opened on its own skips the skeleton and appears
          // once, at its final height, when the replies arrive.
          (threadExpanded &&
            (!awaitingFirstReplies || (showThreadSkeleton && threadToggledByReader))) ||
          !!pendingReplyText
        }
      >
        <View
          testID="inline-thread"
          style={[s.inlineThread, ownInChannel && s.inlineThreadOwn]}
        >
          {awaitingFirstReplies ? (
            <ThreadBranch
              kind="pass"
              continues={false}
              color={colors.border}
              geometry={THREAD_GEOMETRY}
            >
              <ThreadRepliesSkeleton
                rows={Math.min(
                  thread?.stats.messageCount ?? 1,
                  THREAD_COLLAPSED_REPLY_LIMIT,
                )}
                colors={colors}
              />
            </ThreadBranch>
          ) : (
            <>
              {threadLoadFailed ? (
                <Text style={s.threadLoadError}>Could not load replies.</Text>
              ) : null}
              <ThreadComments
                replies={threadReplies}
                colors={colors}
                currentProfileId={currentProfileId}
                isReadOnly={isReadOnly ?? false}
                newReplyIds={newReplyIds}
                highlightedReplyId={highlightedReplyId}
                unreadStartReplyId={
                  !enableThreadReplyFocus ? (frozenUnreadStart?.replyId ?? null) : null
                }
                unreadCount={frozenUnreadStart?.count ?? threadUnreadCount}
                onReply={onThreadOpen ? handleThreadReplyPress : undefined}
                onReactionToggle={
                  isReadOnly ? undefined : handleThreadReplyReactionToggle
                }
                totalReplyCount={thread?.stats.messageCount}
                hasOlderReplies={hasOlderReplies}
                loadingOlderReplies={loadingOlderReplies}
                onLoadOlderReplies={loadOlderThreadReplies}
                onLongPress={onLongPress}
                onProfilePress={onProfilePress}
                hasTrailingBranch={!!pendingReplyText}
              />
            </>
          )}
          {pendingReplyText ? (
            <ThreadBranch
              kind="branch"
              continues={false}
              color={colors.border}
              geometry={THREAD_GEOMETRY}
              // The pending row carries its own top margin (THREAD_ROW_GAP).
              branchY={THREAD_ROW_GAP + THREAD_COMMENT_AVATAR / 2}
            >
              <PendingThreadReplyRow text={pendingReplyText} colors={colors} />
            </ThreadBranch>
          ) : null}
        </View>
      </AnimatedCollapsible>
    );
  };

  // session-complete: full-width centred divider, no bubble
  if (type === 'session-complete') {
    return (
      <SessionCompleteBar
        message={message as SessionCompleteMessageVM}
        colors={colors}
        s={s}
      />
    );
  }

  // Layout is identical in channel and thread (own = right-aligned, "You", teal bubble).
  // isThreadMessage only controls: visibility badge, thread/reply button, inline expansion.
  const ownInChannel = isFeedTheme ? false : isOwn;

  // ── Image message (rendered edge-to-edge, no bubble padding) ─────────────

  const renderImageContent = () => {
    const im = message as ImageMessageVM;
    const attachments = im.attachments?.length ? im.attachments : [im.attachment];
    const isGallery = attachments.length > 1;
    const first = attachments[0]!;
    const singleAspect = first.width && first.height ? first.width / first.height : 4 / 3;

    // Use pre-generated signed URL for display; fall back to raw url if not yet ready
    const displayUrl = (att: ImageAttachmentVM) =>
      (att.storagePath ? imageSignedUrls[att.storagePath] : undefined) ?? att.url;

    return (
      <>
        {/* Caption text sits above the image card in its own sender-styled bubble */}
        {!!im.content?.text && (
          <View
            style={[s.bubble, ownInChannel ? s.bubbleOwn : s.bubbleOther, s.imageCaption]}
          >
            <FormattedText
              text={im.content.text}
              style={[s.textContent, ownInChannel && s.textContentOwn]}
              isOwn={ownInChannel}
            />
          </View>
        )}

        {isGallery ? (
          /* Gallery: 2-column grid with gap, each item gets its own border+radius */
          <View style={s.imageGalleryWrapper}>
            {attachments.map((att, i) => {
              return (
                <TouchableOpacity
                  key={`${att.url}-${i}`}
                  style={s.galleryItem}
                  activeOpacity={0.9}
                  onPress={() => openImageViewer(i)}
                >
                  <Image
                    source={{ uri: displayUrl(att) }}
                    style={s.galleryItemImg}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          /* Single image: rounded card with border, download btn overlay */
          <View style={[s.imageWrapper, { backgroundColor: colors.card }]}>
            <TouchableOpacity activeOpacity={0.9} onPress={() => openImageViewer(0)}>
              <Image
                source={{ uri: displayUrl(first) }}
                style={[s.imagePreview, { aspectRatio: singleAspect }]}
                resizeMode="cover"
              />
            </TouchableOpacity>
          </View>
        )}
      </>
    );
  };

  // ── File message (rendered outside bubble for proper flex layout) ──────────

  const renderFileContent = () => {
    const fm = message as FileMessageVM;
    // attachments is now correctly populated by the mapper (mirrors web mapFileAttachments)
    const attachments = fm.attachments?.length ? fm.attachments : [fm.attachment];

    // File list visual: standalone card matching web "border border-border bg-muted/30 rounded-xl"
    // Rendered directly in contentCol (width:'85%' on fileListWrap gives definite px → flex:1 resolves).
    // Text (if any) goes in its own bubble above — same pattern as link preview.
    return (
      <>
        {!!fm.content?.text && (
          <View style={[s.fileCaptionBubble, ownInChannel ? s.bubbleOwn : s.bubbleOther]}>
            <FormattedText
              text={fm.content.text}
              style={[s.textContent, ownInChannel && s.textContentOwn]}
              isOwn={ownInChannel}
            />
          </View>
        )}
        <View
          style={[
            s.fileListWrap,
            { borderColor: colors.border, backgroundColor: colors.card },
          ]}
        >
          {attachments.map((att, i) => {
            const fileKey = att.storagePath ?? att.url;
            const isOpening = openingFile === fileKey;
            return (
              <TouchableOpacity
                key={`${att.url}-${i}`}
                style={[
                  s.fileRowPadded,
                  i > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: colors.border,
                  },
                ]}
                onPress={() =>
                  isPdfAttachment(att)
                    ? setPdfViewerDocument({
                        url: att.url,
                        storagePath: att.storagePath,
                        filename: att.name,
                      })
                    : handleFileOpen(att.url, att.storagePath)
                }
                disabled={isOpening}
                accessibilityLabel={`Open ${att.name}`}
              >
                <View style={s.fileIcon}>
                  <FileText size={20} color={colors.teal} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{ fontSize: 14, fontWeight: '500', color: colors.text }}
                    numberOfLines={1}
                  >
                    {att.name}
                  </Text>
                  {!!att.size && (
                    <Text style={{ fontSize: 12, marginTop: 1, color: colors.textMuted }}>
                      {formatFileSize(att.size)}
                    </Text>
                  )}
                </View>
                {isOpening ? (
                  <ActivityIndicator size="small" color={colors.textMuted} />
                ) : (
                  <Download size={16} color={colors.textMuted} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </>
    );
  };

  // ── Audio message (rendered outside bubble, same pattern as file) ──────────

  const renderAudioContent = () => {
    const am = message as AudioRecordingMessageVM;
    const barCount = 28;
    const waveform =
      am.audio.waveform?.slice(0, barCount) ??
      Array.from({ length: barCount }, (_, i) => {
        const curve = Math.sin(((i + 2) / barCount) * Math.PI * 1.3);
        return Math.max(0.28, Math.min(0.92, 0.55 + curve * 0.28));
      });

    // Use real duration from expo-audio once loaded, fall back to message metadata
    const totalMs =
      audioDurationMs > 0 ? audioDurationMs : (am.audio.durationSeconds ?? 0) * 1000;
    const fmtMs = (ms: number) => {
      const s = Math.floor(ms / 1000);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const progress = totalMs > 0 ? audioPositionMs / totalMs : 0;

    // Colors: audio player always uses neutral styling regardless of sender
    const playBtnBg = isAudioPlaying ? colors.teal : colors.tealBg;
    const playBtnBorder = colors.teal + '33';
    const playBtnColor = isAudioPlaying ? '#fff' : colors.teal;
    const barActive = colors.teal;
    const barInactive = colors.border;
    const timeColor = colors.textFaint;
    const cardBorder = colors.border;
    const cardBg = colors.card;

    // WebM/Opus (recorded by Chrome) cannot be decoded by iOS AVFoundation
    const isUnsupportedOnIOS =
      Platform.OS === 'ios' &&
      (am.audio.mimeType?.includes('webm') || am.audio.mimeType?.includes('ogg'));

    return (
      // width: '85%' (via fileBubble) ensures flex:1 waveform section resolves properly
      // Caption is rendered separately in renderAudioSection so it can use sender-bubble styling
      <View style={s.fileBubble}>
        {/* Inner card matches web: rounded-2xl border border-border bg-card px-3 py-3 */}
        <View style={[s.audioCard, { borderColor: cardBorder, backgroundColor: cardBg }]}>
          {isUnsupportedOnIOS && (
            <Text style={{ fontSize: 12, color: colors.warning, marginBottom: 6 }}>
              ⚠ This audio format is not supported on iPhone
            </Text>
          )}
          <View style={s.audioRow}>
            <TouchableOpacity
              style={[
                s.playBtn,
                {
                  backgroundColor: playBtnBg,
                  borderWidth: 1,
                  borderColor: playBtnBorder,
                },
              ]}
              onPress={() => handleAudioPress(audioSignedUrl ?? am.audio.url)}
              disabled={audioLoading}
              accessibilityLabel={isAudioPlaying ? 'Pause audio' : 'Play audio'}
            >
              {audioLoading ? (
                <ActivityIndicator size="small" color={playBtnColor} />
              ) : isAudioPlaying ? (
                <Pause size={15} color={playBtnColor} fill={playBtnColor} />
              ) : (
                <Play
                  size={15}
                  color={playBtnColor}
                  fill={playBtnColor}
                  style={{ marginLeft: 2 }}
                />
              )}
            </TouchableOpacity>
            <View style={{ flex: 1, gap: 4 }}>
              {/* Time row: currentTime left / duration right */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 12, color: timeColor }}>
                  {fmtMs(audioPositionMs)}
                </Text>
                <Text style={{ fontSize: 12, color: timeColor }}>{fmtMs(totalMs)}</Text>
              </View>
              {/* Waveform: bars before progress point are highlighted, rest are inactive */}
              <View style={s.waveformRow}>
                {waveform.map((v, i) => {
                  const played = i / barCount <= progress;
                  return (
                    <View
                      key={i}
                      style={{
                        flex: 1,
                        height: Math.max(8, Math.round(v * 16)),
                        backgroundColor: played ? barActive : barInactive,
                        borderRadius: 99,
                      }}
                    />
                  );
                })}
              </View>
            </View>
          </View>
        </View>
      </View>
    );
  };

  // ── Audio section: caption bubble (own-styled) + audio player (always neutral) ──
  // Keeps text styling consistent with other sender messages while audio card stays green-free.

  const renderAudioSection = () => {
    const am = message as AudioRecordingMessageVM;
    const captionText = am.content?.text;
    return (
      <>
        {!!captionText && (
          <View style={[s.fileCaptionBubble, ownInChannel ? s.bubbleOwn : s.bubbleOther]}>
            <FormattedText
              text={captionText}
              style={[s.textContent, ownInChannel && s.textContentOwn]}
              isOwn={ownInChannel}
            />
          </View>
        )}
        {renderAudioContent()}
      </>
    );
  };

  // ── Link preview (rendered outside bubble — same flex:1 fix as file/audio) ──

  const renderLinkContent = () => {
    const lp = message as LinkPreviewMessageVM;

    // Fallback for legacy messages where link object wasn't populated
    if (!lp.link) {
      const fallback = lp.content?.text ?? '';
      if (!fallback) return null;
      return (
        <View style={[s.bubble, ownInChannel ? s.bubbleOwn : s.bubbleOther]}>
          <FormattedText
            text={fallback}
            mentions={lp.content?.mentions}
            style={[s.textContent, ownInChannel && s.textContentOwn]}
            isOwn={ownInChannel}
          />
        </View>
      );
    }

    // Text (if any) renders in its own regular bubble above the card.
    // The card is a direct child of contentCol with width:'85%' — no outer fileBubble wrapper —
    // so there's no color collision between outer and inner, matching the web layout where the
    // link card is a standalone bordered element (bg-card, border-border, rounded-xl).
    // Keep the URL visible above the rich preview, matching mainstream messaging
    // apps: readers can inspect the destination without relying on card metadata.
    const caption = lp.content?.text?.trim() ?? '';

    return (
      <>
        {!!caption && (
          <View style={[s.bubble, ownInChannel ? s.bubbleOwn : s.bubbleOther]}>
            <FormattedText
              text={caption}
              mentions={lp.content?.mentions}
              style={[s.textContent, ownInChannel && s.textContentOwn]}
              isOwn={ownInChannel}
            />
          </View>
        )}
        {/* Card width:'85%' on the card itself gives contentCol a definite px value → flex:1 inside resolves */}
        <TouchableOpacity
          activeOpacity={0.85}
          style={[
            s.linkCard,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
              width: '85%' as const,
            },
          ]}
          onPress={() => openMessageLink(lp.link.url)}
          accessibilityLabel={`Open link: ${lp.link.title}`}
        >
          {!!lp.link.imageUrl && (
            <View style={s.linkCardImgWrapper}>
              <Image
                source={{ uri: lp.link.imageUrl }}
                style={s.linkCardImg}
                resizeMode="cover"
                accessibilityLabel={lp.link.title}
              />
            </View>
          )}
          <View style={s.linkCardBody}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[s.linkCardTitle, { color: colors.text }]} numberOfLines={1}>
                  {lp.link.title}
                </Text>
                {!!lp.link.description && (
                  <Text
                    style={[s.linkCardDesc, { color: colors.textMuted }]}
                    numberOfLines={2}
                  >
                    {lp.link.description}
                  </Text>
                )}
                <View style={s.linkCardMeta}>
                  {!!lp.link.favicon && (
                    <Image source={{ uri: lp.link.favicon }} style={s.linkCardFavicon} />
                  )}
                  <Text
                    style={[s.linkCardSite, { color: colors.textFaint }]}
                    numberOfLines={1}
                  >
                    {lp.link.siteName || lp.link.url}
                  </Text>
                </View>
              </View>
              <ExternalLink
                size={16}
                color={colors.textMuted}
                style={{ marginTop: 2, flexShrink: 0 }}
              />
            </View>
          </View>
        </TouchableOpacity>
      </>
    );
  };

  // ── Content inside bubble (or card) ──────────────────────────────────────

  const renderBubbleContent = () => {
    if (type === 'file' || type === 'audio-recording' || type === 'link-preview') {
      // handled by dedicated render functions — should not reach here
      return null;
    }

    // Default: formatted text (bold / italic / mentions)
    const text = (message as { content?: { text?: string } }).content?.text ?? '';
    const mentions = (message as { content?: { mentions?: MessageMentionVM[] } }).content
      ?.mentions;
    const emojiOnly = isEmojiOnlyText(text);
    const isEdited = type === 'text' && message.state?.isEdited === true;
    return (
      <>
        <FormattedText
          text={text}
          mentions={mentions}
          style={[
            s.textContent,
            emojiOnly && s.emojiOnlyTextContent,
            ownInChannel && s.textContentOwn,
          ]}
          isOwn={ownInChannel}
        />
        {isEdited && (
          <Text
            style={[s.editedIndicator, ownInChannel && s.editedIndicatorOwn]}
            accessibilityLabel="Edited"
          >
            (edited)
          </Text>
        )}
      </>
    );
  };

  // ── Card messages (lesson-assignment, session-summary, etc.) ──────────────
  // Cards manage their own visual styling; we just align them correctly.

  if (isCard) {
    return (
      <Pressable
        {...tourMessageAnchor}
        onLongPress={() => onLongPress?.(message)}
        delayLongPress={350}
        style={[
          s.row,
          ownInChannel && s.rowOwn,
          isGroupStart && s.rowGroupStart,
          isHighlighted && { backgroundColor: colors.tealBg, borderRadius: 12 },
        ]}
      >
        <View style={s.avatarSlot}>
          {isGroupStart && (
            <Pressable onPress={() => onProfilePress?.(message.core.sender)} hitSlop={4}>
              <MessageAvatar
                name={senderDisplayName}
                src={avatarUrl}
                seed={avatarSeed}
                role={senderRole}
                themeKey={message.core.sender.ui?.themeKey}
              />
            </Pressable>
          )}
        </View>
        <View style={[s.contentCol, ownInChannel && s.contentColOwn]}>
          {isGroupStart && (
            <View style={[s.nameRow, ownInChannel && s.nameRowOwn]}>
              {ownInChannel ? (
                <>
                  <VisibilityBadge
                    message={message}
                    colors={colors}
                    currentProfileId={currentProfileId}
                    audienceParticipants={audienceParticipants}
                  />
                  <Text style={s.msgTime}>{time}</Text>
                  <RoleNameIndicator
                    name="You"
                    role={senderRole}
                    textStyle={[s.senderName, { color: colors.textMuted }]}
                  />
                </>
              ) : (
                <Pressable
                  onPress={() => onProfilePress?.(message.core.sender)}
                  style={s.nameRow}
                >
                  <RoleNameIndicator
                    name={senderDisplayName}
                    role={senderRole}
                    textStyle={[s.senderName, { color: senderColor(senderDisplayName) }]}
                  />
                </Pressable>
              )}
              {!ownInChannel && !isThreadMessage && (
                <VisibilityBadge
                  message={message}
                  colors={colors}
                  currentProfileId={currentProfileId}
                  audienceParticipants={audienceParticipants}
                />
              )}
              {!ownInChannel && <Text style={s.msgTime}>{time}</Text>}
              {isPinned && <PinnedIndicator colors={colors} />}
            </View>
          )}
          {type === 'lesson-assignment' && (
            <AssignmentCard
              message={message as LessonAssignmentMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'session-summary' && (
            <SessionSummaryCard
              message={message as SessionSummaryMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'progress-update' && (
            <ProgressCard
              message={message as ProgressUpdateMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'event-reminder' && (
            <EventCard
              message={message as EventReminderMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'homework-submission' && (
            <HomeworkCard
              message={message as HomeworkSubmissionMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'feedback-request' && (
            <FeedbackRequestCard
              message={message as FeedbackRequestMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'session-booking' && (
            <SessionBookingCard
              message={message as SessionBookingMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'payment-reminder' && (
            <PaymentReminderCard
              message={message as PaymentReminderMessageVM}
              colors={colors}
              s={s}
            />
          )}
          {type === 'live-session-started' && (
            <LiveSessionStartedCard
              message={message as LiveSessionStartedMessageVM}
              colors={colors}
              s={s}
            />
          )}
          <MessageNotice message={message} colors={colors} />
          <SocialBar
            reactions={reactions}
            thread={thread}
            threadUnreadCount={threadUnreadCount}
            messageId={message.ids.id}
            colors={colors}
            onReactionToggle={isReadOnly ? undefined : onReactionToggle}
            onThreadPress={handleThreadPress}
            onReplyPress={onThreadOpen ? handleThreadReplyPress : undefined}
            threadExpanded={threadExpanded}
            hideActions={hideActions}
            disabledActions={isReadOnly ?? false}
            hideThreadButton={isThreadMessage}
            showActionControls={showActionControls}
          />
          {renderInlineThread()}
        </View>
      </Pressable>
    );
  }

  // ── Bubble messages (text, file, audio, image) ────────────────────────────

  return (
    <>
      <Pressable
        {...tourMessageAnchor}
        onLongPress={() => onLongPress?.(message)}
        delayLongPress={350}
        style={[
          s.row,
          ownInChannel && s.rowOwn,
          isGroupStart && s.rowGroupStart,
          isHighlighted && { backgroundColor: colors.tealBg, borderRadius: 12 },
        ]}
      >
        {/* Avatar slot */}
        <View style={s.avatarSlot}>
          {isGroupStart && (
            <Pressable onPress={() => onProfilePress?.(message.core.sender)} hitSlop={4}>
              <MessageAvatar
                name={senderDisplayName}
                src={avatarUrl}
                seed={avatarSeed}
                role={senderRole}
                themeKey={message.core.sender.ui?.themeKey}
              />
            </Pressable>
          )}
        </View>

        {/* Content column */}
        <View style={[s.contentCol, ownInChannel && s.contentColOwn]}>
          {/* Name + time above bubble */}
          {isGroupStart && (
            <View style={[s.nameRow, ownInChannel && s.nameRowOwn]}>
              {ownInChannel ? (
                <>
                  <VisibilityBadge
                    message={message}
                    colors={colors}
                    currentProfileId={currentProfileId}
                    audienceParticipants={audienceParticipants}
                  />
                  <Text style={s.msgTime}>{time}</Text>
                  <RoleNameIndicator
                    name="You"
                    role={senderRole}
                    textStyle={[s.senderName, { color: colors.textMuted }]}
                  />
                </>
              ) : (
                <Pressable
                  onPress={() => onProfilePress?.(message.core.sender)}
                  style={s.nameRow}
                >
                  <RoleNameIndicator
                    name={senderDisplayName}
                    role={senderRole}
                    textStyle={[s.senderName, { color: senderColor(senderDisplayName) }]}
                  />
                </Pressable>
              )}
              {!ownInChannel && !isThreadMessage && (
                <VisibilityBadge
                  message={message}
                  colors={colors}
                  currentProfileId={currentProfileId}
                  audienceParticipants={audienceParticipants}
                />
              )}
              {!ownInChannel && <Text style={s.msgTime}>{time}</Text>}
              {isPinned && <PinnedIndicator colors={colors} />}
            </View>
          )}
          {/* Quoted reference to the message this one replies to, when present */}
          {!!message.social?.replyTo && (
            <ReplyReferenceBlock
              replyTo={message.social.replyTo}
              colors={colors}
              onPress={onReplyReferencePress}
            />
          )}
          {/* Dedicated layouts for rich message types; text/cards use bubble */}
          {type === 'image' ? (
            renderImageContent()
          ) : type === 'file' ? (
            renderFileContent()
          ) : type === 'audio-recording' ? (
            renderAudioSection()
          ) : type === 'link-preview' ? (
            renderLinkContent()
          ) : (
            <View
              testID="message-bubble"
              style={[s.bubble, ownInChannel ? s.bubbleOwn : s.bubbleOther]}
            >
              {renderBubbleContent()}
            </View>
          )}

          <MessageNotice message={message} colors={colors} />
          {/* Reactions + thread pill in one row */}
          <SocialBar
            reactions={reactions}
            thread={thread}
            threadUnreadCount={threadUnreadCount}
            messageId={message.ids.id}
            colors={colors}
            onReactionToggle={isReadOnly ? undefined : onReactionToggle}
            onThreadPress={handleThreadPress}
            onReplyPress={onThreadOpen ? handleThreadReplyPress : undefined}
            threadExpanded={threadExpanded}
            hideActions={hideActions}
            disabledActions={isReadOnly ?? false}
            hideThreadButton={isThreadMessage}
            showActionControls={showActionControls}
          />

          {/* Inline thread replies (not shown when already inside a thread) */}
          {renderInlineThread()}
        </View>
      </Pressable>
      {type === 'image' && (
        <ChatImageViewer
          visible={imageViewerVisible}
          items={imageViewerItems}
          initialIndex={imageViewerIndex}
          colors={colors}
          onClose={() => setImageViewerVisible(false)}
          onSend={onSendAnnotation}
        />
      )}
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
};
