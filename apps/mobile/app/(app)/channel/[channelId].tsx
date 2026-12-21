import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  Alert,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
} from 'react-native';
import { MessageCircle, CalendarDays } from 'lucide-react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useChannelMessageAudience } from '@/hooks/use-channel-message-audience';
import { useInstantSend } from '@/hooks/use-instant-send';
import { usePendingMessageHandoff } from '@/hooks/use-pending-message-handoff';
import { buildReplyReference } from '@/lib/messages/optimistic-message';
import {
  getMessageSendRefusal,
  HELD_POST_TITLE,
  isHeldPost,
} from '@/components/messages/message-send-refusal';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MessageMentionVM, MessageVM, UserProfileVM } from '@iconicedu/shared-types';
import { useAccount } from '@/hooks/use-account';
import { useBlockMember } from '@/hooks/use-block-member';
import { useReportMessage } from '@/hooks/use-report-message';
import { useProfile } from '@/hooks/use-profile';
import { useMessages } from '@/hooks/use-messages';
import { useSpaceSessions } from '@/hooks/use-space-sessions';
import {
  sendTextMessage,
  sendFileMessage,
  sendFilesMessage,
  editTextMessage,
  uploadChannelFile,
  buildMessageStoragePath,
  deleteMessage,
  fetchChannelMetaByChannelId,
  fetchChannelReadState,
  ensureDirectMessageChannelForProfiles,
  markChannelUnread,
  queryKeys,
} from '@/lib/api/queries';
import type { AttachmentPayload } from '@/components/messages/attachment-sheet';
import type { PendingUpload } from '@/components/messages/pending-message-row';
import { useTheme } from '@/providers/theme-provider';
import { resolveMobileMessageUiTheme } from '@/components/messages/themes/registry';
import {
  MessageInput,
  type EditingMessageContext,
  type MessageSendMeta,
} from '@/components/messages/message-input';
import { TypingIndicator } from '@/components/messages/typing-indicator';
import { ConversationHeader } from '@/components/messages/conversation-header';
import { ClassroomHeroHeader } from '@/components/messages/classroom-hero-header';
import { MessageActionsSheet } from '@/components/messages/message-actions-sheet';
import { useConversationAccess } from '@/hooks/use-conversation-access';
import { ConversationClosedNote } from '@/components/messages/conversation-closed-note';
import { ChannelInfoSheet } from '@/components/messages/channel-info-sheet';
import { ProfileSheet } from '@/components/messages/profile-sheet';
import { SpaceSessionsTab } from '@/components/messages/space-sessions-tab';
import { resolveChannelTopicIconKey } from '@/lib/learning-space-icons';
import { buildMobileChannelEmptyStateCopy } from '@/lib/message-empty-state';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import { useMarkRead } from '@/hooks/use-mark-read';
import { useJoinLiveSession } from '@/hooks/use-join-live-session';
import { applyOptimisticChannelManualUnread } from '@/lib/messages/apply-optimistic-channel-read-state';
import { useThreadReplyFocus } from '@/hooks/use-thread-reply-focus';
import { useThreadReplyReveal } from '@/hooks/use-thread-reply-reveal';
import { emitThreadReplyEvent } from '@/lib/messages/thread-reply-events';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { useChannels } from '@/hooks/use-channels';
import {
  AnnouncementOptions,
  NO_ANNOUNCEMENT_NOTICE,
  type AnnouncementNoticeChoice,
} from '@/components/messages/announcement-options';
import { SupportConfidentialOption } from '@/components/messages/support-confidential-option';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import {
  MessageNoticeContext,
  type MessageNoticeActions,
} from '@/components/messages/message-notice';
import {
  fetchMessageAcknowledgements,
  setMessageAcknowledgement,
} from '@/lib/api/messages/acknowledgements';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { usePushNudge } from '@/hooks/use-push-nudge';
import { PushNudgeSheet } from '@/components/notifications/push-nudge-sheet';
import { usePushConsent } from '@/providers/push-consent-provider';
import { useMessageP2Features } from '@/hooks/use-message-p2-features';
import { useOnlineProfileIds } from '@/hooks/use-online-profile-ids';
import { useNextClass } from '@/hooks/use-next-class';
import { PinnedMessagesSheet } from '@/components/messages/pinned-messages-sheet';
import { MessageSearchSheet } from '@/components/messages/message-search-sheet';
import { ScheduledMessagesSheet } from '@/components/messages/scheduled-messages-sheet';
import { useCollapsibleHeader } from '@/hooks/use-collapsible-header';

