import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  Alert,
  Keyboard,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { MessageCircle, CalendarDays } from 'lucide-react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccount } from '@/hooks/use-account';
import { useBlockMember } from '@/hooks/use-block-member';
import { useReportMessage } from '@/hooks/use-report-message';
import { useProfile } from '@/hooks/use-profile';
import { useMessages } from '@/hooks/use-messages';
import { useSpaceSessions } from '@/hooks/use-space-sessions';
import { useNextClass } from '@/hooks/use-next-class';
import {
  sendTextMessage,
  sendFileMessage,
  sendFilesMessage,
  editTextMessage,
  uploadChannelFile,
  buildMessageStoragePath,
  ensureDirectMessageChannelForProfiles,
  fetchSpaceChannelMetaByChannelId,
  fetchChannelReadState,
  deleteMessage,
  markChannelUnread,
  queryKeys,
} from '@/lib/api/queries';
import { useTheme } from '@/providers/theme-provider';
import { resolveMobileMessageUiTheme } from '@/components/messages/themes/registry';
import {
  MessageInput,
  type EditingMessageContext,
  type MessageSendMeta,
} from '@/components/messages/message-input';
import { getMessageSendRefusal } from '@/components/messages/message-send-refusal';
import { useChannelMessageAudience } from '@/hooks/use-channel-message-audience';
import { useInstantSend } from '@/hooks/use-instant-send';
import { buildReplyReference } from '@/lib/messages/optimistic-message';
import { TypingIndicator } from '@/components/messages/typing-indicator';
import { ConversationHeader } from '@/components/messages/conversation-header';
import { ClassroomHeroHeader } from '@/components/messages/classroom-hero-header';
import { useCollapsibleHeader } from '@/hooks/use-collapsible-header';
import { MessageActionsSheet } from '@/components/messages/message-actions-sheet';
import { useConversationAccess } from '@/hooks/use-conversation-access';
import { ConversationClosedNote } from '@/components/messages/conversation-closed-note';
import { ChannelInfoSheet } from '@/components/messages/channel-info-sheet';
import { ProfileSheet } from '@/components/messages/profile-sheet';
import { ClassroomSessionsTab } from '@/components/lessons/classroom-sessions-tab';
import type { AttachmentPayload } from '@/components/messages/attachment-sheet';
import { buildMobileChannelEmptyStateCopy } from '@/lib/message-empty-state';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import type { MessageMentionVM, MessageVM, UserProfileVM } from '@iconicedu/shared-types';
import { useMarkRead } from '@/hooks/use-mark-read';
import { useJoinLiveSession } from '@/hooks/use-join-live-session';
import { applyOptimisticChannelManualUnread } from '@/lib/messages/apply-optimistic-channel-read-state';
import { useThreadReplyFocus } from '@/hooks/use-thread-reply-focus';
import { useThreadReplyReveal } from '@/hooks/use-thread-reply-reveal';
import { emitThreadReplyEvent } from '@/lib/messages/thread-reply-events';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { usePushNudge } from '@/hooks/use-push-nudge';
import { PushNudgeSheet } from '@/components/notifications/push-nudge-sheet';
import { usePushConsent } from '@/providers/push-consent-provider';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { useMessageP2Features } from '@/hooks/use-message-p2-features';
import { PinnedMessagesSheet } from '@/components/messages/pinned-messages-sheet';
import { MessageSearchSheet } from '@/components/messages/message-search-sheet';
import { ScheduledMessagesSheet } from '@/components/messages/scheduled-messages-sheet';
import { useTourAnchor } from '@/components/tour/use-tour-anchor';
import { TourMessageTargetProvider } from '@/components/tour/tour-message-target';
import {
  CLASSROOM_TOUR_REPLAY_PARAM,
  useScreenTour,
} from '@/components/tour/use-screen-tour';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';

type PendingUpload = {
  id: string;
  type: 'image' | 'file' | 'audio';
  attachments: AttachmentPayload[];
  senderName: string;
  createdAt: string;
  caption?: string;
  failed?: boolean;
  /** Private audience chosen for this send, reused on retry. */
  audienceProfileIds?: string[];
};

type SpaceTab = 'messages' | 'sessions';

