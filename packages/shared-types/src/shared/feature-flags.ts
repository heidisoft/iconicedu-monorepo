export const platformFeatureFlagKeys = {
  enableParentReferrals: 'enable-parent-referrals',
  enableClassroomWhiteboard: 'classroom-whiteboard',
  enableClassroomMeetingSettings: 'classroom-meeting-settings',
  enableMobileOnboardingAddressSearch: 'enable-mobile-onboarding-address-search',
  enableMobileGoogleSignIn: 'enable-mobile-google-sign-in',
  enableMobileAppleSignIn: 'enable-mobile-apple-sign-in',
  enableMessagePinning: 'enable-message-pinning',
  enableMessageSearch: 'enable-message-search',
  enableScheduledSend: 'enable-scheduled-send',
  enableMessageMarkUnread: 'enable-message-mark-unread',
  enableMessageReplyReference: 'enable-message-reply-reference',
  enableMobileLinkPreviews: 'enable-mobile-link-previews',
  enableNotificationConversationControls: 'enable-notification-conversation-controls',
  enableMessageListFormatting: 'enable-message-list-formatting',
  enableMobileMessageComposerParity: 'enable-mobile-message-composer-parity',
  enableMessageSendReliability: 'enable-message-send-reliability',
  enableChannelCommunications: 'enable-channel-communications',
  enableMobileCompletedSessionsList: 'enable-mobile-completed-sessions-list',
  enableSessionCompletionReports: 'enable-session-completion-reports',
  enableThreadReplyFocus: 'enable-thread-reply-focus',
  enableMobileClassroomHeroHeader: 'enable-mobile-classroom-hero-header',
  enableMobileInstantSend: 'enable-mobile-instant-send',
  mobileMinAppVersion: 'mobile-min-app-version',
} as const;

export type PlatformFeatureFlagKey =
  (typeof platformFeatureFlagKeys)[keyof typeof platformFeatureFlagKeys];
