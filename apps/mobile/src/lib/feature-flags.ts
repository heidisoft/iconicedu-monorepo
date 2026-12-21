import { platformFeatureFlagKeys } from '@iconicedu/shared-types';

export const mobileFeatureFlagKeys = platformFeatureFlagKeys;

export type MobileFeatureFlagKey =
  (typeof mobileFeatureFlagKeys)[keyof typeof mobileFeatureFlagKeys];

export function parseBooleanFeatureFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value !== 'string') return false;

  const normalized = value.trim().toLowerCase();
  if (
    !normalized ||
    normalized === '0' ||
    normalized === 'false' ||
    normalized === 'off'
  ) {
    return false;
  }
  return true;
}

export function getLocalMobileFeatureFlagFallback(key: MobileFeatureFlagKey): boolean {
  if (key === mobileFeatureFlagKeys.enableMobileOnboardingAddressSearch) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_MOBILE_ONBOARDING_ADDRESS_SEARCH,
    );
  }

  if (key === mobileFeatureFlagKeys.enableMobileGoogleSignIn) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MOBILE_GOOGLE_SIGN_IN);
  }

  if (key === mobileFeatureFlagKeys.enableMobileAppleSignIn) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MOBILE_APPLE_SIGN_IN);
  }

  if (key === mobileFeatureFlagKeys.enableMessagePinning) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MESSAGE_PINNING);
  }

  if (key === mobileFeatureFlagKeys.enableMessageSearch) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MESSAGE_SEARCH);
  }

  if (key === mobileFeatureFlagKeys.enableScheduledSend) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_SCHEDULED_SEND);
  }

  if (key === mobileFeatureFlagKeys.enableMessageMarkUnread) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MESSAGE_MARK_UNREAD);
  }

  if (key === mobileFeatureFlagKeys.enableMessageReplyReference) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_MESSAGE_REPLY_REFERENCE,
    );
  }

  if (key === mobileFeatureFlagKeys.enableConversationAudit) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_CONVERSATION_AUDIT);
  }

  if (key === mobileFeatureFlagKeys.enableGroupMessages) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_GROUP_MESSAGES);
  }

  if (key === mobileFeatureFlagKeys.enableAnnouncementTools) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_ANNOUNCEMENT_TOOLS);
  }

  if (key === mobileFeatureFlagKeys.enableChannelDirectory) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_CHANNEL_DIRECTORY);
  }

  if (key === mobileFeatureFlagKeys.enableSupportQueue) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_SUPPORT_QUEUE);
  }

  if (key === mobileFeatureFlagKeys.enableMessageReports) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MESSAGE_REPORTS);
  }

  if (key === mobileFeatureFlagKeys.enableCommunityChannels) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_COMMUNITY_CHANNELS);
  }

  if (key === mobileFeatureFlagKeys.enableDedicatedStaff) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_DEDICATED_STAFF);
  }

  if (key === mobileFeatureFlagKeys.enableMobileLinkPreviews) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_MOBILE_LINK_PREVIEWS);
  }

  if (key === mobileFeatureFlagKeys.enableNotificationConversationControls) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_NOTIFICATION_CONVERSATION_CONTROLS,
    );
  }

  if (key === mobileFeatureFlagKeys.enableMobileMessageComposerParity) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_MOBILE_MESSAGE_COMPOSER_PARITY,
    );
  }

  if (key === mobileFeatureFlagKeys.enableMessageSendReliability) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_MESSAGE_SEND_RELIABILITY,
    );
  }

  if (key === mobileFeatureFlagKeys.enableChannelCommunications) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_CHANNEL_COMMUNICATIONS);
  }

  if (key === mobileFeatureFlagKeys.enableSessionCompletionReports) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_SESSION_COMPLETION_REPORTS,
    );
  }

  if (key === mobileFeatureFlagKeys.enableMobileCompletedSessionsList) {
    return parseBooleanFeatureFlag(
      process.env.EXPO_PUBLIC_ENABLE_MOBILE_COMPLETED_SESSIONS_LIST,
    );
  }

  if (key === mobileFeatureFlagKeys.enableThreadReplyFocus) {
    return parseBooleanFeatureFlag(process.env.EXPO_PUBLIC_ENABLE_THREAD_REPLY_FOCUS);
  }

  return false;
}