export default function SpaceDetailScreen() {
  const {
    channelId,
    topic,
    iconKey,
    themeKey,
    subtitle,
    tab,
    messageUiThemeKey,
    tour: tourParam,
  } = useLocalSearchParams<{
    channelId: string;
    topic?: string;
    iconKey?: string;
    themeKey?: string;
    subtitle?: string;
    tab?: string;
    messageUiThemeKey?: string;
    /** `replay` restarts the classroom tour (Account → Help). */
    tour?: string;
  }>();
  const router = useRouter();
  const onReport = useReportMessage();
  const onBlock = useBlockMember();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const { colors } = useTheme();
  const enableMessageReplyReference = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMessageReplyReference,
  );
  const threadReplyFocus = useThreadReplyFocus();
  const { revealedThreadReply, threadReplySending, threadReplySent, threadReplyFailed } =
    useThreadReplyReveal();
  const enableMessageMarkUnread = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMessageMarkUnread,
  );

  const orgId = account?.org_id ?? '';
  const accountId =
    ((account as Record<string, unknown> | undefined)?.id as string) ?? '';
  const profileId =
    ((profile as Record<string, unknown> | undefined)?.id as string) ?? '';
  const { access, isReadOnly, canPost, canReply, canReact, canPin, canModerate, join } =
    useConversationAccess({ orgId, channelId: channelId ?? '', profileId });
  const currentProfileName =
    (
      (profile as Record<string, unknown> | undefined)?.display_name as string | undefined
    )?.trim() ||
    [
      (profile as Record<string, unknown> | undefined)?.first_name as string | undefined,
      (profile as Record<string, unknown> | undefined)?.last_name as string | undefined,
    ]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    null;
  const profileKind =
    ((profile as Record<string, unknown> | undefined)?.kind as string | undefined) ??
    null;
  const senderName =
    ((
      (profile as Record<string, unknown> | undefined)?.display_name as string | undefined
    )?.trim() ||
      (
        (profile as Record<string, unknown> | undefined)?.first_name as string | undefined
      )?.trim()) ??
    'Me';
  const {
    data: messages,
    isLoading,
    isRefetching,
    refetch,
    loadMore,
    isLoadingOlder,
    hasOlderMessages,
    toggleReaction,
    typingUsers,
    broadcastTyping,
    broadcastTypingStop,
    removeMessage,
    restoreMessage,
    addOptimisticMessage,
    dropOptimisticMessage,
    sendingMessageIds,
  } = useMessages(channelId ?? '', profileId, accountId, senderName, orgId);
  const instantSend = useInstantSend({
    orgId,
    profileId,
    senderName,
    senderKind: profileKind,
    messages,
    addOptimisticMessage,
    dropOptimisticMessage,
    sendingMessageIds,
  });
  const { data: spaceMeta, isLoading: isLoadingMeta } = useQuery({
    queryKey: queryKeys.spaceChannelMeta(channelId ?? ''),
    queryFn: () => fetchSpaceChannelMetaByChannelId(channelId ?? ''),
    enabled: !!channelId,
    staleTime: 5 * 60 * 1000,
  });
  const { data: channelReadState } = useQuery({
    queryKey: queryKeys.channelReadState(channelId ?? '', accountId),
    queryFn: () => fetchChannelReadState(channelId ?? '', accountId),
    enabled: !!channelId && !!accountId,
    staleTime: 30_000,
  });
  const { markChannelRead, resetChannelReadGuard } = useMarkRead({
    orgId,
    profileId,
    accountId,
    channelId: channelId ?? '',
    profileKind,
    isFocused,
    isManuallyUnread: channelReadState?.isManuallyUnread,
    lastReadMessageId: channelReadState?.lastReadMessageId,
  });
  const p2 = useMessageP2Features({
    orgId,
    channelId: channelId ?? '',
    profileId,
    accountId,
  });
  const isChannelUnread =
    (channelReadState?.unreadCount ?? 0) > 0 ||
    channelReadState?.isManuallyUnread === true;
  const refreshConversation = useCallback(async () => {
    await Promise.all([
      refetch(),
      channelId && accountId
        ? queryClient.refetchQueries({
            queryKey: queryKeys.channelReadState(channelId, accountId),
            exact: true,
          })
        : Promise.resolve(),
    ]);
  }, [accountId, channelId, queryClient, refetch]);
  useEffect(() => {
    if (!isFocused || !channelId || !orgId) return;
    void refreshConversation();
  }, [channelId, isFocused, orgId, refreshConversation]);
  // Same private-message setup as the channel screen (and web classrooms).
  const {
    canChooseMessageAudience,
    enableMentions,
    channelMembers,
    mentionCandidates,
    isStaffReviewMessage,
  } = useChannelMessageAudience({ orgId, channelId: channelId ?? '', profileId });

  const {
    schedules,
    sessionCompletions,
    disputedSessions,
    isLoading: isLoadingSessions,
    error: sessionsError,
  } = useSpaceSessions(channelId ?? '', orgId);

  const nextClass = useNextClass(schedules);

  // ── Tab state ──
  const [activeTab, setActiveTab] = useState<SpaceTab>(
    tab === 'sessions' ? 'sessions' : 'messages',
  );

  // ── Classroom hero header (enable-mobile-classroom-hero-header) ──
  const enableClassroomHeroHeader = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMobileClassroomHeroHeader,
  );
  // ── Classroom tour (enable-mobile-app-tour) ──
  const sessionsTabTourAnchor = useTourAnchor(TOUR_ANCHORS.classroomSessionsTab);
  // The newest message sits just above the composer, so it is always on
  // screen for the "reply, react, save" step.
  const tourMessageId = messages?.length ? messages[messages.length - 1]!.ids.id : null;
  // Starts the first time someone opens any classroom; `tour=replay` replays it.
  useScreenTour('classroom', {
    ready: isFocused && Boolean(channelId) && !(isLoadingMeta && !spaceMeta),
    replay: tourParam === CLASSROOM_TOUR_REPLAY_PARAM,
  });
  // Scroll-linked collapse: the lists drive the header's shared progress on
  // the UI thread. The header overlays the content, so each tab reserves its
  // expanded height at the top of its scroll content.
  const heroHeader = useCollapsibleHeader();
  const [heroHeaderHeight, setHeroHeaderHeight] = useState(0);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  useEffect(() => {
    if (!enableClassroomHeroHeader) return;
    // iOS fires the "will" events in step with the keyboard animation.
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setIsKeyboardVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setIsKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enableClassroomHeroHeader]);
  useEffect(() => {
    heroHeader.expand();
  }, [activeTab, heroHeader]);

  // ── Info sheet state ──
  const [infoVisible, setInfoVisible] = useState(false);

  // ── Profile sheet state ──
  const [profileUser, setProfileUser] = useState<UserProfileVM | null>(null);

  const handleProfileMessagePress = useCallback(
    async (user: UserProfileVM) => {
      if (!orgId || !profileId || !user.ids.id || user.ids.id === profileId) {
        return;
      }

      try {
        const dm = await ensureDirectMessageChannelForProfiles(
          orgId,
          profileId,
          user.ids.id,
        );
        if (!dm) {
          Alert.alert('Unable to open direct message', 'Please try again.');
          return;
        }

        void queryClient.invalidateQueries({
          queryKey: queryKeys.directMessages(orgId, profileId),
        });
        setProfileUser(null);
        router.push({
          pathname: '/(app)/dm/[channelId]',
          params: {
            channelId: dm.channelId,
            topic: dm.topic,
            avatarSeed: dm.avatarSeed ?? '',
            avatarUrl: dm.avatarUrl ?? '',
            avatarRole: dm.avatarRole ?? '',
            avatarTimezone: dm.avatarTimezone ?? '',
            avatarCity: dm.avatarCity ?? '',
            avatarCountryCode: dm.avatarCountryCode ?? '',
            avatarCountryName: dm.avatarCountryName ?? '',
          },
        } as never);
      } catch {
        Alert.alert('Unable to open direct message', 'Please try again.');
      }
    },
    [orgId, profileId, queryClient, router],
  );

  // ── Long-press actions sheet state ──
  const [actionsMessage, setActionsMessage] = useState<MessageVM | null>(null);
  const [actionsVisible, setActionsVisible] = useState(false);

  const handleLongPress = useCallback(
    (msg: MessageVM) => {
      // Still on its way to the server — nothing to edit, react to or delete yet.
      if (instantSend.isSending(msg.ids.id)) return;
      setActionsMessage(msg);
      setActionsVisible(true);
    },
    [instantSend],
  );

  // ── Thread reply target ──
  const [threadReplyTarget, setThreadReplyTarget] = useState<MessageVM | null>(null);
  // ── Quote reply target — distinct from "reply in thread"; drives its own preview ──
  const [quoteReplyTarget, setQuoteReplyTarget] = useState<MessageVM | null>(null);

  // Staff can review private messages they are not part of, read-only.
  const handleThreadOpen = useCallback(
    (msg: MessageVM) => {
      if (isStaffReviewMessage(msg)) return;
      setQuoteReplyTarget(null);
      setThreadReplyTarget(msg);
    },
    [isStaffReviewMessage],
  );

  const handleQuoteReply = useCallback(
    (msg: MessageVM) => {
      if (isStaffReviewMessage(msg)) return;
      setThreadReplyTarget(null);
      setQuoteReplyTarget(msg);
    },
    [isStaffReviewMessage],
  );

  const handleMarkUnread = useCallback(
    async (msg: MessageVM) => {
      if (!channelId || !orgId || !accountId || !profileId) return;
      try {
        await markChannelUnread({
          orgId,
          accountId,
          profileId,
          channelId,
          fromMessageId: msg.ids.id,
        });
        applyOptimisticChannelManualUnread({
          queryClient,
          orgId,
          profileId,
          accountId,
          channelId,
          profileKind,
          fromMessageId: msg.ids.id,
        });
        resetChannelReadGuard();
      } catch {
        Alert.alert('Unable to mark unread', 'Please try again.');
      }
    },
    [
      channelId,
      orgId,
      accountId,
      profileId,
      profileKind,
      queryClient,
      resetChannelReadGuard,
    ],
  );

  // ── Reaction toggle ──
  const handleReactionToggle = useCallback(
    async (messageId: string, emoji: string) => {
      if (instantSend.isSending(messageId)) return;
      await toggleReaction(messageId, emoji);
    },
    [instantSend, toggleReaction],
  );

  // ── Delete message ──
  const handleDelete = useCallback(
    async (messageId: string) => {
      const removedMessage = removeMessage(messageId);
      emitThreadReplyEvent({ type: 'removed', messageId });
      try {
        await deleteMessage(messageId, orgId, profileId);
      } catch {
        if (removedMessage) {
          restoreMessage(removedMessage);
        }
        emitThreadReplyEvent({ type: 'reload' });
        Alert.alert('Unable to delete message', 'Please try again.');
      }
    },
    [orgId, profileId, removeMessage, restoreMessage],
  );

  // ── Edit sent text messages ──
  const [editingMessage, setEditingMessage] = useState<EditingMessageContext | null>(
    null,
  );

  const handleEditMessage = useCallback((message: MessageVM) => {
    const content = (message as { content?: { text?: string } }).content?.text ?? '';
    const mentions = (message as { content?: { mentions?: MessageMentionVM[] } }).content
      ?.mentions;
    setEditingMessage({ messageId: message.ids.id, content, mentions });
  }, []);

  const handleCancelEdit = useCallback(() => setEditingMessage(null), []);

  const handleSaveEdit = useCallback(
    async (input: {
      messageId: string;
      content: string;
      mentions?: MessageMentionVM[];
    }) => {
      const key = queryKeys.messages(channelId ?? '', profileId);
      const previous = queryClient.getQueryData<MessageVM[]>(key);

      // Optimistic update so the edited text + "(edited)" indicator show
      // immediately; rolled back below on error.
      queryClient.setQueryData<MessageVM[]>(key, (current) =>
        current?.map((message) =>
          message.ids.id === input.messageId
            ? ({
                ...message,
                content: { text: input.content, mentions: input.mentions },
                state: {
                  ...message.state,
                  isEdited: true,
                  editedAt: new Date().toISOString(),
                },
              } as MessageVM)
            : message,
        ),
      );

      // Open inline threads hold their replies outside this cache.
      emitThreadReplyEvent({
        type: 'edited',
        messageId: input.messageId,
        text: input.content,
        mentions: input.mentions,
      });

      try {
        await editTextMessage(input.messageId, orgId, input.content, input.mentions);
        void queryClient.invalidateQueries({ queryKey: key });
        return true;
      } catch (error) {
        queryClient.setQueryData(key, previous);
        emitThreadReplyEvent({ type: 'reload' });
        reportMobileObservedError({
          error,
          source: 'mobile.messages.spaces.edit_text',
          message: 'Failed to edit space message',
          context: { channelId, orgId, profileId, messageId: input.messageId },
        });
        Alert.alert(
          'Unable to save edit',
          error instanceof Error
            ? error.message
            : 'Something went wrong. Please try again.',
        );
        return false;
      }
    },
    [channelId, orgId, profileId, queryClient],
  );

  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);

  const {
    isVisible: isNudgeVisible,
    nudgeVariant,
    triggerNudge,
    handleEnable,
    handleOpenSettings,
    handleDismiss,
  } = usePushNudge();
  const { requestPushConsent } = usePushConsent();
  const scheduleConsentRequestedRef = useRef(false);
  const joinLiveSession = useJoinLiveSession();

  const handlePushNotificationMoment = useCallback(async () => {
    const showedConsent = await requestPushConsent();
    if (!showedConsent) {
      await triggerNudge();
    }
  }, [requestPushConsent, triggerNudge]);

  const handleResolveJoinHref = useCallback(async () => {
    if (!channelId) return null;
    const result = await joinLiveSession.mutateAsync(channelId);
    return {
      href: result.joinPath,
      provider: result.provider,
      passcode: result.passcode,
    };
  }, [channelId, joinLiveSession]);

  useEffect(() => {
    if (activeTab !== 'sessions' || scheduleConsentRequestedRef.current) return;
    scheduleConsentRequestedRef.current = true;
    void handlePushNotificationMoment();
  }, [activeTab, handlePushNotificationMoment]);

  const handleSend = useCallback(
    async (text: string, meta?: MessageSendMeta) => {
      if (!channelId || !profileId || !orgId) return;
      // Open the thread now and show the reply there while it sends.
      if (threadReplyTarget) threadReplySending(threadReplyTarget.ids.id, text.trim());
      const mentions = meta?.mentions?.length ? meta.mentions : undefined;
      const audienceProfileIds =
        !threadReplyTarget && !quoteReplyTarget && meta?.audienceProfileIds?.length
          ? meta.audienceProfileIds
          : undefined;
      // Thread replies land in the thread sheet, not this list.
      const instant = threadReplyTarget
        ? null
        : instantSend.begin({
            text,
            mentions,
            audienceProfileIds,
            replyTo: quoteReplyTarget ? buildReplyReference(quoteReplyTarget) : undefined,
          });
      const clientMessageId = instant?.clientMessageId;
      try {
        if (threadReplyTarget) {
          // Replies inherit the parent's audience, so none is sent.
          const threadId = threadReplyTarget.social?.thread?.ids.id;
          await sendTextMessage(
            channelId,
            profileId,
            orgId,
            text,
            threadReplyTarget.ids.id,
            threadId,
            mentions ? { mentions } : undefined,
          );
          // Keep the thread open so they see the reply they sent.
          threadReplySent(threadReplyTarget.ids.id);
          setThreadReplyTarget(null);
          void refetch();
        } else if (quoteReplyTarget) {
          // The message is already on screen, so drop the quote bar with it.
          if (instant) setQuoteReplyTarget(null);
          await sendTextMessage(channelId, profileId, orgId, text, undefined, undefined, {
            replyToMessageId: quoteReplyTarget.ids.id,
            mentions,
            clientMessageId,
          });
          setQuoteReplyTarget(null);
        } else {
          await sendTextMessage(
            channelId,
            profileId,
            orgId,
            text,
            undefined,
            undefined,
            mentions || audienceProfileIds || clientMessageId
              ? { mentions, audienceProfileIds, clientMessageId }
              : undefined,
          );
        }
      } catch (error) {
        if (threadReplyTarget) threadReplyFailed(threadReplyTarget.ids.id);
        instant?.rollback();
        const refusal = getMessageSendRefusal(error);
        if (refusal) {
          Alert.alert('Message not sent', refusal);
          return;
        }
        reportMobileObservedError({
          error,
          source: 'mobile.messages.spaces.send_text',
          message: 'Failed to send space message',
          context: { channelId, orgId, profileId },
        });
        Alert.alert(
          'Failed to send',
          error instanceof Error
            ? error.message
            : 'Something went wrong. Please try again.',
        );
        return;
      }
      void handlePushNotificationMoment();
    },
    [
      channelId,
      profileId,
      orgId,
      threadReplyTarget,
      threadReplySending,
      threadReplySent,
      threadReplyFailed,
      quoteReplyTarget,
      refetch,
      handlePushNotificationMoment,
      instantSend,
    ],
  );

  const handleSendAttachment = useCallback(
    async (
      attachments: AttachmentPayload[],
      caption?: string,
      _clientMessageId?: string,
      audienceProfileIds?: string[],
    ) => {
      if (!channelId || !profileId || !orgId || !attachments.length) return;

      const type: PendingUpload['type'] =
        attachments[0].mimeType === 'audio/mp4'
          ? 'audio'
          : attachments[0].mimeType.startsWith('image/')
            ? 'image'
            : 'file';

      const pendingId = `pending-${Date.now()}`;

      setPendingUploads((prev) => [
        ...prev,
        {
          id: pendingId,
          type,
          attachments,
          senderName,
          createdAt: new Date().toISOString(),
          caption,
          audienceProfileIds,
        },
      ]);

      try {
        if (type === 'audio') {
          const attachment = attachments[0];
          const storagePath = buildMessageStoragePath(
            orgId,
            channelId,
            profileId,
            attachment.mimeType,
            attachment.name,
          );
          await uploadChannelFile(
            attachment.uri,
            storagePath,
            attachment.mimeType,
            attachment.base64,
          );
          await sendFileMessage(
            channelId,
            profileId,
            orgId,
            { ...attachment, storagePath },
            caption,
            undefined,
            undefined,
            undefined,
            audienceProfileIds,
          );
        } else {
          const uploaded = await Promise.all(
            attachments.map(async (attachment) => {
              const storagePath = buildMessageStoragePath(
                orgId,
                channelId,
                profileId,
                attachment.mimeType,
                attachment.name,
              );
              await uploadChannelFile(
                attachment.uri,
                storagePath,
                attachment.mimeType,
                attachment.base64,
              );
              return { ...attachment, storagePath };
            }),
          );

          if (uploaded.length === 1) {
            await sendFileMessage(
              channelId,
              profileId,
              orgId,
              uploaded[0],
              caption,
              undefined,
              undefined,
              undefined,
              audienceProfileIds,
            );
          } else {
            await sendFilesMessage(
              channelId,
              profileId,
              orgId,
              uploaded,
              caption,
              undefined,
              undefined,
              undefined,
              audienceProfileIds,
            );
          }
        }

        setPendingUploads((prev) => prev.filter((upload) => upload.id !== pendingId));
        void handlePushNotificationMoment();
      } catch (error) {
        const refusal = getMessageSendRefusal(error);
        if (refusal) {
          // Cannot succeed on retry: explain why instead of leaving a "Not sent" row.
          setPendingUploads((prev) => prev.filter((upload) => upload.id !== pendingId));
          Alert.alert('Message not sent', refusal);
          return;
        }
        setPendingUploads((prev) =>
          prev.map((upload) =>
            upload.id === pendingId ? { ...upload, failed: true } : upload,
          ),
        );
      }
    },
    [channelId, profileId, orgId, senderName, handlePushNotificationMoment],
  );

  // ── Retry a failed upload ──
  const handleRetryUpload = useCallback(
    async (pendingId: string) => {
      const pending = pendingUploads.find((p) => p.id === pendingId);
      if (!pending?.failed) return;

      setPendingUploads((prev) =>
        prev.map((p) => (p.id === pendingId ? { ...p, failed: false } : p)),
      );

      try {
        const { caption } = pending;
        if (pending.type === 'audio') {
          const a = pending.attachments[0];
          const storagePath = buildMessageStoragePath(
            orgId,
            channelId!,
            profileId,
            a.mimeType,
            a.name,
          );
          await uploadChannelFile(a.uri, storagePath, a.mimeType, a.base64);
          await sendFileMessage(
            channelId!,
            profileId,
            orgId,
            { ...a, storagePath },
            caption,
            undefined,
            undefined,
            undefined,
            pending.audienceProfileIds,
          );
        } else {
          const uploaded = await Promise.all(
            pending.attachments.map(async (a) => {
              const storagePath = buildMessageStoragePath(
                orgId,
                channelId!,
                profileId,
                a.mimeType,
                a.name,
              );
              await uploadChannelFile(a.uri, storagePath, a.mimeType, a.base64);
              return { ...a, storagePath };
            }),
          );
          if (uploaded.length === 1) {
            await sendFileMessage(
              channelId!,
              profileId,
              orgId,
              uploaded[0],
              caption,
              undefined,
              undefined,
              undefined,
              pending.audienceProfileIds,
            );
          } else {
            await sendFilesMessage(
              channelId!,
              profileId,
              orgId,
              uploaded,
              caption,
              undefined,
              undefined,
              undefined,
              pending.audienceProfileIds,
            );
          }
        }
        setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
      } catch (error) {
        reportMobileObservedError({
          error,
          source: 'mobile.messages.spaces.retry_upload',
          message: 'Failed to retry space attachment upload',
          context: {
            channelId,
            orgId,
            profileId,
            pendingId,
            type: pending.type,
            attachmentCount: pending.attachments.length,
          },
        });
        setPendingUploads((prev) =>
          prev.map((p) => (p.id === pendingId ? { ...p, failed: true } : p)),
        );
      }
    },
    [pendingUploads, channelId, profileId, orgId],
  );

  const s = useMemo(() => makeStyles(colors), [colors]);

  const handleUnreadViewed = markChannelRead;
  // Staff can review private messages they are not part of, read-only.
  const isActionsMessageReview = actionsMessage
    ? isStaffReviewMessage(actionsMessage)
    : false;

  if (!channelId) return null;

  const isOwnMessage = (msg: MessageVM) => msg.core.sender.ids.id === profileId;

  const resolvedTitle = spaceMeta?.title ?? topic ?? 'Class';
  const resolvedSubtitle = (spaceMeta?.subtitle ?? subtitle ?? '').trim() || null;
  const resolvedStudentProfiles = spaceMeta?.studentProfiles ?? [];
  const resolvedParticipantProfiles = spaceMeta?.participantProfiles ?? [];
  const resolvedIconKey = spaceMeta?.iconKey ?? iconKey ?? null;
  const resolvedThemeKey = spaceMeta?.themeKey ?? themeKey ?? null;
  const messageTheme = resolveMobileMessageUiTheme(
    spaceMeta?.messageUiThemeKey ?? messageUiThemeKey ?? 'feed',
  );
  const ThemedMessageList = messageTheme.MessageList;
  const liveSessionEnabled = Boolean(spaceMeta?.liveSession?.enabled);
  const sessionJoinState =
    nextClass?.joinState ??
    (schedules?.length
      ? { label: 'No upcoming class', disabled: true, live: false }
      : undefined);
  const resolvedLiveJoinUrl =
    spaceMeta?.liveSession?.joinUrl ??
    (liveSessionEnabled ? (nextClass?.meetingLink ?? null) : null);
  const emptyStateCopy = buildMobileChannelEmptyStateCopy({
    channelKind: 'learning-space',
    currentUserKind:
      ((profile as Record<string, unknown> | undefined)?.kind as
        | string
        | null
        | undefined) ?? null,
    studentNames: resolvedStudentProfiles.map((student) => student.name),
  });

  // Tab bar: Messages | Sessions — inside the hero header when it is on.
  const tabBar = (
    <View style={[s.tabBar, { borderBottomColor: colors.border }]}>
      {(['messages', 'sessions'] as SpaceTab[]).map((tab) => {
        const isActive = activeTab === tab;
        const color = isActive ? colors.teal : colors.textMuted;
        return (
          <TouchableOpacity
            key={tab}
            {...(tab === 'sessions' ? sessionsTabTourAnchor : null)}
            style={[s.tabItem, isActive && { borderBottomColor: colors.teal }]}
            onPress={() => setActiveTab(tab)}
            activeOpacity={0.7}
          >
            {tab === 'messages' ? (
              <MessageCircle size={16} color={color} />
            ) : (
              <CalendarDays size={16} color={color} />
            )}
            <Text style={[s.tabLabel, { color }]}>
              {tab === 'messages' ? 'Messages' : 'Sessions'}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <SafeAreaView
      style={[s.safe, { backgroundColor: colors.pageBg }]}
      // The hero header paints under the status bar and pads itself.
      edges={enableClassroomHeroHeader ? [] : ['top']}
    >
      {enableClassroomHeroHeader ? (
        <ClassroomHeroHeader
          title={resolvedTitle}
          subtitle={resolvedSubtitle}
          participantProfiles={resolvedParticipantProfiles}
          currentProfileName={currentProfileName}
          currentProfileKind={profileKind}
          iconKey={resolvedIconKey}
          themeKey={resolvedThemeKey}
          collapsed={isKeyboardVisible}
          controller={heroHeader}
          isReadOnly={isReadOnly}
          loading={isLoadingMeta && !spaceMeta && !topic}
          onBack={() => router.back()}
          onMore={() => setInfoVisible(true)}
          liveJoinUrl={resolvedLiveJoinUrl}
          sessionJoinState={sessionJoinState}
          onResolveJoinHref={liveSessionEnabled ? handleResolveJoinHref : undefined}
          onJoinPress={() => void handlePushNotificationMoment()}
          onExpandedHeightChange={setHeroHeaderHeight}
          nextClass={nextClass}
          onNextClassPress={() => setActiveTab('sessions')}
          tourAnchors
        >
          {tabBar}
        </ClassroomHeroHeader>
      ) : (
        <ConversationHeader
          title={resolvedTitle}
          kind="space"
          subtitle={resolvedSubtitle}
          studentProfiles={resolvedStudentProfiles}
          participantProfiles={resolvedParticipantProfiles}
          currentProfileName={currentProfileName}
          currentProfileKind={profileKind}
          iconKey={resolvedIconKey}
          themeKey={resolvedThemeKey}
          isReadOnly={isReadOnly}
          loading={isLoadingMeta && !spaceMeta && !topic}
          onBack={() => router.back()}
          onMore={() => setInfoVisible(true)}
          liveJoinUrl={resolvedLiveJoinUrl}
          sessionJoinState={sessionJoinState}
          onResolveJoinHref={liveSessionEnabled ? handleResolveJoinHref : undefined}
          onJoinPress={() => void handlePushNotificationMoment()}
          nextClass={nextClass}
          tourAnchors
        />
      )}

      {enableClassroomHeroHeader ? null : tabBar}

      {/* Content */}
      {activeTab === 'messages' ? (
        <KeyboardAvoidingView
          style={[s.flex, { backgroundColor: colors.pageBg }]}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={0}
        >
          <TourMessageTargetProvider messageId={tourMessageId}>
            <ThemedMessageList
              messages={messages ?? []}
              channelId={channelId ?? ''}
              currentProfileId={profileId}
              currentAccountId={accountId}
              lastReadMessageId={channelReadState?.lastReadMessageId ?? null}
              lastReadAt={channelReadState?.lastReadAt ?? null}
              unreadCount={channelReadState?.unreadCount ?? 0}
              manuallyUnreadFromMessageId={
                channelReadState?.manuallyUnreadFromMessageId ?? null
              }
              onLoadMore={loadMore}
              loading={isLoading}
              loadingOlder={isLoadingOlder}
              hasOlderMessages={hasOlderMessages}
              refreshing={isRefetching}
              onRefresh={refreshConversation}
              onMessageLongPress={
                isReadOnly && !canModerate && !canPin ? undefined : handleLongPress
              }
              onReactionToggle={
                isReadOnly || !canReact ? undefined : handleReactionToggle
              }
              onThreadOpen={isReadOnly || !canReply ? undefined : handleThreadOpen}
              onProfilePress={setProfileUser}
              audienceParticipants={channelMembers}
              pendingUploads={pendingUploads}
              onRetryUpload={handleRetryUpload}
              isReadOnly={isReadOnly}
              onUnreadViewed={handleUnreadViewed}
              isScreenActive={isFocused && activeTab === 'messages'}
              emptyTitle={emptyStateCopy.title}
              emptyDescription={emptyStateCopy.description}
              emptyIcon={emptyStateCopy.icon}
              pinnedMessageIds={p2.pinnedMessageIds}
              highlightMessageId={p2.highlightMessageId}
              onScrollToMessageResult={p2.handleScrollToMessageResult}
              enableThreadReplyFocus={threadReplyFocus.enableThreadReplyFocus}
              collapsibleHeader={enableClassroomHeroHeader ? heroHeader : undefined}
              contentInsetTop={enableClassroomHeroHeader ? heroHeaderHeight : undefined}
              focusThreadId={threadReplyFocus.focusThreadId}
              focusReplyId={threadReplyFocus.focusReplyId}
              revealThreadReply={revealedThreadReply}
            />
          </TourMessageTargetProvider>
          <TypingIndicator typingUsers={typingUsers} />
          {!isReadOnly &&
          (canPost || editingMessage || (canReply && threadReplyTarget)) ? (
            <MessageInput
              onSend={handleSend}
              onSendAttachment={handleSendAttachment}
              placeholder={`Message ${resolvedTitle}…`}
              onTypingChange={broadcastTyping}
              onTypingStop={broadcastTypingStop}
              replyTo={threadReplyTarget}
              onCancelReply={() => setThreadReplyTarget(null)}
              quoteReplyTo={quoteReplyTarget}
              onCancelQuoteReply={() => setQuoteReplyTarget(null)}
              uploading={pendingUploads.some((upload) => !upload.failed)}
              orgId={orgId}
              channelId={channelId}
              profileId={profileId}
              enableScheduledSend={p2.enableScheduledSend}
              onScheduleSend={p2.scheduleSend}
              enableDrafts
              draftScope={
                orgId && profileId && accountId && channelId
                  ? { accountId, profileId, orgId, channelId }
                  : undefined
              }
              editingMessage={editingMessage}
              onSaveEdit={handleSaveEdit}
              onCancelEdit={handleCancelEdit}
              audienceParticipants={canChooseMessageAudience ? channelMembers : undefined}
              currentProfileKind={
                (profile as { kind?: string | null } | undefined)?.kind ?? null
              }
              enableMentions={enableMentions}
              mentionCandidates={mentionCandidates}
              tourAnchors
            />
          ) : (
            <ConversationClosedNote access={access} onJoin={join} />
          )}
        </KeyboardAvoidingView>
      ) : (
        <View style={[s.flex, { backgroundColor: colors.pageBg }]}>
          <ClassroomSessionsTab
            orgId={orgId}
            channelId={channelId ?? ''}
            schedules={schedules ?? []}
            sessionCompletions={sessionCompletions}
            disputedSessions={disputedSessions}
            isLoading={isLoadingSessions}
            error={sessionsError}
            contentInsetTop={enableClassroomHeroHeader ? heroHeaderHeight : undefined}
            collapsibleHeader={enableClassroomHeroHeader ? heroHeader : undefined}
          />
        </View>
      )}

      {/* Info sheet */}
      <ChannelInfoSheet
        visible={infoVisible}
        channelId={channelId ?? ''}
        title={resolvedTitle}
        subtitle={resolvedSubtitle}
        kind="space"
        iconKey={resolvedIconKey}
        themeKey={resolvedThemeKey}
        messages={messages ?? []}
        liveJoinUrl={resolvedLiveJoinUrl}
        sessionJoinState={sessionJoinState}
        liveSessionEnabled={liveSessionEnabled}
        onJoinPress={() => void handlePushNotificationMoment()}
        onClose={() => setInfoVisible(false)}
        onProfilePress={(user) => {
          setInfoVisible(false);
          setProfileUser(user);
        }}
        enablePinning={p2.enablePinning}
        onOpenPinned={() => {
          setInfoVisible(false);
          p2.openPinnedSheet();
        }}
        enableSearch={p2.enableSearch}
        onOpenSearch={() => {
          setInfoVisible(false);
          p2.openSearch();
        }}
        enableScheduledSend={p2.enableScheduledSend}
        onOpenScheduled={() => {
          setInfoVisible(false);
          p2.openScheduledSheet();
        }}
      />

      {/* Pinned messages */}
      <PinnedMessagesSheet
        visible={p2.pinnedSheetVisible}
        orgId={orgId}
        channelId={channelId ?? ''}
        profileId={profileId}
        accountId={accountId}
        onClose={p2.closePinnedSheet}
        onJumpToMessage={p2.jumpToMessage}
      />

      {/* Search within messages */}
      <MessageSearchSheet
        visible={p2.searchVisible}
        orgId={orgId}
        channelId={channelId ?? ''}
        profileId={profileId}
        accountId={accountId}
        onClose={p2.closeSearch}
        onResultPress={(messageId) => {
          p2.closeSearch();
          p2.jumpToMessage(messageId);
        }}
      />

      {/* Scheduled messages */}
      <ScheduledMessagesSheet
        visible={p2.scheduledSheetVisible}
        orgId={orgId}
        senderProfileId={profileId}
        onClose={p2.closeScheduledSheet}
      />

      {/* Profile sheet */}
      <ProfileSheet
        visible={!!profileUser}
        user={profileUser}
        onClose={() => setProfileUser(null)}
        onMessagePress={
          profileUser && profileUser.ids.id !== profileId
            ? () => handleProfileMessagePress(profileUser)
            : undefined
        }
      />

      {/* Long-press actions sheet */}
      <MessageActionsSheet
        visible={actionsVisible}
        message={actionsMessage}
        isOwn={actionsMessage ? isOwnMessage(actionsMessage) : false}
        isReadOnly={isReadOnly || isActionsMessageReview}
        onClose={() => setActionsVisible(false)}
        onReact={handleReactionToggle}
        onThread={handleThreadOpen}
        onDelete={handleDelete}
        canReact={canReact}
        canReply={canReply}
        enablePinning={p2.enablePinning && canPin && !isActionsMessageReview}
        canModerate={canModerate && !isActionsMessageReview}
        isPinned={actionsMessage ? p2.pinnedMessageIds.has(actionsMessage.ids.id) : false}
        onTogglePin={p2.handleTogglePin}
        onQuoteReply={
          enableMessageReplyReference && canPost ? handleQuoteReply : undefined
        }
        onMarkUnread={enableMessageMarkUnread ? handleMarkUnread : undefined}
        isChannelUnread={isChannelUnread}
        onEdit={handleEditMessage}
        onReport={onReport}
        onBlock={onBlock}
      />

      {/* Push notification nudge */}
      <PushNudgeSheet
        visible={isNudgeVisible}
        variant={nudgeVariant}
        onEnable={handleEnable}
        onOpenSettings={handleOpenSettings}
        onDismiss={handleDismiss}
      />
    </SafeAreaView>
  );
}

const makeStyles = (_colors: { border: string; teal: string; textMuted: string }) =>
  StyleSheet.create({
    safe: { flex: 1 },
    flex: { flex: 1 },
    tabBar: {
      flexDirection: 'row',
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    tabItem: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 6,
      paddingVertical: 11,
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    tabLabel: {
      fontSize: 14,
      fontWeight: '600',
    },
  });
