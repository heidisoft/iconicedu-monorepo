import { cache } from 'react';
import { resolveOrgDashboardPath } from '@iconicedu/web/lib/org/resolve-dashboard-path';
import type {
  AccountRow,
  FamilyLinkInviteRow,
  ProfileRow,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { requireAuthedUser } from '@iconicedu/web/lib/auth/requireAuthedUser';
import { buildUserProfileById } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import {
  resolveEffectiveProfileForAccountInOrg,
  type EffectiveProfileResolution,
} from '@iconicedu/web/lib/family-view/effective-profile';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { notFound, redirect } from 'next/navigation';

// Request-scoped: every `[orgSlug]` layout and page resolves auth/account context via
// this function. Wrapping it in React's `cache()` means the first caller in a given
// request does the work (auth lookup, org lookup, account upsert, dashboard path) and
// every other caller in the same request tree — the layout, the home page, any nested
// page — gets the memoized result instead of repeating the same round trips.
export const getDashboardAccountContext = cache(async (orgSlug: string) => {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const requestedOrg = await buildOrgBySlug(supabase, orgSlug);

  if (!requestedOrg) {
    notFound();
  }

  // apps/api finds, links or makes the account (ADR-038 phase 4a).
  const { account, invite } = await createApiClient(supabase).post<{
    account: AccountRow;
    invite: FamilyLinkInviteRow | null;
  }>('/accounts/enter', { orgId: requestedOrg.id });

  if (account.org_id !== requestedOrg.id) {
    const destination = await resolveOrgDashboardPath(supabase, account.org_id);
    redirect(destination);
  }

  const dashboardPath = await resolveOrgDashboardPath(supabase, account.org_id);

  return {
    supabase,
    authUser,
    account,
    invite,
    dashboardPath,
  };
});

// Keyed by the primitive `accountId` so `layout.tsx` and `getDashboardProfileContext`
// collapse to one family-view call per request through `cache()`, as long as they share
// the `supabase` instance from `getDashboardAccountContext`. apps/api checks the account
// is the signed-in person's own (ADR-038 phase 4d).
export const getDashboardFamilyViewResolution = cache(
  async (
    supabase: SupabaseClient,
    accountId: string,
  ): Promise<EffectiveProfileResolution | null> =>
    resolveEffectiveProfileForAccountInOrg(supabase, { account: { id: accountId } }),
);

export const getDashboardProfileContext = cache(async function getDashboardProfileContext(
  supabase: SupabaseClient,
  accountId: string,
): Promise<{
  profileResponse: { data: ProfileRow | null; error: null };
  currentUserProfile: Awaited<ReturnType<typeof buildUserProfileById>> | null;
}> {
  const familyViewResolution = await getDashboardFamilyViewResolution(
    supabase,
    accountId,
  );

  const profileResponse: { data: ProfileRow | null; error: null } = {
    data: familyViewResolution?.effectiveProfile ?? null,
    error: null,
  };

  const currentUserProfile = profileResponse.data
    ? await buildUserProfileById(supabase, profileResponse.data.id)
    : null;

  return {
    profileResponse,
    currentUserProfile,
  };
});
