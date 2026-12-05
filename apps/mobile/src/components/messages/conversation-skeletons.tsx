import React from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import { useSkeletonPulse } from './message-skeletons';

/**
 * First-load placeholders for a conversation, one per message theme, so a
 * conversation opens on the shape it is about to show: chat bubbles for the
 * classic theme (DMs, chat-style channels), post cards for the feed theme
 * (classrooms, feed-style channels). One pulse drives each skeleton.
 */

type ConversationSkeletonProps = {
  /** Space under a header that floats over the list. */
  contentInsetTop?: number;
};

// ─── Classic (chat bubbles) ───────────────────────────────────────────────────

type ClassicRow =
  | { type: 'separator' }
  | {
      type: 'message';
      own: boolean;
      groupStart: boolean;
      bubbleWidth: DimensionValue;
      lines: number;
      nameWidth?: number;
      reactions?: number;
      replies?: boolean;
    };

// Mirrors MessageItem rows: older at the top, newest at the bottom.
const CLASSIC_ROWS: ReadonlyArray<ClassicRow> = [
  {
    type: 'message',
    own: false,
    groupStart: true,
    bubbleWidth: '72%',
    lines: 1,
    nameWidth: 88,
  },
  {
    type: 'message',
    own: false,
    groupStart: false,
    bubbleWidth: '55%',
    lines: 2,
    reactions: 1,
  },
  { type: 'message', own: true, groupStart: true, bubbleWidth: '42%', lines: 1 },
  { type: 'separator' },
  {
    type: 'message',
    own: false,
    groupStart: true,
    bubbleWidth: '78%',
    lines: 2,
    nameWidth: 76,
    replies: true,
  },
  { type: 'message', own: false, groupStart: false, bubbleWidth: '48%', lines: 1 },
  {
    type: 'message',
    own: true,
    groupStart: true,
    bubbleWidth: '60%',
    lines: 1,
    reactions: 2,
  },
  { type: 'message', own: true, groupStart: false, bubbleWidth: '36%', lines: 1 },
];

// Single-line bubble = paddingVertical × 2 + lineHeight = 10 + 10 + 22.
const BUBBLE_LINE_HEIGHT = 22;
const BUBBLE_PADDING_VERTICAL = 10;

export function ClassicConversationSkeleton({
  contentInsetTop = 0,
}: ConversationSkeletonProps) {
  const { colors } = useTheme();
  const opacity = useSkeletonPulse();
  const fill = { backgroundColor: colors.border };

  return (
    <View
      testID="classic-conversation-skeleton"
      accessible
      accessibilityLabel="Loading messages"
      accessibilityRole="progressbar"
      style={[classic.container, { paddingTop: contentInsetTop }]}
    >
      <Animated.View style={{ opacity }}>
        {CLASSIC_ROWS.map((row, index) => {
          if (row.type === 'separator') {
            return (
              <View
                key={index}
                style={classic.separator}
                testID="classic-skeleton-separator"
              >
                <View style={[classic.separatorLine, fill]} />
                <View style={[classic.separatorLabel, fill]} />
                <View style={[classic.separatorLine, fill]} />
              </View>
            );
          }
          const showSender = row.groupStart && !row.own;
          return (
            <View
              key={index}
              testID={row.own ? 'classic-skeleton-row-own' : 'classic-skeleton-row-other'}
              style={[
                classic.row,
                row.own && classic.rowOwn,
                row.groupStart && classic.rowGroupStart,
              ]}
            >
              <View style={classic.avatarSlot}>
                {showSender ? <View style={[classic.avatar, fill]} /> : null}
              </View>
              <View style={[classic.content, row.own && classic.contentOwn]}>
                {showSender ? (
                  <View style={[classic.name, fill, { width: row.nameWidth ?? 88 }]} />
                ) : null}
                <View
                  style={[
                    classic.bubble,
                    fill,
                    {
                      width: row.bubbleWidth,
                      height:
                        BUBBLE_PADDING_VERTICAL * 2 + BUBBLE_LINE_HEIGHT * row.lines,
                    },
                  ]}
                />
                {row.reactions ? (
                  <View style={classic.pills}>
                    {Array.from({ length: row.reactions }, (_, pill) => (
                      <View key={pill} style={[classic.reaction, fill]} />
                    ))}
                  </View>
                ) : null}
                {row.replies ? <View style={[classic.replies, fill]} /> : null}
              </View>
            </View>
          );
        })}
      </Animated.View>
    </View>
  );
}

const classic = StyleSheet.create({
  // Flush to the bottom, like the real list, which opens on the newest message.
  container: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingBottom: 8,
    overflow: 'hidden',
  },
  separator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  separatorLine: { flex: 1, height: StyleSheet.hairlineWidth },
  separatorLabel: { width: 64, height: 18, borderRadius: 9 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 3,
    gap: 8,
  },
  rowOwn: { flexDirection: 'row-reverse' },
  rowGroupStart: { paddingTop: 12 },
  avatarSlot: { width: 36, flexShrink: 0, alignItems: 'center' },
  avatar: { width: 36, height: 36, borderRadius: 18 },
  content: { flex: 1, alignItems: 'flex-start', gap: 4 },
  contentOwn: { alignItems: 'flex-end' },
  name: { height: 14, borderRadius: 7 },
  bubble: { borderRadius: 18 },
  pills: { flexDirection: 'row', gap: 4 },
  reaction: { width: 40, height: 22, borderRadius: 11 },
  replies: { width: 112, height: 14, borderRadius: 7, marginTop: 2 },
});

// ─── Feed (post cards) ────────────────────────────────────────────────────────

// Matches FEED in themes/feed-message-list.tsx.
const FEED_AVATAR = 44;
const FEED_COMMENT_AVATAR = 28;

