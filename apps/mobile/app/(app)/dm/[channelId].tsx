import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { reportMobileObservedError } from '@/lib/analytics/report-error';
import { Alert, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isReviewableConversation,
  type MessageMentionVM,
  type MessageVM,
  type UserProfileVM,
} from '@iconicedu/shared-types';
import { useAccount } from '@/hooks/use-account';
import { useBlockMember } from '@/hooks/use-block-member';
import { useReportMessage } from '@/hooks/use-report-message';
import { useProfile } from '@/hooks/use-profile';
import { useMessages } from '@/hooks/use-messages';
import {
  sendTextMessage,
  sendFileMessage,
  sendFilesMessage,
  editTextMessage,
  uploadChannelFile,
  buildMessageStoragePath,
  deleteMessage,
  fetchChannelMembers,
  fetchChannelReadState,
  fetchDirectMessageChannelMetaByChannelId,
  ensureDirectMessageChannelForProfiles,
  markChannelUnread,
  queryKeys,
} from '@/lib/api/queries';
import { useTheme } from '@/providers/theme-provider';
import {
  useOnlineProfileIds,
  useProfilePresenceSummary,
} from '@/hooks/use-online-profile-ids';
import { resolveMobileMessageUiTheme } from '@/components/messages/themes/registry';
import {
  MessageInput,
  type EditingMessageContext,
} from '@/components/messages/message-input';
import { TypingIndicator } from '@/components/messages/typing-indicator';
import { ConversationHeader } from '@/components/messages/conversation-header';
import { MessageActionsSheet } from '@/components/messages/message-actions-sheet';
import { useConversationAccess } from '@/hooks/use-conversation-access';
import { ConversationClosedNote } from '@/components/messages/conversation-closed-note';
import { ReviewNotice } from '@/components/messages/review-notice';
import { AddPeopleSheet } from '@/components/messages/add-people-sheet';
import {
  addPeopleToConversation,
  fetchGroupOptions,
  leaveGroupMessage,
} from '@/lib/api/channel/groups';
import { ChannelInfoSheet } from '@/components/messages/channel-info-sheet';
import { ProfileSheet } from '@/components/messages/profile-sheet';
import { buildMobileChannelEmptyStateCopy } from '@/lib/message-empty-state';
import type { AttachmentPayload } from '@/components/messages/attachment-sheet';
import type { PendingUpload } from '@/components/messages/pending-message-row';
import { useMarkRead } from '@/hooks/use-mark-read';
import { applyOptimisticChannelManualUnread } from '@/lib/messages/apply-optimistic-channel-read-state';
import type { ChannelListItem, DmParticipant } from '@/lib/api/types';
import { useThreadReplyFocus } from '@/hooks/use-thread-reply-focus';
import { useThreadReplyReveal } from '@/hooks/use-thread-reply-reveal';
import { emitThreadReplyEvent } from '@/lib/messages/thread-reply-events';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { useInstantSend } from '@/hooks/use-instant-send';
import { usePendingMessageHandoff } from '@/hooks/use-pending-message-handoff';
import { buildReplyReference } from '@/lib/messages/optimistic-message';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { buildLocalTimeContext, formatLocalTimeText } from '@/lib/local-time-context';
import { usePushNudge } from '@/hooks/use-push-nudge';
import { usePushConsent } from '@/providers/push-consent-provider';
import { PushNudgeSheet } from '@/components/notifications/push-nudge-sheet';
import { useMessageP2Features } from '@/hooks/use-message-p2-features';
import { PinnedMessagesSheet } from '@/components/messages/pinned-messages-sheet';
import { MessageSearchSheet } from '@/components/messages/message-search-sheet';
import { ScheduledMessagesSheet } from '@/components/messages/scheduled-messages-sheet';
import { getMentionCandidates } from '@/lib/messages/message-mentions';

