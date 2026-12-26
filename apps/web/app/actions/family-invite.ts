'use server';

import type { FamilyLinkInviteRole, FamilyLinkInviteVM } from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { requireParentActorContext } from '@iconicedu/web/lib/family-view/actor-context';

/** Only a signed-in guardian, not viewing as a child, manages family invites. */
async function resolveGuardianContext(): Promise<{
  supabase: SupabaseClient;
  orgId: string;
}> {
  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) {
    throw new Error('Unauthorized');
  }

  const actor = await requireParentActorContext(supabase);
  return { supabase, orgId: actor.account.org_id };
}

/** apps/api sends it: child invites through the hardened child-invite flow. */
export async function sendFamilyInviteAction(input: {
  invitedRole: FamilyLinkInviteRole;
  invitedEmail: string;
  invitedPhoneE164?: string | null;
  targetAccountId?: string;
}): Promise<FamilyLinkInviteVM> {
  const { supabase, orgId } = await resolveGuardianContext();
  return createApiClient(supabase).post<FamilyLinkInviteVM>('/family-invites', {
    orgId,
    invitedRole: input.invitedRole,
    invitedEmail: input.invitedEmail,
    invitedPhoneE164: input.invitedPhoneE164 ?? null,
    targetAccountId: input.targetAccountId,
  });
}

/** Cancels the guardian's own invite. It never deletes a sign-in identity. */
export async function revokeFamilyInviteAction(input: { inviteId: string }) {
  const { supabase, orgId } = await resolveGuardianContext();
  await createApiClient(supabase).delete(
    `/family-invites/${encodeURIComponent(input.inviteId)}?orgId=${encodeURIComponent(orgId)}`,
  );
}
