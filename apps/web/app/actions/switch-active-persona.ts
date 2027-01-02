'use server';

import { revalidatePath } from 'next/cache';
import type { UserProfileVM } from '@iconicedu/shared-types';

import { requireAuthedUser } from '@iconicedu/web/lib/auth/requireAuthedUser';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { getAccountByAuthUserIdInOrg } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';

type SwitchActivePersonaInput = {
  orgId: string;
  orgSlug: string;
  profileId?: string;
  kind?: UserProfileVM['kind'];
};

/** apps/api checks the profile is the person's and their role allows it (ADR-038 phase 4e). */
export async function switchActivePersonaAction(input: SwitchActivePersonaInput) {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const { data: account } = await getAccountByAuthUserIdInOrg(
    supabase,
    authUser.id,
    input.orgId,
  );
  if (!account) {
    throw new Error('Account not found for organization.');
  }

  let result: { success: true; profileId: string; kind: UserProfileVM['kind'] };
  try {
    result = await createApiClient(supabase).put(
      `/accounts/${account.id}/active-profile`,
      input.profileId ? { profileId: input.profileId } : { kind: input.kind },
    );
  } catch (error) {
    throw new Error(
      error instanceof ApiHttpError ? error.message : 'Unable to switch persona.',
    );
  }

  revalidatePath(`/${input.orgSlug}`);
  return result;
}