function participantName(participant: DmParticipant | null | undefined): string | null {
  if (!participant) return null;
  return (
    participant.display_name?.trim() ||
    [participant.first_name, participant.last_name].filter(Boolean).join(' ').trim() ||
    null
  );
}

function getDmPartner(meta: ChannelListItem | null | undefined) {
  return meta?.participants?.[0] ?? null;
}

export default function DmConversationScreen() {
  const {
    channelId,
    avatarThemeKey,
    avatarTimezone,
    avatarCity,
    avatarCountryCode,
    avatarCountryName,
  } = useLocalSearchParams<{
    channelId: string;
    avatarThemeKey?: string;
    avatarTimezone?: string;
    avatarCity?: string;
    avatarCountryCode?: string;
    avatarCountryName?: string;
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
  const enableGroupMessages = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableGroupMessages,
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
  const messageTheme = resolveMobileMessageUiTheme('classic');
  const ThemedMessageList = messageTheme.MessageList;
  const ThemedMessageSkeleton = messageTheme.Skeleton;

  const orgId = account?.org_id ?? '';
  const accountId =
    ((account as Record<string, unknown> | undefined)?.id as string) ?? '';
  const profileRecord = (profile as Record<string, unknown> | undefined) ?? undefined;
  const profileId = (profileRecord?.id as string | undefined) ?? '';
  const {
    access,
    isReadOnly: isObserving,
    canPost,
    canReply,
    canReact,
    canPin,
    canModerate,
  } = useConversationAccess({ orgId, channelId: channelId ?? '', profileId });
  const senderName =
    (profileRecord?.display_name as string | undefined)?.trim() ||
    (profileRecord?.first_name as string | undefined)?.trim() ||
    'Me';
  const { data: dmMeta, isLoading: isLoadingDmMeta } = useQuery({
    queryKey: queryKeys.directMessageChannelMeta(channelId ?? '', orgId, profileId),
    queryFn: () =>
      fetchDirectMessageChannelMetaByChannelId(
        orgId,
        profileId,
        accountId,
        channelId ?? '',
      ),
    enabled: !!channelId && !!orgId && !!profileId && !!accountId,
    staleTime: 5 * 60 * 1000,
  });
  // DM participants — only needed for @mention autocomplete, so skip the
  // request entirely unless mention authoring is enabled.
  const { data: dmMembers } = useQuery({
    queryKey: ['channelMembers', orgId, channelId, profileId] as const,
    queryFn: () => fetchChannelMembers(orgId, channelId ?? '', profileId),
    enabled: enableMobileMessageComposerParity && !!orgId && !!channelId && !!profileId,
    staleTime: 60_000,
  });
  const mentionCandidates = React.useMemo(
    () => getMentionCandidates(dmMembers ?? [], profileId),
    [dmMembers, profileId],
  );

  const dmPartner = getDmPartner(dmMeta);
  const isGroup = dmMeta?.kind === 'group_dm';
  // People are told whenever staff can review (ADR-028 §5), never behind a flag. This screen only
  // opens direct and group messages, so the notice shows while the kind is still loading.
  const showReviewNotice = dmMeta ? isReviewableConversation(dmMeta.kind) : true;
  // A group is known by the people in it, so a new member changes its name.
  const groupTitle = isGroup
    ? (dmMeta?.participants ?? []).map(participantName).filter(Boolean).join(', ')
    : '';
  const resolvedTopic =
    groupTitle || (participantName(dmPartner) ?? dmMeta?.topic ?? 'Direct Message');
  const resolvedAvatarSeed = dmPartner?.avatar_seed ?? dmPartner?.id ?? undefined;
  const resolvedPresenceProfileId = dmPartner?.id ?? '';
  const resolvedAvatarUrl = dmPartner?.avatar_url ?? undefined;
  const resolvedAvatarRole = dmPartner?.kind ?? undefined;
  const resolvedAvatarThemeKey = dmPartner?.ui_theme_key ?? avatarThemeKey ?? undefined;
  const resolvedAvatarTimezone = dmPartner?.timezone ?? avatarTimezone ?? undefined;
  const resolvedAvatarCity = dmPartner?.city ?? avatarCity ?? undefined;
  const resolvedAvatarCountryCode =
    dmPartner?.country_code ?? avatarCountryCode ?? undefined;
  const resolvedAvatarCountryName =
    dmPartner?.country_name ?? avatarCountryName ?? undefined;
  const resolvedSubtitle = dmMeta?.description ?? 'Direct Message';
  const resolvedIsSupervised = dmMeta?.is_supervised === true;
  const isReadOnly = resolvedIsSupervised || isObserving;
  const resolvedSupervisedChildName = dmMeta?.supervised_child_name ?? undefined;
  const presenceByProfileId = useOnlineProfileIds(
    orgId,
    profileId,
    resolvedPresenceProfileId ? [resolvedPresenceProfileId] : [],
  );
  const headerPresenceStatus = resolvedPresenceProfileId
    ? (presenceByProfileId.get(resolvedPresenceProfileId) ?? null)
    : null;
  const headerPresenceSummary = useProfilePresenceSummary(
    orgId,
    resolvedPresenceProfileId,
  );

  const formatRelativeLastSeen = useCallback((iso: string | null) => {
    if (!iso) return null;
    const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    const weeks = Math.floor(days / 7);
    if (weeks < 5) return `${weeks}w ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    const years = Math.floor(days / 365);
    return `${years}y ago`;
  }, []);

  const headerSubtitle = resolvedIsSupervised
    ? resolvedSupervisedChildName
      ? `Supervising ${resolvedSupervisedChildName}'s conversation`
      : 'Supervised Inbox'
    : (() => {
        if (headerPresenceSummary.status === 'online') {
          return 'Available';
        }
        const relative = formatRelativeLastSeen(headerPresenceSummary.lastSeenAt);
        if (!relative) {
          return resolvedSubtitle;
        }
        return `Last seen ${relative}`;
      })();
  const headerLocalTime = resolvedIsSupervised
    ? null
    : (() => {
        const timeText = formatLocalTimeText(resolvedAvatarTimezone);
        return timeText ? timeText : null;
      })();
  // The other person, shaped like the profile the feed opens, so the info
  // sheet shows the same preview (data, icons, privacy) as tapping them there.
  const infoPartnerProfile = useMemo<UserProfileVM | null>(() => {
    if (!dmPartner?.id) return null;
    return {
      ids: { id: dmPartner.id, orgId, accountId: dmPartner.account_id ?? undefined },
      kind: (dmPartner.kind ?? 'guardian') as UserProfileVM['kind'],
      profile: {
        displayName: resolvedTopic,
        firstName: dmPartner.first_name ?? undefined,
        lastName: dmPartner.last_name ?? undefined,
        avatar: dmPartner.avatar_url
          ? { source: 'upload', url: dmPartner.avatar_url }
          : { source: 'seed', seed: dmPartner.avatar_seed ?? dmPartner.id },
      },
      prefs: { timezone: resolvedAvatarTimezone ?? undefined },
      location: {
        city: resolvedAvatarCity ?? undefined,
        countryCode: resolvedAvatarCountryCode ?? undefined,
        countryName: resolvedAvatarCountryName ?? undefined,
      },
      ui: { themeKey: resolvedAvatarThemeKey ?? undefined },
    } as unknown as UserProfileVM;
  }, [
    dmPartner,
    orgId,
    resolvedTopic,
    resolvedAvatarTimezone,
    resolvedAvatarCity,
    resolvedAvatarCountryCode,
    resolvedAvatarCountryName,
    resolvedAvatarThemeKey,
  ]);
  const headerLocalTimeContext = resolvedIsSupervised
    ? null
    : buildLocalTimeContext({
        timezone: resolvedAvatarTimezone,
        city: resolvedAvatarCity,
        countryCode: resolvedAvatarCountryCode,
        countryName: resolvedAvatarCountryName,
        presenceStatus: headerPresenceStatus ?? headerPresenceSummary.status,
      });

  const {
    data: messages,
    isPending: isLoading,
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
    senderKind: (profileRecord?.kind as string | undefined) ?? null,
    messages,
    addOptimisticMessage,
    dropOptimisticMessage,
    sendingMessageIds,
  });
  const { data: channelReadState } = useQuery({
    queryKey: queryKeys.channelReadState(channelId ?? '', accountId),
    queryFn: () => fetchChannelReadState(channelId ?? '', accountId),
    enabled: !!channelId && !!accountId,
    staleTime: 30_000,
  });
  const p2 = useMessageP2Features({
    orgId,
    channelId: channelId ?? '',
    profileId,
    accountId,
  });
  const { markChannelRead, resetChannelReadGuard } = useMarkRead({
    orgId,
    profileId,
    accountId,
    channelId: channelId ?? '',
    profileKind: (profileRecord?.kind as string | null | undefined) ?? null,
    isFocused,
    isManuallyUnread: channelReadState?.isManuallyUnread,
    lastReadMessageId: channelReadState?.lastReadMessageId,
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

  // ── Info sheet state ──
  const [infoVisible, setInfoVisible] = useState(false);

  // ── Profile sheet state ──
  const [profileUser, setProfileUser] = useState<UserProfileVM | null>(null);
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const visiblePendingUploads = usePendingMessageHandoff(
    messages,
    pendingUploads,
    setPendingUploads,
  );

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

  // ── Group messages: add people (a new group) and leave ──
  const [addPeopleVisible, setAddPeopleVisible] = useState(false);
  const groupTarget = useMemo(
    () => ({ orgId, profileId, channelId: channelId ?? '' }),
    [channelId, orgId, profileId],
  );
  const loadGroupOptions = useCallback(
    () => fetchGroupOptions(groupTarget),
    [groupTarget],
  );
  const canAddPeople = enableGroupMessages && access?.canAddPeople === true;
  const canLeaveGroup = isGroup && access?.isMember === true;
  const refreshConversationLists = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['directMessages', orgId] }),
    [orgId, queryClient],
  );
  const handleAddPeople = useCallback(
    async (profileIds: string[]) => {
      const started = await addPeopleToConversation(groupTarget, profileIds);
      void refreshConversationLists();
      router.push({
        pathname: '/(app)/dm/[channelId]',
        params: { channelId: started.channelId },
      });
    },
    [groupTarget, refreshConversationLists, router],
  );
  const confirmLeaveGroup = useCallback(() => {
    Alert.alert(
      'Leave this group?',
      'You won’t be able to read it any more. The others keep the messages you sent.',
      [
        { text: 'Stay', style: 'cancel' },
        {
          text: 'Leave group',
          style: 'destructive',
          onPress: async () => {
            try {
              await leaveGroupMessage(groupTarget);
              void refreshConversationLists();
              router.back();
            } catch (error) {
              Alert.alert(
                'Couldn’t leave',
                error instanceof Error ? error.message : 'Unable to leave the group.',
              );
            }
          },
        },
      ],
    );
  }, [groupTarget, refreshConversationLists, router]);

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

  const handleThreadOpen = useCallback((msg: MessageVM) => {
    setQuoteReplyTarget(null);
    setThreadReplyTarget(msg);
  }, []);

  const handleQuoteReply = useCallback((msg: MessageVM) => {
    setThreadReplyTarget(null);
    setQuoteReplyTarget(msg);
  }, []);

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
          profileKind: (profileRecord?.kind as string | null | undefined) ?? null,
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
      profileRecord,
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
          source: 'mobile.messages.dm.edit_text',
          message: 'Failed to edit DM message',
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

  // ── Push notification nudge ──
  const {
    isVisible: isNudgeVisible,
    nudgeVariant,
    triggerNudge,
    handleEnable: handleNudgeEnable,
    handleOpenSettings: handleNudgeOpenSettings,
    handleDismiss: handleNudgeDismiss,
  } = usePushNudge();
  const { requestPushConsent } = usePushConsent();

  const handlePushNotificationMoment = useCallback(async () => {
    const showedConsent = await requestPushConsent();
    if (!showedConsent) {
      await triggerNudge();
    }
  }, [requestPushConsent, triggerNudge]);

  // Tier 1: fire once when the first messages arrive — user is reading an incoming message,
  // which is the strongest signal that lock-screen delivery has value.
  const messagesNudgedRef = useRef(false);
  useEffect(() => {
    if (messagesNudgedRef.current || isLoading || !messages?.length) return;
    messagesNudgedRef.current = true;
    void triggerNudge();
  }, [isLoading, messages, triggerNudge]);

  // ── Send message ──
  // When a thread reply target is active, route the message into that thread.
  // meta.clientMessageId is only set when enableMessageSendReliability is on
  // (see MessageInput) — when present we track this send as a "Not sent" row
  // in pendingUploads instead of firing a one-shot Alert on failure, and
  // rethrow so MessageInput keeps the draft around for a retry.
  const handleSend = useCallback(
    async (
      text: string,
      meta?: { mentions?: MessageMentionVM[]; clientMessageId?: string },
    ) => {
      if (!channelId || !profileId || !orgId) return;
      // Open the thread now and show the reply there while it sends.
      if (threadReplyTarget) threadReplySending(threadReplyTarget.ids.id, text.trim());
      const mentions = meta?.mentions;
      const clientMessageId = meta?.clientMessageId;
      const threadParentId = threadReplyTarget?.ids.id;
      const threadId = threadReplyTarget?.social?.thread?.ids.id;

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
        };
        // Instant send puts the message straight into the list; the pending
        // row is then only the "Not sent" affordance after a failure.
        const instant = threadParentId
          ? null
          : instantSend.begin({ text, clientMessageId, mentions });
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
          reportMobileObservedError({
            error,
            source: 'mobile.messages.dm.send_text',
            message: 'Failed to send DM',
            context: { channelId, orgId, profileId },
          });
          instant?.rollback();
          setPendingUploads((prev) =>
            instant
              ? [...prev, { ...pendingRow, failed: true }]
              : prev.map((p) => (p.id === clientMessageId ? { ...p, failed: true } : p)),
          );
          throw error;
        }
        void handlePushNotificationMoment();
        return;
      }

      const instant = threadReplyTarget
        ? null
        : instantSend.begin({
            text,
            mentions,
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
          // Refresh so the parent message's thread stats (reply count) update
          void refetch();
        } else if (quoteReplyTarget) {
          await sendTextMessage(channelId, profileId, orgId, text, undefined, undefined, {
            replyToMessageId: quoteReplyTarget.ids.id,
            clientMessageId: instantMessageId,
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
            mentions?.length || instantMessageId
              ? { mentions, clientMessageId: instantMessageId }
              : undefined,
          );
        }
      } catch (error) {
        if (threadReplyTarget) threadReplyFailed(threadReplyTarget.ids.id);
        instant?.rollback();
        reportMobileObservedError({
          error,
          source: 'mobile.messages.dm.send_text',
          message: 'Failed to send DM',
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
      // Tier 2: user just sent a message — they expect a reply, high intent for push.
      void handlePushNotificationMoment();
    },
    [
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
          { clientMessageId: pending.clientMessageId, mentions: pending.mentions },
        );
        if (pending.threadParentId) {
          setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
          threadReplySent(pending.threadParentId);
        }
        // Main-list rows hand off to the confirmed message (usePendingMessageHandoff).
        void refetch();
      } catch (error) {
        if (pending.threadParentId) threadReplyFailed(pending.threadParentId);
        reportMobileObservedError({
          error,
          source: 'mobile.messages.dm.retry_text',
          message: 'Failed to retry DM send',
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

  const handleSendAttachment = useCallback(
    async (
      attachments: AttachmentPayload[],
      caption?: string,
      clientMessageId?: string,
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
            clientMessageId,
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
              clientMessageId,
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
            );
          }
        }

        setPendingUploads((prev) => prev.filter((upload) => upload.id !== pendingId));
      } catch {
        setPendingUploads((prev) =>
          prev.map((upload) =>
            upload.id === pendingId ? { ...upload, failed: true } : upload,
          ),
        );
      }
    },
    [channelId, profileId, orgId, senderName],
  );

  const handleRetryUpload = useCallback(
    async (pendingId: string) => {
      const pending = pendingUploads.find((upload) => upload.id === pendingId);
      if (!pending || !channelId || !profileId || !orgId) return;
      if (pending.type === 'text') {
        await handleRetryTextSend(pendingId);
        return;
      }

      setPendingUploads((prev) =>
        prev.map((upload) =>
          upload.id === pendingId ? { ...upload, failed: false } : upload,
        ),
      );

      try {
        // Reuse the SAME clientMessageId from the original attempt (when
        // send-reliability generated one) — the server's idempotency check
        // then returns the already-created message instead of a duplicate
        // if the earlier attempt actually succeeded server-side.
        const { clientMessageId } = pending;
        if (pending.type === 'audio') {
          const attachment = pending.attachments[0];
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
            pending.caption,
            undefined,
            undefined,
            clientMessageId,
          );
        } else {
          const uploaded = await Promise.all(
            pending.attachments.map(async (attachment) => {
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
              pending.caption,
              undefined,
              undefined,
              clientMessageId,
            );
          } else {
            await sendFilesMessage(
              channelId,
              profileId,
              orgId,
              uploaded,
              pending.caption,
              undefined,
              undefined,
              clientMessageId,
            );
          }
        }

        setPendingUploads((prev) => prev.filter((upload) => upload.id !== pendingId));
      } catch {
        setPendingUploads((prev) =>
          prev.map((upload) =>
            upload.id === pendingId ? { ...upload, failed: true } : upload,
          ),
        );
      }
    },
    [pendingUploads, channelId, profileId, orgId, handleRetryTextSend],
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

  // ── Reaction toggle ──
  const handleReactionToggle = useCallback(
    async (messageId: string, emoji: string) => {
      if (instantSend.isSending(messageId)) return;
      await toggleReaction(messageId, emoji);
    },
    [instantSend, toggleReaction],
  );

  const handleUnreadViewed = markChannelRead;
  if (!channelId) return null;

  const isOwnMessage = (msg: MessageVM) => msg.core.sender.ids.id === profileId;
  const emptyStateCopy = buildMobileChannelEmptyStateCopy({
    channelKind: 'dm',
    title: resolvedTopic,
  });

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: colors.pageBg }]}
      edges={['top']}
    >
      <ConversationHeader
        title={resolvedTopic}
        subtitle={headerSubtitle}
        localTimeLabel={headerLocalTime}
        localTimeIcon={headerLocalTimeContext?.icon ?? 'clock'}
        kind="dm"
        avatarSeed={resolvedAvatarSeed}
        avatarThemeKey={resolvedAvatarThemeKey}
        avatarUrl={resolvedAvatarUrl || undefined}
        avatarRole={resolvedAvatarRole}
        presenceStatus={headerPresenceStatus}
        secondaryAvatarSeed={
          resolvedIsSupervised && resolvedSupervisedChildName
            ? resolvedSupervisedChildName
            : undefined
        }
        secondaryAvatarRole={resolvedIsSupervised ? 'child' : undefined}
        isReadOnly={isReadOnly}
        loading={isLoadingDmMeta && !dmMeta}
        onBack={() => router.back()}
        onMore={() => setInfoVisible(true)}
      />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.pageBg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {isLoading ? (
          <ThemedMessageSkeleton />
        ) : (
          <ThemedMessageList
            messages={messages ?? []}
            channelId={channelId ?? ''}
            currentProfileId={profileId}
            currentAccountId={accountId}
            pendingUploads={visiblePendingUploads}
            onRetryUpload={handleRetryUpload}
            lastReadMessageId={channelReadState?.lastReadMessageId ?? null}
            lastReadAt={channelReadState?.lastReadAt ?? null}
            unreadCount={channelReadState?.unreadCount ?? 0}
            manuallyUnreadFromMessageId={
              channelReadState?.manuallyUnreadFromMessageId ?? null
            }
            onLoadMore={loadMore}
            loading={false}
            loadingOlder={isLoadingOlder}
            hasOlderMessages={hasOlderMessages}
            refreshing={isRefetching}
            onRefresh={refreshConversation}
            onMessageLongPress={
              isReadOnly && !canModerate && !canPin ? undefined : handleLongPress
            }
            onReactionToggle={isReadOnly || !canReact ? undefined : handleReactionToggle}
            onThreadOpen={isReadOnly || !canReply ? undefined : handleThreadOpen}
            onProfilePress={setProfileUser}
            isReadOnly={isReadOnly}
            onUnreadViewed={handleUnreadViewed}
            isScreenActive={isFocused}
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
          />
        )}
        <TypingIndicator typingUsers={typingUsers} />
        {showReviewNotice ? <ReviewNotice /> : null}
        {!isReadOnly && canPost ? (
          <MessageInput
            onSend={handleSend}
            onSendAttachment={handleSendAttachment}
            placeholder={`Message ${resolvedTopic}…`}
            uploading={pendingUploads.some((upload) => !upload.failed)}
            onTypingChange={broadcastTyping}
            onTypingStop={broadcastTypingStop}
            replyTo={threadReplyTarget}
            onCancelReply={() => setThreadReplyTarget(null)}
            orgId={orgId}
            channelId={channelId}
            profileId={profileId}
            enableScheduledSend={p2.enableScheduledSend}
            onScheduleSend={p2.scheduleSend}
            quoteReplyTo={quoteReplyTarget}
            onCancelQuoteReply={() => setQuoteReplyTarget(null)}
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
          />
        ) : (
          <ConversationClosedNote access={access} />
        )}
      </KeyboardAvoidingView>

      {/* Info sheet */}
      <ChannelInfoSheet
        visible={infoVisible}
        channelId={channelId ?? ''}
        title={resolvedTopic}
        subtitle={resolvedSubtitle}
        kind="dm"
        avatarSeed={resolvedAvatarSeed}
        avatarThemeKey={resolvedAvatarThemeKey}
        avatarRole={resolvedAvatarRole}
        dmPartner={infoPartnerProfile}
        dmSupervision={
          resolvedIsSupervised ? { childName: resolvedSupervisedChildName } : null
        }
        messages={messages ?? []}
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
        onAddPeople={
          canAddPeople
            ? () => {
                setInfoVisible(false);
                setAddPeopleVisible(true);
              }
            : undefined
        }
        onLeaveGroup={
          canLeaveGroup
            ? () => {
                setInfoVisible(false);
                confirmLeaveGroup();
              }
            : undefined
        }
      />

      {canAddPeople ? (
        <AddPeopleSheet
          visible={addPeopleVisible}
          onClose={() => setAddPeopleVisible(false)}
          colors={colors}
          loadOptions={loadGroupOptions}
          addPeople={handleAddPeople}
        />
      ) : null}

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
        isReadOnly={isReadOnly}
        onClose={() => setActionsVisible(false)}
        onReact={handleReactionToggle}
        onThread={handleThreadOpen}
        onDelete={handleDelete}
        canReact={canReact}
        canReply={canReply}
        enablePinning={p2.enablePinning && canPin}
        canModerate={canModerate}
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
        onEnable={handleNudgeEnable}
        onOpenSettings={handleNudgeOpenSettings}
        onDismiss={handleNudgeDismiss}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
});
