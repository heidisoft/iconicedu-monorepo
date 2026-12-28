import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  PROFILE_THEME_KEYS,
  type AccountRow,
  type AdminAccountInviteInput,
  type AdminInviteInput,
  type AdminInviteResultVM,
} from '@iconicedu/shared-types';
import { isEmailShape } from '@iconicedu/utils';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';

type ProfileKind = 'guardian' | 'staff' | 'educator' | 'child';
const PROFILE_KINDS = new Set<string>(['guardian', 'staff', 'educator', 'child']);

type AdminInviteOptions = Omit<AdminAccountInviteInput, 'profileKind'>;
export type { AdminAccountInviteInput, AdminInviteInput };
type AdminInviteResult = AdminInviteResultVM;

function fail(error: { message?: string } | null | undefined, fallback: string): never {
  throw new InternalServerErrorException(error?.message ?? fallback);
}

export function buildOrgInviteRedirectUrl(input: {
  baseUrl: string;
  profileKind: string;
  orgSlug: string;
  intent?: 'login' | 'get-started';
}): string {
  const base = input.baseUrl.replace(/\/$/, '');
  const params = new URLSearchParams({
    profileKind: input.profileKind,
    org: input.orgSlug,
    intent: input.intent ?? 'login',
  });
  return `${base}/auth/callback?${params.toString()}`;
}

/** Points an `/auth/callback` redirect at this organization and intent. */
export function ensureOrgCallbackRedirect(
  redirectTo: string,
  orgSlug: string,
  intent: 'login' | 'get-started' = 'get-started',
): string {
  const trimmed = redirectTo.trim();
  if (!trimmed) return trimmed;
  const isAbsolute = /^https?:\/\//i.test(trimmed);
  const parsed = new URL(trimmed, 'http://localhost');
  if (!parsed.pathname.endsWith('/auth/callback')) return trimmed;
  parsed.searchParams.set('org', orgSlug);
  parsed.searchParams.set('intent', intent);
  if (isAbsolute) return parsed.toString();
  const suffix = parsed.hash ? `${parsed.search}${parsed.hash}` : parsed.search;
  return `${parsed.pathname}${suffix}`;
}

function isBareOrigin(redirectTo: string) {
  const trimmed = redirectTo.trim();
  if (!trimmed) return false;
  const parsed = new URL(trimmed, 'http://localhost');
  return parsed.pathname === '/' || parsed.pathname === '';
}

/**
 * Inviting people to a workspace and removing them, for admins (ADR-038 phase
 * 3a, moved from web). Every write uses the service role after the caller's
 * permission in the organization has been checked.
 */
@Injectable()
export class AdminUserLifecycleService {
  constructor(private readonly notifications: NotificationPreferencesService) {}

  async invite(
    authUserId: string,
    accessToken: string,
    orgId: string,
    input: AdminInviteInput,
  ): Promise<AdminInviteResult> {
    const email = String(input?.email ?? '').trim();
    if (!isEmailShape(email)) {
      throw new BadRequestException('Valid email is required.');
    }
    if (!PROFILE_KINDS.has(String(input.profileKind ?? '').trim())) {
      throw new BadRequestException('Valid profile kind is required.');
    }
    const access = await requireOrgPermission(authUserId, orgId, 'users.invite');
    return this.sendInvite(createSupabaseServiceClient(), accessToken, {
      orgId,
      actorId: access.accountId,
      email: email.toLowerCase(),
      profileKind: input.profileKind.trim() as ProfileKind,
      options: input,
    });
  }

  /** Invites, or sends a login link to, an account already listed in the organization. */
  async inviteAccount(
    authUserId: string,
    accessToken: string,
    orgId: string,
    accountId: string,
    input: AdminAccountInviteInput,
  ): Promise<AdminInviteResult> {
    const access = await requireOrgPermission(authUserId, orgId, 'users.invite');
    const supabase = createSupabaseServiceClient();
    const { data: account, error } = await supabase
      .from('accounts')
      .select('email, org_id')
      .eq('id', accountId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ email: string | null; org_id: string }>();
    if (error) fail(error, 'Unable to load account.');
    if (!account?.email) throw new NotFoundException('Account or email not found');

    const profileKind = String(input?.profileKind ?? 'guardian');
    if (!PROFILE_KINDS.has(profileKind)) {
      throw new BadRequestException('Valid profile kind is required.');
    }
    const mode = input?.mode ?? 'link';
    return this.sendInvite(supabase, accessToken, {
      orgId,
      actorId: access.accountId,
      email: account.email.trim().toLowerCase(),
      profileKind: profileKind as ProfileKind,
      options: {
        ...input,
        mode,
        linkType: input?.linkType ?? (mode === 'link' ? 'magiclink' : 'invite'),
      },
    });
  }

