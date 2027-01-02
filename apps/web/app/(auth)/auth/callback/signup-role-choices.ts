import type { RoleSelection } from '@iconicedu/web/app/(auth)/auth/callback/role-onboarding-modal';

/** `GET /onboarding/signup-options`: what the organization's sign-up rules allow. */
export type SignupOptions = {
  roles: Array<'parent' | 'educator' | 'staff'>;
  parentsNeedApproval: boolean;
  parentsByInvitation: boolean;
};

/**
 * The roles the picker offers. Students always join with a class code; parents
 * invited by another family may join while parent sign-up is invite-only.
 */
export function signupRoleChoices(
  options: SignupOptions | null,
  { hasParentInvitation }: { hasParentInvitation: boolean },
): { availableRoles?: RoleSelection[]; parentsNeedApproval?: boolean } {
  if (!options) return {};
  const parent =
    options.roles.includes('parent') ||
    (hasParentInvitation && options.parentsByInvitation);
  return {
    availableRoles: [
      ...(parent ? (['parent'] as const) : []),
      'student',
      ...(options.roles.includes('educator') ? (['educator'] as const) : []),
    ],
    // An invited parent joins straight away even when other families wait.
    parentsNeedApproval: options.parentsNeedApproval && !hasParentInvitation,
  };
}
