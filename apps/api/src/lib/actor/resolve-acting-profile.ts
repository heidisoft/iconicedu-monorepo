import {
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

export const INACTIVE_ACCOUNT_MESSAGE =
  'Your account is not active, so you can read but not take part. Contact the academy.';

export type ActingProfile = {
  id: string;
  org_id: string;
  account_id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  avatar_seed: string | null;
  kind: string | null;
};

/**
 * The caller's own account in the organization, refused unless it is active: a
 * suspended person can take no action in a conversation. The service role skips
 * row-level security, so every write has to ask.
 */
export async function requireActiveAccount(
  supabase: SupabaseServiceClient,
  authUserId: string,
  orgId: string,
): Promise<{ id: string }> {
  const { data: account, error } = await supabase
    .from('accounts')
    .select('id, org_id, status')
    .eq('auth_user_id', authUserId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; org_id: string; status: string }>();
  if (error) throw new InternalServerErrorException(error.message);
  if (!account) throw new ForbiddenException('Account not found');
  if (account.status !== 'active') throw new ForbiddenException(INACTIVE_ACCOUNT_MESSAGE);
  return { id: account.id };
}

/**
 * The profile the caller acts as: their own, or a linked child's. Only the caller's
 * account has to be active, so a guardian can act for a child who is still invited.
 */
export async function resolveActingProfile(input: {
  supabase: SupabaseServiceClient;
  authUserId: string;
  orgId: string;
  profileId: string;
}): Promise<{ accountId: string; profile: ActingProfile }> {
  const { supabase, orgId } = input;
  const account = await requireActiveAccount(supabase, input.authUserId, orgId);

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select(
      'id, org_id, account_id, display_name, first_name, last_name, avatar_url, avatar_seed, kind',
    )
    .eq('id', input.profileId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<ActingProfile>();
  if (profileError) throw new InternalServerErrorException(profileError.message);
  if (!profile) throw new NotFoundException('Profile not found');
  if (profile.account_id === account.id) return { accountId: account.id, profile };

  const { data: familyLink, error: familyLinkError } = await supabase
    .from('family_links')
    .select('id')
    .eq('org_id', orgId)
    .eq('guardian_account_id', account.id)
    .eq('child_account_id', profile.account_id)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();
  if (familyLinkError) throw new InternalServerErrorException(familyLinkError.message);
  if (!familyLink) {
    throw new ForbiddenException('Sender profile is not available to this account');
  }
  return { accountId: account.id, profile };
}