  /**
   * Removes a person from this workspace. Their sign-in goes too unless they
   * belong to another workspace, which this admin has no say over.
   */
  async remove(authUserId: string, orgId: string, accountId: string) {
    await requireOrgPermission(authUserId, orgId, 'users.remove');
    const supabase = createSupabaseServiceClient();
    const { data: account, error } = await supabase
      .from('accounts')
      .select('id, org_id, auth_user_id')
      .eq('id', accountId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ id: string; org_id: string; auth_user_id: string | null }>();
    if (error) fail(error, 'Unable to load account.');
    if (!account) throw new NotFoundException('Account not found');

    let hasOtherWorkspace = false;
    if (account.auth_user_id) {
      const { data: others, error: othersError } = await supabase
        .from('accounts')
        .select('id')
        .eq('auth_user_id', account.auth_user_id)
        .neq('id', account.id)
        .is('deleted_at', null)
        .limit(1);
      if (othersError) fail(othersError, 'Unable to check other workspaces.');
      hasOtherWorkspace = Boolean(others?.length);
    }

    if (account.auth_user_id && !hasOtherWorkspace) {
      const { error: authError } = await supabase.auth.admin.deleteUser(
        account.auth_user_id,
      );
      if (authError) fail(authError, 'Unable to delete the sign-in.');
    }
    await this.deleteAccountRecords(supabase, account.id, orgId);
    return {
      action:
        account.auth_user_id && !hasOtherWorkspace ? 'delete-user' : 'delete-account',
      success: true,
      message: 'Account records removed.',
    };
  }

  private async deleteAccountRecords(
    supabase: SupabaseServiceClient,
    accountId: string,
    orgId: string,
  ) {
    const results = await Promise.all([
      supabase.from('profiles').delete().eq('account_id', accountId).eq('org_id', orgId),
      supabase
        .from('family_links')
        .delete()
        .eq('org_id', orgId)
        .or(`guardian_account_id.eq.${accountId},child_account_id.eq.${accountId}`),
    ]);
    const failed = results.find((result) => result.error);
    if (failed?.error) fail(failed.error, 'Unable to remove account records.');
    const { error } = await supabase
      .from('accounts')
      .delete()
      .eq('id', accountId)
      .eq('org_id', orgId);
    if (error) fail(error, 'Unable to remove the account.');
  }

