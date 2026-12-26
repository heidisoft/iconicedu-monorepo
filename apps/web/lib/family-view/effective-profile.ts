import type { AccountRow, MyFamilyViewVM, ProfileRow } from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';

import { getAccountByAuthUserIdInOrg } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import {
  clearFamilyViewCookie,
  getFamilyViewCookieSelection,
} from '@iconicedu/web/lib/family-view/context';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

export type FamilySwitchOption = {
  profileId: string;
  kind: 'guardian' | 'child';
  label: string;
  displayName?: string | null;
  isParentOption?: boolean;
};

export type EffectiveProfileResolution = {
  account: AccountRow;
  effectiveProfile: ProfileRow;
  activeProfile: ProfileRow;
  guardianProfile: ProfileRow | null;
  linkedChildProfiles: ProfileRow[];
  familySwitchOptions: FamilySwitchOption[];
  isViewingAsChild: boolean;
  viewingAsProfileId: string | null;
};

function toSwitchLabel(kind: 'guardian' | 'child'): string {
  return kind === 'guardian' ? 'Parent' : 'Student';
}

export async function resolveEffectiveProfileForAccountInOrg(
  supabase: SupabaseClient,
  input: {
    /** One of the signed-in person's own accounts; apps/api returns it in full. */
    account: Pick<AccountRow, 'id'>;
    authUserId?: string;
  },
): Promise<EffectiveProfileResolution> {
  // apps/api reads the profiles with the person's session and repairs a stale
  // active profile (ADR-038 phase 4d); the family-view cookie stays here.
  const view = await createApiClient(supabase).post<MyFamilyViewVM>(
    `/accounts/${input.account.id}/family-view`,
    {},
  );
  const account = view.account;
  const activeProfile = view.activeProfile;
  const guardianProfile = view.guardianProfile;

  if (!guardianProfile) {
    return {
      account,
      effectiveProfile: activeProfile,
      activeProfile,
      guardianProfile: null,
      linkedChildProfiles: [],
      familySwitchOptions: [],
      isViewingAsChild: false,
      viewingAsProfileId: null,
    };
  }

  const linkedChildProfiles = view.linkedChildProfiles;
  const linkedChildById = new Map(
    linkedChildProfiles.map((profile) => [profile.id, profile]),
  );

  const familySelection = await getFamilyViewCookieSelection();
  const hasCookieSelection = Boolean(familySelection);

  const selectedChildProfile =
    familySelection &&
    familySelection.orgId === account.org_id &&
    familySelection.guardianAccountId === guardianProfile.account_id
      ? (linkedChildById.get(familySelection.childProfileId) ?? null)
      : null;

  let effectiveProfile = activeProfile;
  let isViewingAsChild = false;
  let viewingAsProfileId: string | null = null;

  if (selectedChildProfile) {
    effectiveProfile = selectedChildProfile;
    isViewingAsChild = true;
    viewingAsProfileId = selectedChildProfile.id;
  } else if (hasCookieSelection) {
    await clearFamilyViewCookie();
  }

  const familySwitchOptions: FamilySwitchOption[] = [
    {
      profileId: guardianProfile.id,
      kind: 'guardian',
      label: toSwitchLabel('guardian'),
      displayName: guardianProfile.display_name ?? null,
      isParentOption: true,
    },
    ...linkedChildProfiles.map((profile) => ({
      profileId: profile.id,
      kind: 'child' as const,
      label: toSwitchLabel('child'),
      displayName: profile.display_name ?? null,
      isParentOption: false,
    })),
  ];

  return {
    account,
    effectiveProfile,
    activeProfile,
    guardianProfile,
    linkedChildProfiles,
    familySwitchOptions,
    isViewingAsChild,
    viewingAsProfileId,
  };
}

export async function resolveEffectiveProfileForAuthUserInOrg(
  supabase: SupabaseClient,
  input: {
    authUserId: string;
    orgId: string;
  },
): Promise<EffectiveProfileResolution> {
  const accountResponse = await getAccountByAuthUserIdInOrg(
    supabase,
    input.authUserId,
    input.orgId,
  );
  if (!accountResponse.data) {
    throw new Error('Account not found for organization.');
  }
  return resolveEffectiveProfileForAccountInOrg(supabase, {
    account: accountResponse.data,
    authUserId: input.authUserId,
  });
}
