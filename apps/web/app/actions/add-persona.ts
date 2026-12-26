'use server';

import { revalidatePath } from 'next/cache';
import type { UserProfileVM } from '@iconicedu/shared-types';

import { requireAuthedUser } from '@iconicedu/web/lib/auth/requireAuthedUser';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { getAccountByAuthUserIdInOrg } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';

type AddPersonaInput = {
  orgId: string;
  orgSlug: string;
  kind: UserProfileVM['kind'];
};

/** apps/api checks the person's role and creates the profile (ADR-038 phase 4e). */
export async function addPersonaAction(input: AddPersonaInput) {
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
    result = await createApiClient(supabase).post(`/accounts/${account.id}/personas`, {
      kind: input.kind,
    });
  } catch (error) {
    throw new Error(
      error instanceof ApiHttpError ? error.message : 'Unable to create persona profile.',
    );
  }

  revalidatePath(`/${input.orgSlug}`);
  return result;
}
