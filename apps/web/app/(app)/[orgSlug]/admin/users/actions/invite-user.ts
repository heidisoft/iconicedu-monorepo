'use server';

import type { AccountRow } from '@iconicedu/shared-types';
import { headers } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import {
  getAccountByAuthUserId,
  getAccountByEmail,
  insertInvitedAccount,
  updateAccountRoleState,
  updateAccountStatus,
} from '@iconicedu/web/lib/accounts/queries/accounts.query';
import {
  getProfileByAccountId,
  insertProfileForAccount,
  upsertProfileForAccount,
} from '@iconicedu/web/lib/profile/queries/profiles.query';
import { upsertUserRole } from '@iconicedu/web/lib/profile/queries/roles.query';
import { seedSignupDefaultNotificationPreferences } from '@iconicedu/web/lib/profile/queries/notification-defaults-seed.query';
import { getFamilyInviteAdminClient } from '@iconicedu/web/lib/family/queries/invite.query';
import { pickRandomThemeKey } from '@iconicedu/web/lib/profile/constants/theme';
import { resolveAppUrl } from '@iconicedu/web/lib/config/app-url';
import { getOrgById } from '@iconicedu/web/lib/org/queries/org.query';
import {
  buildOrgInviteRedirectUrl,
  ensureOrgCallbackRedirect,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/actions/invite-user.utils';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';

const VALID_PROFILE_KINDS = new Set(['guardian', 'staff', 'educator', 'child']);

type InviteUserResult = {
  email: string;
  inviteUrl: string;
  actionLink?: string | null;
  // false when the user already had a Supabase auth account — invite email was not
  // re-sent (inviteUserByEmail returns 422 for existing users), but DB setup completed
  // and a login link was generated instead.
  emailSent: boolean;
  alreadyRegistered?: boolean;
};

function resolveInviteRoleState(
  profileKind: 'guardian' | 'staff' | 'educator' | 'child',
): {
  primaryRole: 'guardian' | 'staff' | 'educator' | 'child';
  roleStatus: 'active';
} {
  return {
    primaryRole: profileKind,
    roleStatus: 'active',
  };
}

async function resolveBaseUrl() {
  const headerStore = await headers();
  const forwardedHost =
    headerStore.get('x-forwarded-host') ?? headerStore.get('host') ?? undefined;
  const protocol = headerStore.get('x-forwarded-proto') ?? 'https';
  if (forwardedHost) {
    return `${protocol}://${forwardedHost}`;
  }
  return resolveAppUrl();
}

function shouldAppendAuthCallbackForLoginLink(redirectTo: string) {
  const trimmed = redirectTo.trim();
  if (!trimmed) {
    return false;
  }

  const parsed = new URL(trimmed, 'http://localhost');
  return parsed.pathname === '/' || parsed.pathname === '';
}

export async function inviteAdminUserAction(
  formData: FormData,
): Promise<InviteUserResult> {
  const emailInput = String(formData.get('email') ?? '').trim();
  const profileKindInput = String(formData.get('profileKind') ?? '').trim();
  if (!emailInput || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) {
    throw new Error('Valid email is required.');
  }
  if (!VALID_PROFILE_KINDS.has(profileKindInput)) {
    throw new Error('Valid profile kind is required.');
  }
  const parsed = {
    email: emailInput,
    profileKind: profileKindInput as 'guardian' | 'staff' | 'educator' | 'child',
  };
  const mode = (formData.get('mode') as 'invite' | 'link') ?? 'link';
  const linkType = (formData.get('linkType') as 'invite' | 'magiclink') ?? 'invite';
  const intent =
    (formData.get('intent') as 'login' | 'get-started' | null) ?? 'get-started';

  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) {
    throw new Error('Unauthorized');
  }

  const accountResponse = await getAccountByAuthUserId(supabase, userData.user.id);
  if (!accountResponse.data) {
    throw new Error('Account record not found');
  }
  const orgId = accountResponse.data.org_id;
  const authContext = await requireAdminOrgContext(orgId, {
    allowStaff: true,
    permission: 'users.invite',
  });
  if (!authContext.ok) {
    throw new Error(authContext.message);
  }

  const adminClient = getFamilyInviteAdminClient();
  const normalizedEmail = parsed.email.toLowerCase();
  const orgResponse = await getOrgById(adminClient, orgId);
  if (orgResponse.error) {
    throw orgResponse.error;
  }
  if (!orgResponse.data?.slug) {
    throw new Error('Unable to resolve organization slug for invite redirect.');
  }
  const orgSlug = orgResponse.data.slug;

  const existingAccountResponse = await getAccountByEmail(
    adminClient,
    orgId,
    normalizedEmail,
  );

  if (existingAccountResponse.error) {
    throw existingAccountResponse.error;
  }

  let targetAccount: AccountRow | null | undefined = existingAccountResponse.data;
  let createdNewAccount = false;

  if (!targetAccount) {
    const { data: insertedAccount, error: insertError } = await insertInvitedAccount(
      adminClient,
      {
        orgId,
        email: normalizedEmail,
        createdBy: accountResponse.data.id,
      },
    );

    if (insertError || !insertedAccount) {
      throw insertError ?? new Error('Unable to create account.');
    }

    targetAccount = insertedAccount;
    createdNewAccount = true;
  }

  if (!targetAccount?.id) {
    throw new Error('Unable to resolve invited account.');
  }

  if (mode === 'invite') {
    if (targetAccount.status === 'active') {
      throw new Error('Account already active; use Generate a login link instead.');
    }

    const { error: statusError } = await updateAccountStatus(
      adminClient,
      targetAccount.id,
      orgId,
      'invited',
      accountResponse.data.id,
    );

    if (statusError) {
      throw statusError;
    }
  }

  let seededProfileId: string | null = null;
  const { data: upsertedProfile, error: upsertError } = await upsertProfileForAccount(
    adminClient,
    {
      orgId,
      accountId: targetAccount.id,
      kind: parsed.profileKind,
      avatarSource: 'seed',
      avatarUrl: null,
      avatarSeed: targetAccount.id,
      timezone: 'UTC',
      locale: 'en-US',
      status: 'invited',
      uiThemeKey: parsed.profileKind === 'guardian' ? pickRandomThemeKey() : 'teal',
    },
  );
  seededProfileId = upsertedProfile?.id ?? null;

  if (upsertError?.code === '42P10') {
    const { data: insertedProfile, error: insertError } = await insertProfileForAccount(
      adminClient,
      {
        orgId,
        accountId: targetAccount.id,
        kind: parsed.profileKind,
        avatarSource: 'seed',
        avatarUrl: null,
        avatarSeed: targetAccount.id,
        timezone: 'UTC',
        locale: 'en-US',
        status: 'invited',
        uiThemeKey: parsed.profileKind === 'guardian' ? pickRandomThemeKey() : 'teal',
      },
    );
    if (insertError && insertError.code !== '23505') {
      throw insertError;
    }
    seededProfileId = insertedProfile?.id ?? seededProfileId;
  } else if (upsertError?.code === '23505') {
    // profile already exists, no action needed
  } else if (upsertError) {
    throw upsertError;
  }

  if (createdNewAccount) {
    const profileId =
      seededProfileId ??
      (await getProfileByAccountId(adminClient, targetAccount.id)).data?.id ??
      null;

    if (!profileId) {
      throw new Error('Unable to resolve invited profile for notification defaults.');
    }

    const seedResponse = await seedSignupDefaultNotificationPreferences(
      adminClient,
      orgId,
      profileId,
    );
    if (seedResponse.error) {
      throw seedResponse.error;
    }
  }

  const inviteRoleState = resolveInviteRoleState(parsed.profileKind);
  const roleResponse = await upsertUserRole(adminClient, {
    orgId,
    accountId: targetAccount.id,
    roleKey: inviteRoleState.primaryRole,
    assignedBy: accountResponse.data.id,
  });
  if (roleResponse.error) {
    throw roleResponse.error;
  }

  const accountRoleStateResponse = await updateAccountRoleState(adminClient, {
    accountId: targetAccount.id,
    orgId,
    primaryRole: inviteRoleState.primaryRole,
    roleStatus: inviteRoleState.roleStatus,
    onboardingCompletedAt: new Date().toISOString(),
    updatedBy: accountResponse.data.id,
  });
  if (accountRoleStateResponse.error || !accountRoleStateResponse.data) {
    throw (
      accountRoleStateResponse.error ??
      new Error('Unable to persist invited account role state.')
    );
  }

  const redirectOverride = formData.get('redirectTo') as string | null;
  const baseUrl = await resolveBaseUrl();
  const defaultRedirectTo = buildOrgInviteRedirectUrl({
    baseUrl,
    profileKind: parsed.profileKind,
    orgSlug,
    intent: 'get-started',
  });
  let redirectTo = defaultRedirectTo;
  if (redirectOverride && redirectOverride.trim()) {
    if (mode === 'link' && shouldAppendAuthCallbackForLoginLink(redirectOverride)) {
      const parsedRedirect = new URL(redirectOverride.trim(), baseUrl);
      redirectTo = buildOrgInviteRedirectUrl({
        baseUrl: parsedRedirect.origin,
        profileKind: parsed.profileKind,
        orgSlug,
        intent,
      });
    } else {
      redirectTo = ensureOrgCallbackRedirect(redirectOverride, orgSlug, intent);
    }
  }

  if (mode === 'invite') {
    const { error: inviteEmailError } = await adminClient.auth.admin.inviteUserByEmail(
      normalizedEmail,
      { redirectTo },
    );

    // 422 = "User already registered" in Supabase auth.
    // This happens when the user was previously invited (the invite link was emailed
    // but never clicked) or already has a confirmed account via another path.
    // The DB records (account, profile, role) were all set up correctly above, so
    // this is not a fatal error — we just can't re-send an invite email.
    // For any other error (network, config, permissions), we still throw.
    const alreadyRegisteredInAuth = inviteEmailError?.status === 422;
    if (inviteEmailError && !alreadyRegisteredInAuth) {
      throw inviteEmailError;
    }

    // For an already-registered auth user, generate a magic link so the admin can
    // share a working login link manually. For new users, generate an invite link.
    const effectiveLinkType = alreadyRegisteredInAuth ? 'magiclink' : linkType;
    const { data: inviteData, error: inviteError } =
      await adminClient.auth.admin.generateLink({
        type: effectiveLinkType,
        email: normalizedEmail,
        options: { redirectTo },
      });

    if (inviteError) {
      throw inviteError;
    }

    const actionLink = inviteData?.properties?.action_link ?? redirectTo;

    await reconcileInvitedAccount({
      client: adminClient,
      orgId,
      accountId: targetAccount.id,
      email: normalizedEmail,
      updatedBy: accountResponse.data.id,
    });

    return {
      email: normalizedEmail,
      inviteUrl: actionLink,
      actionLink,
      emailSent: !alreadyRegisteredInAuth,
      alreadyRegistered: alreadyRegisteredInAuth,
    };
  }

  const { error: otpError } = await adminClient.auth.signInWithOtp({
    email: normalizedEmail,
    options: { emailRedirectTo: redirectTo },
  });

  if (otpError) {
    throw otpError;
  }

  const { data: generatedLink, error: linkError } =
    await adminClient.auth.admin.generateLink({
      type: linkType,
      email: normalizedEmail,
      options: { redirectTo },
    });

  if (linkError) {
    throw linkError;
  }

  const actionLink = generatedLink?.properties?.action_link ?? redirectTo;
  if (!actionLink) {
    throw new Error('Supabase did not return an invite action link.');
  }
  return {
    email: normalizedEmail,
    inviteUrl: actionLink,
    actionLink,
    emailSent: true,
  };
}

type ReconcileInvitedAccountOptions = {
  client: SupabaseClient;
  orgId: string;
  accountId: string;
  email: string;
  updatedBy: string;
  authUserId?: string;
};

async function reconcileInvitedAccount(options: ReconcileInvitedAccountOptions) {
  const updates: Record<string, unknown> = {
    status: 'invited',
    updated_by: options.updatedBy,
  };

  if (options.authUserId) {
    updates.auth_user_id = options.authUserId;
  }

  const { error: updateError } = await options.client
    .from('accounts')
    .update(updates)
    .eq('id', options.accountId)
    .eq('org_id', options.orgId)
    .is('deleted_at', null);

  if (updateError) {
    throw updateError;
  }

  const { error: deleteError } = await options.client
    .from('accounts')
    .delete()
    .eq('org_id', options.orgId)
    .ilike('email', options.email)
    .not('auth_user_id', 'is', null)
    .neq('id', options.accountId)
    .is('deleted_at', null);

  if (deleteError) {
    throw deleteError;
  }
}
