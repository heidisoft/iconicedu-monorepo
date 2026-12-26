export type ReleaseNotes = {
  id: string;
  title: string;
  items: string[];
  /**
   * Set when the release note describes AI-assist composer features
   * (refine / suggested replies) that are still gated per-profile by
   * `AiAssistService.getEligibility` (profile kind + PostHog rollout + the
   * org having AI configured at all — see org-ai-settings.service.ts).
   * `_layout.tsx` only shows a note with this set once the same
   * server-derived eligibility says at least one capability is enabled,
   * so nobody sees an announcement for a feature they don't have.
   */
  requiresAiAssistEligibility?: boolean;
};

export const currentReleaseNotes: ReleaseNotes = {
  id: '2026-12-tutoring-billing-and-support',
  title: "What's new in ICONIC Academy",
  items: [
    'Families can book weekly classes, pay, and see credit and receipts in Billing.',
    'Tutors can set classroom rates and follow their earnings.',
    'Ask support a question, privately if you need to, and see where it is.',
    'Report a message that worries you, and browse channels you can join.',
    'See who on our team looks after your family.',
  ],
};