type FeedPost = { nameWidth: number; lines: DimensionValue[]; comments: number };

const FEED_POSTS: ReadonlyArray<FeedPost> = [
  { nameWidth: 128, lines: ['92%', '84%', '48%'], comments: 2 },
  { nameWidth: 104, lines: ['88%', '36%'], comments: 0 },
  { nameWidth: 140, lines: ['94%', '76%'], comments: 1 },
];

const COMMENT_WIDTHS: ReadonlyArray<DimensionValue> = ['78%', '58%', '68%'];

/** One feed reply, laid out like a post: avatar and name, the bubble below. */
function FeedCommentSkeletonRow({ index, colors }: { index: number; colors: AppColors }) {
  const fill = { backgroundColor: colors.border };
  return (
    <View style={feed.commentRow} testID="feed-skeleton-comment">
      <View style={feed.commentHeader}>
        <View style={[feed.commentAvatar, fill]} />
        <View style={[feed.commentName, fill]} />
      </View>
      <View
        style={[
          feed.commentCard,
          fill,
          { width: COMMENT_WIDTHS[index % COMMENT_WIDTHS.length] },
        ]}
      />
    </View>
  );
}

export function FeedConversationSkeleton({
  contentInsetTop = 0,
}: ConversationSkeletonProps) {
  const { colors } = useTheme();
  const opacity = useSkeletonPulse();
  const fill = { backgroundColor: colors.border };

  return (
    <View
      testID="feed-conversation-skeleton"
      accessible
      accessibilityLabel="Loading posts"
      accessibilityRole="progressbar"
      style={[
        feed.container,
        { backgroundColor: colors.pageBg, paddingTop: 14 + contentInsetTop },
      ]}
    >
      {FEED_POSTS.map((post, index) => (
        <View
          key={index}
          testID="feed-skeleton-post"
          style={[
            feed.post,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Animated.View style={{ opacity }}>
            <View style={feed.headerRow}>
              <View style={[feed.avatar, fill]} />
              <View style={feed.headerText}>
                <View style={[feed.name, fill, { width: post.nameWidth }]} />
                <View style={[feed.meta, fill]} />
              </View>
            </View>
            <View style={feed.body}>
              {post.lines.map((width, line) => (
                <View key={line} style={[feed.line, fill, { width }]} />
              ))}
            </View>
            <View style={feed.actions}>
              <View style={[feed.action, fill]} />
              <View style={[feed.action, fill]} />
            </View>
            {post.comments ? (
              <View style={feed.comments}>
                {Array.from({ length: post.comments }, (_, comment) => (
                  <FeedCommentSkeletonRow key={comment} index={comment} colors={colors} />
                ))}
              </View>
            ) : null}
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

/** One post card while earlier posts load at the top of the feed. */
export function FeedOlderPostsSkeleton() {
  const { colors } = useTheme();
  const opacity = useSkeletonPulse();
  const fill = { backgroundColor: colors.border };
  const post = FEED_POSTS[1]!;
  return (
    <View
      testID="feed-older-posts-skeleton"
      accessible
      accessibilityLabel="Loading earlier posts"
      accessibilityRole="progressbar"
      style={[feed.post, { backgroundColor: colors.card, borderColor: colors.border }]}
    >
      <Animated.View style={{ opacity }}>
        <View style={feed.headerRow}>
          <View style={[feed.avatar, fill]} />
          <View style={feed.headerText}>
            <View style={[feed.name, fill, { width: post.nameWidth }]} />
            <View style={[feed.meta, fill]} />
          </View>
        </View>
        <View style={feed.body}>
          {post.lines.map((width, line) => (
            <View key={line} style={[feed.line, fill, { width }]} />
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

/**
 * Feed thread replies while they load: comment rows indented under the parent
 * post's avatar, like the replies that replace them.
 */
export function FeedThreadRepliesSkeleton({
  rows,
  colors,
  indented = true,
}: {
  rows: number;
  colors: AppColors;
  /** Indent past the parent's avatar; off when a thread line already does. */
  indented?: boolean;
}) {
  const opacity = useSkeletonPulse();
  const count = Math.max(1, Math.min(rows, COMMENT_WIDTHS.length));
  return (
    <Animated.View
      testID="feed-thread-replies-skeleton"
      accessible
      accessibilityLabel="Loading replies"
      accessibilityRole="progressbar"
      style={[indented && feed.threadSkeleton, { opacity }]}
    >
      {Array.from({ length: count }, (_, index) => (
        <FeedCommentSkeletonRow key={index} index={index} colors={colors} />
      ))}
    </Animated.View>
  );
}

const feed = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16, overflow: 'hidden' },
  post: {
    marginBottom: 14,
    paddingHorizontal: 12,
    paddingVertical: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: FEED_AVATAR, height: FEED_AVATAR, borderRadius: FEED_AVATAR / 2 },
  headerText: { flex: 1, gap: 6 },
  name: { height: 14, borderRadius: 7 },
  meta: { width: 72, height: 11, borderRadius: 6 },
  body: { marginTop: 16, gap: 8 },
  line: { height: 14, borderRadius: 7 },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 34,
    marginTop: 10,
  },
  action: { width: 48, height: 24, borderRadius: 12 },
  comments: { paddingLeft: FEED_AVATAR, paddingBottom: 4 },
  commentRow: { gap: 6, paddingTop: 12 },
  commentHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  commentAvatar: {
    width: FEED_COMMENT_AVATAR,
    height: FEED_COMMENT_AVATAR,
    borderRadius: FEED_COMMENT_AVATAR / 2,
  },
  commentName: { width: 96, height: 12, borderRadius: 6 },
  commentCard: { height: 36, borderRadius: 12 },
  threadSkeleton: { paddingLeft: FEED_AVATAR },
});
