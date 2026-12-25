import { flag, getProviderData as getCodeProviderData } from 'flags/next';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { posthogFlagConfig } from '@iconicedu/web/lib/flags/posthog-config';

function resolveDistinctId(profileId?: string | null) {
  const resolved = profileId?.trim();
  if (resolved) {
    return resolved;
  }
  return 'anonymous';
}

async function evaluateWebBooleanFlag(input: {
  flagKey: string;
  profileId?: string | null;
}) {
  const { evaluatePosthogBooleanFlag } =
    await import('@iconicedu/web/lib/flags/posthog-flags');
  return evaluatePosthogBooleanFlag({
    flagKey: input.flagKey,
    distinctId: resolveDistinctId(input.profileId),
  });
}

export const enableChannelCommunications = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableChannelCommunications,
  description:
    'Enables channel-level communication features that are still behind rollout control.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableChannelCommunications,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageTypeComposer = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageTypeComposer,
  description: 'Shows the + create message type composer action in message inputs.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageTypeComposer,
      profileId: entities?.profileId,
    });
  },
});

export const enableMobileGoogleSignIn = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMobileGoogleSignIn,
  description: 'Shows the Continue with Google option on the mobile login screen.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMobileGoogleSignIn,
      profileId: entities?.profileId,
    });
  },
});

export const enableMobileAppleSignIn = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMobileAppleSignIn,
  description: 'Shows the Continue with Apple option on the mobile login screen.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMobileAppleSignIn,
      profileId: entities?.profileId,
    });
  },
});

export const enableAssessments = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableAssessments,
  description:
    'Enables the assessment platform (item bank, tests, deliveries, adaptive engine, reports).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableAssessments,
      profileId: entities?.profileId,
    });
  },
});

export const enableAiRefine = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableAiRefine,
  description:
    'Shows the "Refine with AI" composer action, which rewrites a draft with the organization\'s AI provider before sending.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableAiRefine,
      profileId: entities?.profileId,
    });
  },
});

export const enableAiSuggestedReplies = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableAiSuggestedReplies,
  description:
    'Shows AI-generated suggested reply chips above the composer; suggestions are never auto-sent.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableAiSuggestedReplies,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessagePinning = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessagePinning,
  description: 'Allows staff and educators to pin messages within a channel.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessagePinning,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageMarkUnread = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageMarkUnread,
  description: 'Shows the "Mark unread" message action and enables the mark-unread API.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageMarkUnread,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageSearch = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageSearch,
  description: 'Shows the in-channel message search entry point.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageSearch,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageReplyReference = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageReplyReference,
  description:
    'Enables quoting a specific message as an inline reply reference from the composer.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageReplyReference,
      profileId: entities?.profileId,
    });
  },
});

export const enableConversationAudit = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableConversationAudit,
  description:
    'Shows the staff screen for auditing direct messages, and tells people their direct messages can be reviewed.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableConversationAudit,
      profileId: entities?.profileId,
    });
  },
});

export const enableGroupMessages = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableGroupMessages,
  description:
    'Lets people start a group from a direct or group message. Groups that exist stay open, and people can leave them, when it is off.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableGroupMessages,
      profileId: entities?.profileId,
    });
  },
});

export const enableAnnouncementTools = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableAnnouncementTools,
  description:
    'Urgent announcements, “I’ve read this” confirmations and a Contact support link in announcement channels. Posts already made keep working when it is off.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableAnnouncementTools,
      profileId: entities?.profileId,
    });
  },
});

export const enableChannelDirectory = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableChannelDirectory,
  description:
    'Browse channels: open channels people can find, join and leave. Joining and leaving from a channel keep working when it is off.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableChannelDirectory,
      profileId: entities?.profileId,
    });
  },
});

export const enableSupportQueue = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableSupportQueue,
  description:
    'Support queue: staff assign, categorize and resolve support requests, and requesters see My requests. Requests are tracked when it is off.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableSupportQueue,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageReports = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageReports,
  description:
    'Report message in every conversation. The moderation queue opens for the people who handle reports.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageReports,
      profileId: entities?.profileId,
    });
  },
});

export const enableCommunityChannels = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableCommunityChannels,
  description:
    'Community channels for adults: rules to agree to, first posts checked by a moderator, blocking, and answers published with each author’s permission. The API checks it too.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableCommunityChannels,
      profileId: entities?.profileId,
    });
  },
});

export const enableDedicatedStaff = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableDedicatedStaff,
  description:
    'Dedicated staff: a lead and a team for each family and classroom. The API checks it too.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableDedicatedStaff,
      profileId: entities?.profileId,
    });
  },
});

export const enableActivityHistory = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableActivityHistory,
  description:
    'The audit log for everyone (ADR-031): a History tab on people and classrooms, and Your activity in settings.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableActivityHistory,
      profileId: entities?.profileId,
    });
  },
});

export const enableThreadReplyFocus = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableThreadReplyFocus,
  description:
    'Opens threads with new replies, tags the new replies, and focuses the reply a notification links to.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableThreadReplyFocus,
      profileId: entities?.profileId,
    });
  },
});

export const enableScheduledSend = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableScheduledSend,
  description: 'Allows composing messages to send at a future scheduled time.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableScheduledSend,
      profileId: entities?.profileId,
    });
  },
});

export const enableNotificationConversationControls = flag<
  boolean,
  { profileId?: string | null }
