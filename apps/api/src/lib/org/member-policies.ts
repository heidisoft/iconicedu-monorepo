import { InternalServerErrorException } from '@nestjs/common';
import {
  normalizeOrgMemberPolicies,
  type OrgMemberPolicies,
} from '@iconicedu/shared-types';
import type { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

/**
 * An organization's member rules (packages/shared-types org-member-policies.ts).
 * With no row, or a key missing from it, a rule has its default, which is the
 * behaviour from before the rules existed.
 */
export async function loadOrgMemberPolicies(
  supabase: ServiceClient,
  orgId: string,
): Promise<OrgMemberPolicies & { updatedAt: string | null }> {
  const { data, error } = await supabase
    .from('org_member_policies')
    .select('policies, updated_at')
    .eq('org_id', orgId)
    .maybeSingle<{ policies: unknown; updated_at: string | null }>();
  if (error) throw new InternalServerErrorException('Could not load organization rules');
  return {
    ...normalizeOrgMemberPolicies(data?.policies),
    updatedAt: data?.updated_at ?? null,
  };
}

export type SelfSignupRole = 'parent' | 'educator' | 'staff';

export type SelfSignupDecision =
  | { allowed: true; roleStatus: 'active' | 'pending' }
  | { allowed: false; message: string };

/**
 * Whether someone may sign up as `role` themselves, and whether they start active or
 * wait for approval. People an admin invited never come here: the invitation already
 * gives them their role. A parent invitation from another family (a referral code)
 * counts as an invitation for parents.
 */
export function decideSelfSignup(
  signup: OrgMemberPolicies['signup'],
  role: SelfSignupRole,
  context: { hasParentInvitation: boolean; staffAccessGranted: boolean },
): SelfSignupDecision {
  const inviteOnly = (who: string) => ({
    allowed: false as const,
    message: `This organization only adds ${who} by invitation. Ask them to invite you.`,
  });
  if (role === 'parent') {
    switch (signup.parents) {
      case 'open':
        return { allowed: true, roleStatus: 'active' };
      case 'approval':
        return {
          allowed: true,
          roleStatus: context.hasParentInvitation ? 'active' : 'pending',
        };
      case 'invite_only':
        return context.hasParentInvitation
          ? { allowed: true, roleStatus: 'active' }
          : inviteOnly('parents');
      case 'closed':
        return {
          allowed: false,
          message: 'This organization is not taking new families right now.',
        };
    }
  }
  if (role === 'educator') {
    return signup.tutors === 'approval'
      ? { allowed: true, roleStatus: 'pending' }
      : signup.tutors === 'invite_only'
        ? inviteOnly('tutors')
        : { allowed: false, message: 'This organization is not taking new tutors.' };
  }
  if (signup.staff === 'invite_only') return inviteOnly('staff');
  return context.staffAccessGranted
    ? { allowed: true, roleStatus: 'active' }
    : {
        allowed: false,
        message: 'Staff access is restricted. Contact support if you need access.',
      };
}
