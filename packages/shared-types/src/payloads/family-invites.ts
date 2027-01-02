/** Family/org/role are resolved by the API from the authenticated guardian. */
export type CreateFamilyChildInviteInput = {
  invitedEmail: string;
  targetProfileId?: string;
};

/**
 * A guardian's invite from the web family settings. A child invite goes the
 * same way as `CreateFamilyChildInviteInput`; a guardian invite asks a
 * co-guardian to join the family.
 */
export type SendFamilyInviteInput = {
  orgId: string;
  invitedRole: 'child' | 'guardian';
  invitedEmail: string;
  invitedPhoneE164?: string | null;
  /** An existing child's account, when giving that child sign-in details. */
  targetAccountId?: string;
};