>({
  key: platformFeatureFlagKeys.enableNotificationConversationControls,
  description:
    'Shows per-conversation notification mode controls (normal/mentions-only/mute) in channel info.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableNotificationConversationControls,
      profileId: entities?.profileId,
    });
  },
});

export const enableMobileMessageComposerParity = flag<
  boolean,
  { profileId?: string | null }
>({
  key: platformFeatureFlagKeys.enableMobileMessageComposerParity,
  description:
    'Enables authoring person mentions and bold/italic formatting from the mobile composer.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMobileMessageComposerParity,
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageSendReliability = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableMessageSendReliability,
  description:
    'Enables idempotent send retries and attachment upload recovery for failed sends on web and mobile.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMessageSendReliability,
      profileId: entities?.profileId,
    });
  },
});

export const enableClassroomMeetingSettings = flag<
  boolean,
  { profileId?: string | null }
>({
  key: platformFeatureFlagKeys.enableClassroomMeetingSettings,
  description:
    'Enables configurable Classroom recording, collaboration, admission modes and co-host controls.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableClassroomMeetingSettings,
      profileId: entities?.profileId,
    });
  },
});

export const enableClassroomWhiteboard = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableClassroomWhiteboard,
  description:
    'Uses the application collaborative whiteboard with Excalidraw by default.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableClassroomWhiteboard,
      profileId: entities?.profileId,
    });
  },
});

export const enableSessionCompletionReports = flag<
  boolean,
  { profileId?: string | null }
>({
  key: platformFeatureFlagKeys.enableSessionCompletionReports,
  description:
    'Shows participant reports of sessions wrongly marked complete on the admin completed-sessions page (and the Report action on mobile).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableSessionCompletionReports,
      profileId: entities?.profileId,
    });
  },
});

/** One switch for the whole deployment, so it is evaluated without a person. */
export const enableAdminJobStorage = flag<boolean>({
  key: platformFeatureFlagKeys.enableAdminJobStorage,
  description: 'Show workspace job record totals and estimated row storage.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide() {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableAdminJobStorage,
    });
  },
});

/** Per login, not per profile: a person has a profile in each of their workspaces. */
export const enableWorkspaceCreation = flag<boolean, { authUserId?: string | null }>({
  key: platformFeatureFlagKeys.enableWorkspaceCreation,
  description: 'Lets workspace owners create another workspace from the logo menu.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableWorkspaceCreation,
      profileId: entities?.authUserId,
    });
  },
});

export const enableTutorGifts = flag<boolean, { profileId?: string | null }>({
  key: platformFeatureFlagKeys.enableTutorGifts,
  description:
    'Lets families send tutors a card and a gift through the academy, and tutors write back (ADR-033). The API refuses new gifts and notes while it is off.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableTutorGifts,
      profileId: entities?.profileId,
    });
  },
});

/**
 * ADR-035: the card processing fee families pay. Decided per organization, as
 * the API does (`org:<id>`), so the settings page and the charge agree.
 */
export const enableFamilyCardFee = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enableFamilyCardFee,
  description:
    'Adds the academy’s card processing fee, with tax, to card payments families make, and shows the Card fees settings page (ADR-035). Off charges no fee.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    const orgId = entities?.orgId?.trim();
    if (!orgId) return false;
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableFamilyCardFee,
      profileId: `org:${orgId}`,
    });
  },
});

export const enableFamilyCurrencies = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enableFamilyCurrencies,
  description:
    'Bills each family in its own currency, chosen from the ones staff enable, and shows the Currencies settings page (ADR-035 phase 3). Off bills every family in the academy currency.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    const orgId = entities?.orgId?.trim();
    if (!orgId) return false;
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableFamilyCurrencies,
      profileId: `org:${orgId}`,
    });
  },
});

export const webFlags = {
  enableAdminJobStorage,
  enableClassroomWhiteboard,
  enableClassroomMeetingSettings,
  enableAiRefine,
  enableAiSuggestedReplies,
  enableAssessments,
  enableChannelCommunications,
  enableMessagePinning,
  enableMessageSearch,
  enableMessageTypeComposer,
  enableScheduledSend,
  enableMessageMarkUnread,
  enableMessageReplyReference,
  enableConversationAudit,
  enableGroupMessages,
  enableAnnouncementTools,
  enableChannelDirectory,
  enableSupportQueue,
  enableMessageReports,
  enableCommunityChannels,
  enableDedicatedStaff,
  enableActivityHistory,
  enableNotificationConversationControls,
  enableMobileAppleSignIn,
  enableMobileGoogleSignIn,
  enableMobileMessageComposerParity,
  enableMessageSendReliability,
  enableSessionCompletionReports,
  enableThreadReplyFocus,
  enableWorkspaceCreation,
  enableTutorGifts,
  enableFamilyCardFee,
  enableFamilyCurrencies,
} as const;

export type WebFlagKey = keyof typeof webFlags;

export function isVercelFlagsSdkConfigured() {
  const { apiKey, host } = posthogFlagConfig();
  return Boolean(apiKey && host);
}

export async function getFlagsProviderData() {
  return getCodeProviderData(webFlags);
}

export const enableParentReferrals = flag<boolean>({
  key: platformFeatureFlagKeys.enableParentReferrals,
  description:
    'Enables parent referral sharing, landing pages and onboarding attribution.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide() {
    return evaluateWebBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableParentReferrals,
    });
  },
});
