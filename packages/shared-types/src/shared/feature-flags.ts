/**
 * ADR-034: the one catalogue of feature flag keys for web, mobile and the API.
 * Every flag is decided in PostHog; add a key here before reading it anywhere.
 */
export const platformFeatureFlagKeys = {
  enableParentReferrals: 'enable-parent-referrals',
  enableClassroomWhiteboard: 'classroom-whiteboard',
  enableClassroomMeetingSettings: 'classroom-meeting-settings',
  enableMobileOnboardingAddressSearch: 'enable-mobile-onboarding-address-search',
  enableMobileGoogleSignIn: 'enable-mobile-google-sign-in',
  enableMobileAppleSignIn: 'enable-mobile-apple-sign-in',
  enableAiRefine: 'enable-ai-refine',
  enableAiSuggestedReplies: 'enable-ai-suggested-replies',
  enableMessagePinning: 'enable-message-pinning',
  enableMessageSearch: 'enable-message-search',
  enableScheduledSend: 'enable-scheduled-send',
  enableMessageMarkUnread: 'enable-message-mark-unread',
  enableMessageReplyReference: 'enable-message-reply-reference',
  enableConversationAudit: 'enable-conversation-audit',
  enableGroupMessages: 'enable-group-messages',
  enableAnnouncementTools: 'enable-announcement-tools',
  enableChannelDirectory: 'enable-channel-directory',
  enableSupportQueue: 'enable-support-queue',
  enableMessageReports: 'enable-message-reports',
  enableCommunityChannels: 'enable-community-channels',
  enableDedicatedStaff: 'enable-dedicated-staff',
  enableTeamPermissions: 'enable-team-permissions',
  enableActivityHistory: 'enable-activity-history',
  enableMobileLinkPreviews: 'enable-mobile-link-previews',
  enableNotificationConversationControls: 'enable-notification-conversation-controls',
  enableMobileMessageComposerParity: 'enable-mobile-message-composer-parity',
  enableMessageSendReliability: 'enable-message-send-reliability',
  enableChannelCommunications: 'enable-channel-communications',
  enableMobileCompletedSessionsList: 'enable-mobile-completed-sessions-list',
  enableSessionCompletionReports: 'enable-session-completion-reports',
  enableThreadReplyFocus: 'enable-thread-reply-focus',
  enableMobileClassroomHeroHeader: 'enable-mobile-classroom-hero-header',
  enableMobileInstantSend: 'enable-mobile-instant-send',
  enableMobileAppTour: 'enable-mobile-app-tour',
  enableWorkspaceCreation: 'enable-workspace-creation',
  enableTutorGifts: 'enable-tutor-gifts',
  enableMessageTypeComposer: 'enable-message-type-composer',
  enableAssessments: 'assessments-enabled',
  enableAdminJobStorage: 'admin-job-storage',
  mobileMinAppVersion: 'mobile-min-app-version',
} as const;

export type PlatformFeatureFlagKey =
  (typeof platformFeatureFlagKeys)[keyof typeof platformFeatureFlagKeys];