type ChannelTab = 'messages' | 'sessions';

export default function ChannelConversationScreen() {
  const { channelId } = useLocalSearchParams<{
    channelId: string;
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
  const enableMobileMessageComposerParity = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMobileMessageComposerParity,
  );
  const enableMessageSendReliability = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMessageSendReliability,
  );
  const enableClassroomHeroHeader = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableMobileClassroomHeroHeader,
  );
  const enableAnnouncementTools = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableAnnouncementTools,
  );

  const orgId = account?.org_id ?? '';
  const accountId =
    ((account as Record<string, unknown> | undefined)?.id as string) ?? '';
  const profileRecord = (profile as Record<string, unknown> | undefined) ?? undefined;
  const profileId = (profileRecord?.id as string | undefined) ?? '';
  const { access, isReadOnly, canPost, canReply, canReact, canPin, canModerate, join } =
    useConversationAccess({ orgId, channelId: channelId ?? '', profileId });
  const senderName =
    (profileRecord?.display_name as string | undefined)?.trim() ||
    (profileRecord?.first_name as string | undefined)?.trim() ||
    'Me';
  const currentProfileName =
    (profileRecord?.display_name as string | undefined)?.trim() ||
    [
      profileRecord?.first_name as string | undefined,
      profileRecord?.last_name as string | undefined,
    ]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    null;
  const profileKind = (profileRecord?.kind as string | undefined) ?? null;
  const { data: channelMeta, isLoading: isLoadingChannelMeta } = useQuery({
    queryKey: queryKeys.channelMeta(channelId ?? '', orgId, accountId),
    queryFn: () => fetchChannelMetaByChannelId(orgId, accountId, channelId ?? ''),
    enabled: !!channelId && !!orgId && !!accountId,
    staleTime: 5 * 60 * 1000,
  });
  const resolvedTitle = channelMeta?.topic ?? 'Channel';
  const resolvedSubtitle = channelMeta?.description?.trim() || null;
  const isSpaceChannel = channelMeta?.is_learning_space === true;
  const isSupportChannel = channelMeta?.is_support === true;
  const headerStudentProfiles = channelMeta?.student_profiles ?? [];
  const headerParticipantProfiles = useMemo(
    () => channelMeta?.participant_profiles ?? [],
    [channelMeta?.participant_profiles],
  );
  const resolvedIconKey = isSupportChannel
    ? resolveChannelTopicIconKey(channelMeta?.icon_key ?? 'life-buoy')
    : (channelMeta?.icon_key ?? null);
  const resolvedThemeKey = channelMeta?.themeKey ?? null;
  const resolvedMessageUiThemeKey = channelMeta?.messageUiThemeKey ?? 'feed';

  // Announcements (ADR-028 §8): urgent posts, "I've read this", and Contact support.
  const announcementTools =
    enableAnnouncementTools && channelMeta?.purpose === 'announcements';
  const [noticeChoice, setNoticeChoice] =
    useState<AnnouncementNoticeChoice>(NO_ANNOUNCEMENT_NOTICE);
  const chosenNotice =
    announcementTools && canPost ? noticeChoice : NO_ANNOUNCEMENT_NOTICE;

  // Asking support in confidence, for anyone who isn't there to answer.
  const enableSupportQueue = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableSupportQueue,
  );
  const { can } = useOrgPermissions();
  const offerConfidential =
    enableSupportQueue && isSupportChannel && canPost && !can('support.answer');
  const [confidentialChoice, setConfidentialChoice] = useState(false);
  const isConfidential = offerConfidential && confidentialChoice;
  const { data: orgChannels } = useChannels(announcementTools ? orgId : '');
  const supportChannelId = orgChannels?.find((item) => item.is_support)?.id ?? null;
  const noticeActions = useMemo<MessageNoticeActions | null>(
    () =>
      announcementTools
        ? {
            currentProfileId: profileId || null,
            canAcknowledge: access?.isMember ?? false,
            canSeeWho: (message) =>
              message.core.sender.ids.id === profileId || Boolean(access?.canModerate),
            acknowledge: async (messageId, acknowledged) => {
              await setMessageAcknowledgement(
                { orgId, profileId, messageId },
                acknowledged,
              );
            },
            listAcknowledgements: (messageId) =>
              fetchMessageAcknowledgements({ orgId, profileId, messageId }),
          }
        : null,
    [access?.canModerate, access?.isMember, announcementTools, orgId, profileId],
  );

  // Channel members power mention autocomplete, audience selection, and badge names.
  const {
    canChooseMessageAudience,
    channelMembers,
    mentionCandidates,
    isStaffReviewMessage,
  } = useChannelMessageAudience({
    orgId,
    channelId: channelId ?? '',
    profileId,
    isSupportChannel,
  });
  const resolvedHeaderParticipantProfiles = useMemo(() => {
    if (headerParticipantProfiles.length) return headerParticipantProfiles;
    return (channelMembers ?? [])
      .filter(
        (member) =>
          member.role === 'educator' ||
          member.role === 'guardian' ||
          member.role === 'child' ||
          member.role === 'staff' ||
          member.role === 'system',
      )
      .map((member) => ({
        id: member.id,
        name: member.name,
        kind: member.role as 'educator' | 'guardian' | 'child' | 'staff' | 'system',
        themeKey: member.themeKey,
      }));
  }, [channelMembers, headerParticipantProfiles]);
  const supportStaffProfileIds = useMemo(
    () =>
      (channelMembers ?? [])
        .filter((member) => member.role === 'staff')
        .map((member) => member.id),
    [channelMembers],
  );
  const supportPresence = useOnlineProfileIds(
    orgId,
    profileId,
    isSupportChannel ? supportStaffProfileIds : [],
  );
  const isSupportLive = supportStaffProfileIds.some(
    (staffProfileId) => supportPresence.get(staffProfileId) === 'online',
  );
  const useSupportHeroHeader = enableClassroomHeroHeader && isSupportChannel;
  const heroHeader = useCollapsibleHeader();
  const [heroHeaderHeight, setHeroHeaderHeight] = useState(0);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  useEffect(() => {
    if (!useSupportHeroHeader) return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setIsKeyboardVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setIsKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [useSupportHeroHeader]);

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

  const {
    schedules,
    isLoading: isLoadingSessions,
    error: sessionsError,
  } = useSpaceSessions(channelId ?? '', orgId);
  const nextClass = useNextClass(schedules);
  const liveSession = useMemo(() => {
    if (!schedules?.length) return null;
    const now = Date.now();
    return (
      schedules.find((schedule) => {
        const start = Date.parse(schedule.startAt);
        const end = Date.parse(schedule.endAt);
        return start <= now && end >= now && !!schedule.meetingLink;
      }) ?? null
    );
  }, [schedules]);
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

  // ── Tab state ──
  const [activeTab, setActiveTab] = useState<ChannelTab>('messages');
  const s = useMemo(() => makeStyles(colors), [colors]);
  const messageTheme = resolveMobileMessageUiTheme(resolvedMessageUiThemeKey);
  const ThemedMessageList = messageTheme.MessageList;
  const liveSessionEnabled = Boolean(channelMeta?.liveSession?.enabled);
  const resolvedLiveJoinUrl =
    channelMeta?.liveSession?.joinUrl ??
    (liveSessionEnabled ? (liveSession?.meetingLink ?? null) : null);

  // ── Info sheet state ──
  const [infoVisible, setInfoVisible] = useState(false);

  // ── Profile sheet state ──
  const [profileUser, setProfileUser] = useState<UserProfileVM | null>(null);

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

  // ── Thread reply target — drives the reply preview above the input ──
  const [threadReplyTarget, setThreadReplyTarget] = useState<MessageVM | null>(null);
  // ── Quote reply target — distinct from "reply in thread"; drives its own preview ──
  const [quoteReplyTarget, setQuoteReplyTarget] = useState<MessageVM | null>(null);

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
          source: 'mobile.messages.channel.edit_text',
          message: 'Failed to edit channel message',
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

  // ── Pending uploads (WhatsApp-style optimistic UI) ──
  // Each pending item is shown in the message list immediately while the upload runs.
  // The realtime subscription invalidates the query once the DB row is created, replacing
  // the pending item with the real message — no manual refetch needed.
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const visiblePendingUploads = usePendingMessageHandoff(
    messages,
    pendingUploads,
    setPendingUploads,
  );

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

  // ── Send message ──
  // meta.clientMessageId is only set when enableMessageSendReliability is on
  // (see MessageInput) — when present we track this send as a "Not sent" row
  // in pendingUploads instead of firing a one-shot Alert on failure, and
  // rethrow so MessageInput keeps the draft around for a retry.
  const handleSend = useCallback(
    async (text: string, meta?: MessageSendMeta) => {
      if (!channelId || !profileId || !orgId) return;
      // Open the thread now and show the reply there while it sends.
      if (threadReplyTarget) threadReplySending(threadReplyTarget.ids.id, text.trim());
      const mentions = meta?.mentions;
      const clientMessageId = meta?.clientMessageId;
      const audienceProfileIds = threadReplyTarget ? undefined : meta?.audienceProfileIds;
      const threadParentId = threadReplyTarget?.ids.id;
      const threadId = threadReplyTarget?.social?.thread?.ids.id;
      // Urgent and "please confirm" go on announcements, never on a reply.
      const notice = threadReplyTarget ? NO_ANNOUNCEMENT_NOTICE : chosenNotice;
      const confidential = !threadReplyTarget && isConfidential;

      if (enableMessageSendReliability && clientMessageId) {
        const pendingRow: PendingUpload = {
          id: clientMessageId,
          type: 'text',
          attachments: [],
          senderName,
          createdAt: new Date().toISOString(),
          caption: text,
          clientMessageId,
          mentions,
          threadParentId,
          threadId,
          audienceProfileIds,
          confidential,
        };
        // Instant send puts the message straight into the list; the pending
        // row is then only the "Not sent" affordance after a failure.
        const instant = threadParentId
          ? null
          : instantSend.begin({ text, clientMessageId, mentions, audienceProfileIds });
        if (!instant) setPendingUploads((prev) => [...prev, pendingRow]);
        try {
          await sendTextMessage(
            channelId,
            profileId,
            orgId,
            text,
            threadParentId,
            threadId,
            {
              clientMessageId,
              mentions,
              audienceProfileIds,
              confidential,
              ...notice,
            },
          );
          if (threadReplyTarget) {
            // Thread replies show in the thread, not this list: clear now.
            setPendingUploads((prev) => prev.filter((p) => p.id !== clientMessageId));
            // Keep the thread open so they see the reply they sent.
            threadReplySent(threadReplyTarget.ids.id);
            setThreadReplyTarget(null);
            void refetch();
          } else if (!instant) {
            // Keep the row until the confirmed message replaces it (see
            // usePendingMessageHandoff); fetch now rather than wait for realtime.
            void refetch();
          }
        } catch (error) {
          if (threadReplyTarget) threadReplyFailed(threadReplyTarget.ids.id);
          instant?.rollback();
          const refusal = getMessageSendRefusal(error);
          if (refusal) {
            // A refused send (e.g. a disallowed private audience) cannot succeed
            // on retry: explain why and drop the "Not sent" row. The composer
            // keeps the draft so the audience can be changed.
            setPendingUploads((prev) => prev.filter((p) => p.id !== clientMessageId));
            if (isHeldPost(error)) {
              Alert.alert(HELD_POST_TITLE, refusal);
              setThreadReplyTarget(null);
              return;
            }
            Alert.alert('Message not sent', refusal);
            throw error;
          }
          reportMobileObservedError({
            error,
            source: 'mobile.messages.channel.send_text',
            message: 'Failed to send channel message',
            context: { channelId, orgId, profileId },
          });
          setPendingUploads((prev) =>
            instant
              ? [...prev, { ...pendingRow, failed: true }]
              : prev.map((p) => (p.id === clientMessageId ? { ...p, failed: true } : p)),
          );
          // Rethrow so the composer keeps the draft — the "Not sent" pending
          // row above is the error affordance now, not a one-shot Alert.
          throw error;
        }
        if (!threadReplyTarget) {
          setNoticeChoice(NO_ANNOUNCEMENT_NOTICE);
          setConfidentialChoice(false);
        }
        void handlePushNotificationMoment();
        return;
      }

      // Legacy path (send-reliability flag off).
      const instant = threadReplyTarget
        ? null
        : instantSend.begin({
            text,
            mentions,
            audienceProfileIds,
            replyTo: quoteReplyTarget ? buildReplyReference(quoteReplyTarget) : undefined,
          });
      const instantMessageId = instant?.clientMessageId;
      try {
        if (threadReplyTarget) {
          await sendTextMessage(
            channelId,
            profileId,
            orgId,
            text,
            threadParentId,
            threadId,
            mentions?.length ? { mentions } : undefined,
          );
          // Keep the thread open so they see the reply they sent.
          threadReplySent(threadReplyTarget.ids.id);
          setThreadReplyTarget(null);
          // Thread reply count lives in the threads table — refetch to update the pill.
          void refetch();
        } else if (quoteReplyTarget) {
          // The message is already on screen, so drop the quote bar with it.
          if (instant) setQuoteReplyTarget(null);
          await sendTextMessage(channelId, profileId, orgId, text, undefined, undefined, {
            replyToMessageId: quoteReplyTarget.ids.id,
            mentions,
            audienceProfileIds,
            clientMessageId: instantMessageId,
            confidential,
            ...notice,
          });
          setQuoteReplyTarget(null);
          // Realtime subscription handles cache invalidation for non-thread messages.
        } else {
          await sendTextMessage(
            channelId,
            profileId,
            orgId,
            text,
            undefined,
            undefined,
            mentions?.length ||
              audienceProfileIds?.length ||
              instantMessageId ||
              confidential ||
              notice.urgent ||
              notice.askAcknowledgement
              ? {
                  mentions,
                  audienceProfileIds,
                  clientMessageId: instantMessageId,
                  confidential,
                  ...notice,
                }
              : undefined,
          );
          // Realtime subscription handles cache invalidation for non-thread messages.
        }
      } catch (error) {
        if (threadReplyTarget) threadReplyFailed(threadReplyTarget.ids.id);
        instant?.rollback();
        const refusal = getMessageSendRefusal(error);
        if (refusal) {
          Alert.alert(isHeldPost(error) ? HELD_POST_TITLE : 'Message not sent', refusal);
          return;
        }
        reportMobileObservedError({
          error,
          source: 'mobile.messages.channel.send_text',
          message: 'Failed to send channel message',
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
      if (!threadReplyTarget) {
        setNoticeChoice(NO_ANNOUNCEMENT_NOTICE);
        setConfidentialChoice(false);
      }
      void handlePushNotificationMoment();
    },
    [
      chosenNotice,
      isConfidential,
      channelId,
      profileId,
      orgId,
      senderName,
      threadReplyTarget,
      threadReplySending,
      threadReplySent,
      threadReplyFailed,
      quoteReplyTarget,
      refetch,
      handlePushNotificationMoment,
      enableMessageSendReliability,
      instantSend,
    ],
  );

  // ── Retry a failed text send (reuses the same clientMessageId — idempotent) ──
  const handleRetryTextSend = useCallback(
    async (pendingId: string) => {
      const pending = pendingUploads.find((p) => p.id === pendingId);
      if (!pending || pending.type !== 'text' || !channelId || !profileId || !orgId)
        return;

      // Instant send: the retried message goes back into the list as a normal
      // message instead of the pending row.
      const instant = pending.threadParentId
        ? null
        : instantSend.begin({
            text: pending.caption ?? '',
            clientMessageId: pending.clientMessageId,
            mentions: pending.mentions,
            audienceProfileIds: pending.audienceProfileIds,
          });
      setPendingUploads((prev) =>
        instant
          ? prev.filter((p) => p.id !== pendingId)
          : prev.map((p) => (p.id === pendingId ? { ...p, failed: false } : p)),
      );

      // A retried thread reply shows in its thread again while it sends.
      if (pending.threadParentId) {
        threadReplySending(pending.threadParentId, pending.caption ?? '');
      }
      try {
        await sendTextMessage(
          channelId,
          profileId,
          orgId,
          pending.caption ?? '',
          pending.threadParentId,
          pending.threadId,
          {
            clientMessageId: pending.clientMessageId,
            mentions: pending.mentions,
            audienceProfileIds: pending.audienceProfileIds,
            confidential: pending.confidential,
          },
        );
        if (pending.threadParentId) {
          setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
          threadReplySent(pending.threadParentId);
        }
        // Main-list rows hand off to the confirmed message (usePendingMessageHandoff).
        void refetch();
      } catch (error) {
        if (pending.threadParentId) threadReplyFailed(pending.threadParentId);
        const refusal = getMessageSendRefusal(error);
        if (refusal) {
          // Trying again can't help, or a moderator has it now.
          instant?.rollback();
          setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
          Alert.alert(isHeldPost(error) ? HELD_POST_TITLE : 'Message not sent', refusal);
          return;
        }
        reportMobileObservedError({
          error,
          source: 'mobile.messages.channel.retry_text',
          message: 'Failed to retry channel message send',
          context: { channelId, orgId, profileId, pendingId },
        });
        instant?.rollback();
        setPendingUploads((prev) =>
          instant
            ? [...prev, { ...pending, failed: true }]
            : prev.map((p) => (p.id === pendingId ? { ...p, failed: true } : p)),
        );
      }
    },
    [
      pendingUploads,
      channelId,
      profileId,
      orgId,
      refetch,
      instantSend,
      threadReplySending,
      threadReplySent,
      threadReplyFailed,
    ],
  );

  // ── Send attachment (WhatsApp-style: show locally first, upload in background) ──
  const handleSendAttachment = useCallback(
    async (
      attachments: AttachmentPayload[],
      caption?: string,
      clientMessageId?: string,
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
      // clientMessageId is only set (by MessageInput) when send-reliability
      // is on — stored on the pending row and reused verbatim on retry so a
      // retry after a partial failure (upload ok, message insert failed)
      // can't create a duplicate message.

      // 1. Add local preview immediately — user sees it right away (like WhatsApp)
      setPendingUploads((prev) => [
        ...prev,
        {
          id: pendingId,
          type,
          attachments,
          senderName,
          createdAt: new Date().toISOString(),
          caption,
          clientMessageId,
          audienceProfileIds,
          confidential: isConfidential,
        },
      ]);

      try {
        if (type === 'audio') {
          const a = attachments[0];
          const storagePath = buildMessageStoragePath(
            orgId,
            channelId,
            profileId,
            a.mimeType,
            a.name,
          );
          await uploadChannelFile(a.uri, storagePath, a.mimeType, a.base64);
          await sendFileMessage(
            channelId,
            profileId,
            orgId,
            { ...a, storagePath },
            caption,
            undefined,
            undefined,
            clientMessageId,
            audienceProfileIds,
            isConfidential,
          );
        } else {
          const uploaded = await Promise.all(
            attachments.map(async (a) => {
              const storagePath = buildMessageStoragePath(
                orgId,
                channelId,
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
              channelId,
              profileId,
              orgId,
              uploaded[0],
              caption,
              undefined,
              undefined,
              clientMessageId,
              audienceProfileIds,
              isConfidential,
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
              clientMessageId,
              audienceProfileIds,
              isConfidential,
            );
          }
        }

        // 2. Remove pending entry — the realtime subscription will add the real message
        setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
        setConfidentialChoice(false);
        void handlePushNotificationMoment();
      } catch (error) {
        reportMobileObservedError({
          error,
          source: 'mobile.messages.channel.send_attachment',
          message: 'Failed to send channel attachment',
          context: {
            channelId,
            orgId,
            profileId,
            pendingId,
            type,
            attachmentCount: attachments.length,
          },
        });
        // 3. Mark as failed — user sees a red error state on the pending item
        setPendingUploads((prev) =>
          prev.map((p) => (p.id === pendingId ? { ...p, failed: true } : p)),
        );
      }
    },
    [
      channelId,
      profileId,
      orgId,
      senderName,
      handlePushNotificationMoment,
      isConfidential,
    ],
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

  // ── Retry a failed upload (or a failed text send — see handleRetryTextSend) ──
  const handleRetryUpload = useCallback(
    async (pendingId: string) => {
      const pending = pendingUploads.find((p) => p.id === pendingId);
      if (!pending?.failed) return;
      if (pending.type === 'text') {
        await handleRetryTextSend(pendingId);
        return;
      }

      // Reset to uploading state so the spinner shows again
      setPendingUploads((prev) =>
        prev.map((p) => (p.id === pendingId ? { ...p, failed: false } : p)),
      );

      try {
        // Reuse the SAME clientMessageId from the original attempt (when
        // send-reliability generated one) — the server's idempotency check
        // then returns the already-created message instead of a duplicate
        // if the earlier attempt actually succeeded server-side.
        const { caption, clientMessageId } = pending;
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
            clientMessageId,
            pending.audienceProfileIds,
            pending.confidential,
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
              clientMessageId,
              pending.audienceProfileIds,
              pending.confidential,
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
              clientMessageId,
              pending.audienceProfileIds,
              pending.confidential,
            );
          }
        }
        setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
      } catch (error) {
        reportMobileObservedError({
          error,
          source: 'mobile.messages.channel.retry_upload',
          message: 'Failed to retry channel attachment upload',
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
    [pendingUploads, channelId, profileId, orgId, handleRetryTextSend],
  );

  // ── Reaction toggle ──
  const handleReactionToggle = useCallback(
    async (messageId: string, emoji: string) => {
      if (instantSend.isSending(messageId)) return;
      await toggleReaction(messageId, emoji);
    },
    [instantSend, toggleReaction],
  );

  const handleUnreadViewed = markChannelRead;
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
  const emptyStateCopy = buildMobileChannelEmptyStateCopy({
    channelKind: isSpaceChannel
      ? 'learning-space'
      : isSupportChannel
        ? 'support'
        : 'generic',
    currentUserKind: (profileRecord?.kind as string | null | undefined) ?? null,
    studentNames: headerStudentProfiles.map((student) => student.name),
  });
  const isOwnMessage = (msg: MessageVM) => msg.core.sender.ids.id === profileId;

  // Staff can review private messages they are not part of, read-only.
  const isActionsMessageReview = actionsMessage
    ? isStaffReviewMessage(actionsMessage)
    : false;

  if (!channelId) return null;

  return (
    <SafeAreaView
      style={[s.safe, { backgroundColor: colors.pageBg }]}
      edges={useSupportHeroHeader ? [] : ['top']}
    >
      {useSupportHeroHeader ? (
        <ClassroomHeroHeader
          title={resolvedTitle}
          subtitle={resolvedSubtitle}
          iconKey={resolvedIconKey}
          themeKey={resolvedThemeKey}
          isSupportChannel
          supportIsLive={isSupportLive}
          collapsed={isKeyboardVisible}
          controller={heroHeader}
          isReadOnly={isReadOnly}
          loading={isLoadingChannelMeta && !channelMeta}
          onBack={() => router.back()}
          onMore={() => setInfoVisible(true)}
          onExpandedHeightChange={setHeroHeaderHeight}
        />
      ) : (
        <ConversationHeader
          title={resolvedTitle}
          subtitle={resolvedSubtitle}
          studentProfiles={headerStudentProfiles}
          participantProfiles={resolvedHeaderParticipantProfiles}
          currentProfileName={currentProfileName}
          currentProfileKind={profileKind}
          isSupportChannel={isSupportChannel}
          supportIsLive={isSupportLive}
          nextClass={nextClass}
          kind={isSpaceChannel ? 'space' : 'channel'}
          iconKey={resolvedIconKey}
          themeKey={resolvedThemeKey}
          isReadOnly={isReadOnly}
          loading={isLoadingChannelMeta && !channelMeta}
          onBack={() => router.back()}
          onMore={() => setInfoVisible(true)}
          liveJoinUrl={resolvedLiveJoinUrl}
          onResolveJoinHref={liveSessionEnabled ? handleResolveJoinHref : undefined}
          onJoinPress={() => void handlePushNotificationMoment()}
        />
      )}

      {/* Tab bar: Messages | Sessions — only shown for class channels */}
      {isSpaceChannel && (
        <View style={[s.tabBar, { borderBottomColor: colors.border }]}>
          {(['messages', 'sessions'] as ChannelTab[]).map((tab) => {
            const isActive = activeTab === tab;
            const color = isActive ? colors.teal : colors.textMuted;
            return (
              <TouchableOpacity
                key={tab}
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
      )}

      {/* Sessions tab */}
      {activeTab === 'sessions' ? (
        <View style={[s.flex, { backgroundColor: colors.pageBg }]}>
          <SpaceSessionsTab
            schedules={schedules}
            isLoading={isLoadingSessions}
            error={sessionsError}
          />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={[s.flex, { backgroundColor: colors.pageBg }]}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={0}
        >
          <MessageNoticeContext.Provider value={noticeActions}>
            <ThemedMessageList
              messages={messages ?? []}
              channelId={channelId ?? ''}
              currentProfileId={profileId}
              currentAccountId={accountId}
              audienceParticipants={channelMembers}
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
              pendingUploads={visiblePendingUploads}
              onRetryUpload={handleRetryUpload}
              isReadOnly={isReadOnly}
              onUnreadViewed={handleUnreadViewed}
              onSendAnnotation={(attachment) => {
                void handleSendAttachment([attachment]);
              }}
              isScreenActive={isFocused && activeTab === 'messages'}
              emptyTitle={emptyStateCopy.title}
              emptyDescription={emptyStateCopy.description}
              emptyIcon={emptyStateCopy.icon}
              pinnedMessageIds={p2.pinnedMessageIds}
              highlightMessageId={p2.highlightMessageId}
              onScrollToMessageResult={p2.handleScrollToMessageResult}
              enableThreadReplyFocus={threadReplyFocus.enableThreadReplyFocus}
              focusThreadId={threadReplyFocus.focusThreadId}
              focusReplyId={threadReplyFocus.focusReplyId}
              revealThreadReply={revealedThreadReply}
              collapsibleHeader={useSupportHeroHeader ? heroHeader : undefined}
              contentInsetTop={useSupportHeroHeader ? heroHeaderHeight : undefined}
            />
          </MessageNoticeContext.Provider>
          <TypingIndicator typingUsers={typingUsers} />
          {!isReadOnly &&
          (canPost || editingMessage || (canReply && threadReplyTarget)) ? (
            <>
              {announcementTools && canPost && !threadReplyTarget && !editingMessage ? (
                <AnnouncementOptions
                  value={noticeChoice}
                  onChange={setNoticeChoice}
                  colors={colors}
                />
              ) : null}
              {offerConfidential && !threadReplyTarget && !editingMessage ? (
                <SupportConfidentialOption
                  value={confidentialChoice}
                  onChange={setConfidentialChoice}
                  colors={colors}
                />
              ) : null}
              <MessageInput
                onSend={handleSend}
                onSendAttachment={handleSendAttachment}
                placeholder={`Message ${isSpaceChannel ? resolvedTitle : `#${resolvedTitle}`}…`}
                onTypingChange={broadcastTyping}
                onTypingStop={broadcastTypingStop}
                replyTo={threadReplyTarget}
                onCancelReply={() => setThreadReplyTarget(null)}
                quoteReplyTo={quoteReplyTarget}
                onCancelQuoteReply={() => setQuoteReplyTarget(null)}
                uploading={pendingUploads.some((p) => !p.failed)}
                orgId={orgId}
                channelId={channelId}
                profileId={profileId}
                enableScheduledSend={p2.enableScheduledSend}
                onScheduleSend={async (message) => {
                  await p2.scheduleSend({ ...message, ...chosenNotice });
                  setNoticeChoice(NO_ANNOUNCEMENT_NOTICE);
                }}
                enableDrafts
                draftScope={
                  orgId && profileId && accountId && channelId
                    ? { accountId, profileId, orgId, channelId }
                    : undefined
                }
                editingMessage={editingMessage}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
                enableMentions={enableMobileMessageComposerParity}
                mentionCandidates={mentionCandidates}
                enableSendReliability={enableMessageSendReliability}
                audienceParticipants={
                  canChooseMessageAudience ? channelMembers : undefined
                }
                currentProfileKind={profileKind}
              />
            </>
          ) : (
            <ConversationClosedNote
              access={access}
              onJoin={join}
              onContactSupport={
                announcementTools && supportChannelId
                  ? () => router.push(`/channel/${supportChannelId}`)
                  : null
              }
            />
          )}
        </KeyboardAvoidingView>
      )}

      {/* Info sheet */}
      <ChannelInfoSheet
        visible={infoVisible}
        channelId={channelId ?? ''}
        title={resolvedTitle}
        subtitle={resolvedSubtitle}
        kind={isSpaceChannel ? 'space' : 'channel'}
        iconKey={resolvedIconKey}
        themeKey={resolvedThemeKey}
        messages={messages ?? []}
        liveJoinUrl={resolvedLiveJoinUrl}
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

function makeStyles(_colors: {
  border: string;
  teal: string;
  textMuted: string;
  pageBg: string;
}) {
  return StyleSheet.create({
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
}