  private async sendInvite(
    supabase: SupabaseServiceClient,
    accessToken: string,
    input: {
      orgId: string;
      actorId: string;
      email: string;
      profileKind: ProfileKind;
      options: AdminInviteOptions;
    },
  ): Promise<AdminInviteResult> {
    const { orgId, actorId, email, profileKind, options } = input;
    const mode = options.mode ?? 'link';
    const linkType = options.linkType ?? 'invite';
    const intent = options.intent ?? 'get-started';
    if (!options.redirectBaseUrl) {
      throw new BadRequestException('redirectBaseUrl is required');
    }

    const { data: org, error: orgError } = await supabase
      .from('orgs')
      .select('id, slug')
      .eq('id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; slug: string | null }>();
    if (orgError) fail(orgError, 'Unable to load organization.');
    if (!org?.slug)
      fail(null, 'Unable to resolve organization slug for invite redirect.');

    const { data: existing, error: existingError } = await supabase
      .from('accounts')
      .select('*')
      .eq('org_id', orgId)
      .ilike('email', email)
      .is('deleted_at', null)
      .maybeSingle<AccountRow>();
    if (existingError) fail(existingError, 'Unable to look up the account.');

    let account = existing;
    const createdNewAccount = !account;
    if (!account) {
      const { data: inserted, error } = await supabase
        .from('accounts')
        .insert({
          org_id: orgId,
          email,
          preferred_contact_channels: ['email'],
          status: 'invited',
          created_by: actorId,
          updated_by: actorId,
        })
        .select('*')
        .single<AccountRow>();
      if (error || !inserted) fail(error, 'Unable to create account.');
      account = inserted;
    }

    if (mode === 'invite') {
      if (account.status === 'active') {
        throw new ConflictException(
          'Account already active; use Generate a login link instead.',
        );
      }
      const { error } = await supabase
        .from('accounts')
        .update({ status: 'invited', updated_by: actorId })
        .eq('id', account.id)
        .eq('org_id', orgId)
        .is('deleted_at', null);
      if (error) fail(error, 'Unable to update the account.');
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          org_id: orgId,
          account_id: account.id,
          kind: profileKind,
          display_name: null,
          first_name: null,
          last_name: null,
          avatar_source: 'seed',
          avatar_url: null,
          avatar_seed: account.id,
          timezone: 'UTC',
          locale: 'en-US',
          status: 'invited',
          ui_theme_key:
            profileKind === 'guardian'
              ? (PROFILE_THEME_KEYS[
                  Math.floor(Math.random() * PROFILE_THEME_KEYS.length)
                ] ?? 'teal')
              : 'teal',
        },
        { onConflict: 'org_id,account_id,kind' },
      )
      .select('id')
      .single<{ id: string }>();
    if (profileError && profileError.code !== '23505') {
      fail(profileError, 'Unable to create the profile.');
    }

    if (createdNewAccount) {
      if (!profile?.id) {
        fail(null, 'Unable to resolve invited profile for notification defaults.');
      }
      await this.notifications.seedDefaults(accessToken, {
        orgId,
        profileId: profile.id,
      });
    }

    const { error: roleError } = await supabase.from('user_roles').upsert(
      {
        org_id: orgId,
        account_id: account.id,
        role_key: profileKind,
        assigned_by: actorId,
        assigned_at: new Date().toISOString(),
        deleted_at: null,
        deleted_by: null,
      },
      { onConflict: 'org_id,account_id,role_key' },
    );
    if (roleError) fail(roleError, 'Unable to assign the role.');

    const { data: roleState, error: roleStateError } = await supabase
      .from('accounts')
      .update({
        primary_role: profileKind,
        role_status: 'active',
        onboarding_completed_at: new Date().toISOString(),
        updated_by: actorId,
      })
      .eq('id', account.id)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle();
    if (roleStateError || !roleState) {
      fail(roleStateError, 'Unable to persist invited account role state.');
    }

    let redirectTo = buildOrgInviteRedirectUrl({
      baseUrl: options.redirectBaseUrl,
      profileKind,
      orgSlug: org.slug,
      intent: 'get-started',
    });
    const override = options.redirectTo?.trim();
    if (override) {
      redirectTo =
        mode === 'link' && isBareOrigin(override)
          ? buildOrgInviteRedirectUrl({
              baseUrl: new URL(override, options.redirectBaseUrl).origin,
              profileKind,
              orgSlug: org.slug,
              intent,
            })
          : ensureOrgCallbackRedirect(override, org.slug, intent);
    }

    if (mode === 'invite') {
      const { error: inviteError } = await supabase.auth.admin.inviteUserByEmail(email, {
        redirectTo,
      });
      // 422: the email already has a sign-in. The records above are set up, so
      // a login link is made for the admin to share instead.
      const alreadyRegistered =
        (inviteError as { status?: number } | null)?.status === 422;
      if (inviteError && !alreadyRegistered)
        fail(inviteError, 'Unable to send the invite.');

      const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
        type: alreadyRegistered ? 'magiclink' : linkType,
        email,
        options: { redirectTo },
      });
      if (linkError) fail(linkError, 'Unable to make the invite link.');
      const actionLink = link?.properties?.action_link ?? redirectTo;

      await this.reconcileInvitedAccount(supabase, {
        orgId,
        accountId: account.id,
        email,
        actorId,
      });
      return {
        email,
        inviteUrl: actionLink,
        actionLink,
        emailSent: !alreadyRegistered,
        alreadyRegistered,
      };
    }

    const { error: otpError } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo },
    });
    if (otpError) fail(otpError, 'Unable to send the login email.');
    const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
      type: linkType,
      email,
      options: { redirectTo },
    });
    if (linkError) fail(linkError, 'Unable to make the login link.');
    const actionLink = link?.properties?.action_link ?? redirectTo;
    return { email, inviteUrl: actionLink, actionLink, emailSent: true };
  }

  /** Keeps the invited account, and removes other signed-in accounts for the email. */
  private async reconcileInvitedAccount(
    supabase: SupabaseServiceClient,
    input: { orgId: string; accountId: string; email: string; actorId: string },
  ) {
    const { error: updateError } = await supabase
      .from('accounts')
      .update({ status: 'invited', updated_by: input.actorId })
      .eq('id', input.accountId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (updateError) fail(updateError, 'Unable to update the account.');

    const { error: deleteError } = await supabase
      .from('accounts')
      .delete()
      .eq('org_id', input.orgId)
      .ilike('email', input.email)
      .not('auth_user_id', 'is', null)
      .neq('id', input.accountId)
      .is('deleted_at', null);
    if (deleteError) fail(deleteError, 'Unable to remove duplicate accounts.');
  }
}
