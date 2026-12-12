import { flag, getProviderData as getCodeProviderData } from 'flags/next';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';

function resolveDistinctId(profileId?: string | null) {
  const resolved = profileId?.trim();
  if (resolved) {
    return resolved;
  }
  return 'anonymous';
}

function isEnvFlagEnabled(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'on';
}

function isProductionDeployment() {
  return (
    (process.env.VERCEL_ENV ?? process.env.NEXT_PUBLIC_VERCEL_ENV ?? '')
      .trim()
      .toLowerCase() === 'production'
  );
}

// Local-only escape hatch so developers can exercise the feature without
// PostHog targeting. Ignored on production deployments.
function isChannelCommunicationsForcedOn() {
  return (
    !isProductionDeployment() &&
    isEnvFlagEnabled(process.env.ENABLE_CHANNEL_COMMUNICATIONS)
  );
}

/**
 * Flags the API also gates by organization (booking and billing) are evaluated
 * with the API's identity, `org:<orgId>` and the `org_id` person property, so
 * the web and the API agree for every member of the organization.
 */
async function evaluateOrgBooleanFlag(input: { flagKey: string; orgId?: string | null }) {
  const orgId = input.orgId?.trim();
  if (!orgId) return false;
  const { evaluatePosthogBooleanFlag } =
    await import('@iconicedu/web/lib/flags/posthog-flags');
  return evaluatePosthogBooleanFlag({
    flagKey: input.flagKey,
    distinctId: `org:${orgId}`,
    personProperties: { org_id: orgId },
  });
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
    if (isChannelCommunicationsForcedOn()) return true;
    return evaluateWebBooleanFlag({
      flagKey: 'enable-channel-communications',
      profileId: entities?.profileId,
    });
  },
});

export const enableMessageTypeComposer = flag<boolean, { profileId?: string | null }>({
  key: 'enable-message-type-composer',
  description: 'Shows the + create message type composer action in message inputs.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: 'enable-message-type-composer',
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
  key: 'assessments-enabled',
  description:
    'Enables the assessment platform (item bank, tests, deliveries, adaptive engine, reports).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateWebBooleanFlag({
      flagKey: 'assessments-enabled',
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

export const enableAdminJobStorage = flag<boolean>({
  key: 'admin-job-storage',
  description: 'Show workspace job record totals and estimated row storage.',
  defaultValue: false,
  decide: () => isEnvFlagEnabled(process.env.ENABLE_ADMIN_JOB_STORAGE),
});

export const enablePaymentProviders = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enablePaymentProviders,
  description:
    'Billing staff connect Stripe and set up manual payments for their organization (ADR-008).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateOrgBooleanFlag({
      flagKey: platformFeatureFlagKeys.enablePaymentProviders,
      orgId: entities?.orgId,
    });
  },
});

export const enableStripeTax = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enableStripeTax,
  description:
    'Billing staff take the tax rate from Stripe Tax on their connected account instead of entering it (ADR-009).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateOrgBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableStripeTax,
      orgId: entities?.orgId,
    });
  },
});

export const enableTutoringBooking = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enableTutoringBooking,
  description:
    'Families book tutoring, pay for lessons and manage billing (top-ups, bills, saved card and autopay).',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateOrgBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableTutoringBooking,
      orgId: entities?.orgId,
    });
  },
});

export const enableMemberPolicies = flag<boolean, { orgId?: string | null }>({
  key: platformFeatureFlagKeys.enableMemberPolicies,
  description:
    'Admins set who may sign up and who may message whom, and see the organization audit log.',
  options: [
    { label: 'Off', value: false },
    { label: 'On', value: true },
  ],
  defaultValue: false,
  async decide({ entities }) {
    return evaluateOrgBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableMemberPolicies,
      orgId: entities?.orgId,
    });
  },
});

export const webFlags = {
  enableAdminJobStorage,
  enablePaymentProviders,
  enableMemberPolicies,
  enableStripeTax,
  enableTutoringBooking,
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
  enableNotificationConversationControls,
  enableMobileAppleSignIn,
  enableMobileGoogleSignIn,
  enableMobileMessageComposerParity,
  enableMessageSendReliability,
  enableSessionCompletionReports,
  enableThreadReplyFocus,
} as const;

export type WebFlagKey = keyof typeof webFlags;

export function isVercelFlagsSdkConfigured() {
  const posthogKey =
    (process.env.NODE_ENV !== 'production'
      ? process.env.POSTHOG_FLAGS_KEY?.trim() || undefined
      : undefined) ??
    process.env.POSTHOG_KEY?.trim() ??
    process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim() ??
    '';
  const posthogHost =
    (process.env.NODE_ENV !== 'production'
      ? process.env.POSTHOG_FLAGS_HOST?.trim() || undefined
      : undefined) ??
    process.env.POSTHOG_HOST?.trim() ??
    process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() ??
    '';
  return posthogKey.length > 0 && posthogHost.length > 0;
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
