import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccountRow,
  LoginEligibilityVM,
  SignInResultVM,
  UserRoleRow,
} from '@iconicedu/shared-types';
import { isEmailShape } from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { ACCOUNT_SELECT } from '@iconicedu/api/modules/accounts/sidebar-user.service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type Org = { id: string; slug: string };
export type SignInIntent = 'login' | 'get-started' | null;

export type SignInResult = SignInResultVM;
export type LoginEligibility = LoginEligibilityVM;

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/**
 * What happens to a person's account when they sign in or start signing up
 * (ADR-038 phase 4e), in place of the web's `/api/accounts/activate` and
 * `/api/accounts/login-eligibility`. Only org admins may insert accounts or read
 * unclaimed ones under row-level security, so this uses the service role, as the
 * web routes did, and acts only for the signed-in person's own auth user and email.
 */
@Injectable()
export class SignInService {
  /** `POST /accounts/sign-in`: the person's account, linked or made when they sign up. */
  async signIn(
    user: { id: string; email?: string | null },
    input: { orgSlug?: unknown; intent?: unknown; preferSlug?: unknown },
  ): Promise<SignInResult> {
    const supabase = createSupabaseServiceClient();
    const intent: SignInIntent =
      input?.intent === 'login' || input?.intent === 'get-started' ? input.intent : null;
    const orgSlug =
      typeof input?.orgSlug === 'string' ? input.orgSlug.trim().toLowerCase() : '';
    const email = user.email?.trim().toLowerCase() || null;

    let org: Org | null = null;
    if (orgSlug) {
      org = await this.orgBySlug(supabase, orgSlug);
      if (!org) return { status: 'invalid_org' };
    }

    const mine = (check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('auth_user_id', user.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: true }),
    ) ?? []) as unknown as AccountRow[];
    let account: AccountRow | null = null;
    if (org) {
      account = mine.find((row) => row.org_id === org!.id) ?? null;
    } else if (mine.length) {
      const preferSlug = typeof input?.preferSlug === 'string' ? input.preferSlug : '';
      const preferred = preferSlug ? await this.orgBySlug(supabase, preferSlug) : null;
      account =
        (preferred && mine.find((row) => row.org_id === preferred.id)) || mine[0]!;
    }

    if (!account && org && intent === 'get-started') {
      account = await this.linkOrCreate(supabase, {
        orgId: org.id,
        userId: user.id,
        email,
      });
    }
    if (account && org && intent === 'get-started') {
      await this.ensureStarterProfile(supabase, account);
    }
    if (!account) return { status: 'needs_org_setup', org };

    // Signing in accepts an invitation; it never lifts a suspension.
    if (account.status !== 'suspended' && account.status !== 'active') {
      const updated = check(
        await supabase
          .from('accounts')
          .update({ status: 'active', updated_by: user.id })
          .eq('id', account.id)
          .eq('org_id', account.org_id)
          .select(ACCOUNT_SELECT)
          .maybeSingle(),
      ) as AccountRow | null;
      account = updated ?? { ...account, status: 'active' };
    }
    const roles = (check(
      await supabase
        .from('user_roles')
        .select('id, org_id, role_key, assigned_by, assigned_at')
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null),
    ) ?? []) as UserRoleRow[];
    const accountOrg = org ?? (await this.orgById(supabase, account.org_id));
    return { status: 'active', account, roles, org: accountOrg };
  }

  /** `POST /accounts/login-eligibility` (public): may this email sign in here? */
  async loginEligibility(input: {
    orgSlug?: unknown;
    email?: unknown;
  }): Promise<LoginEligibility> {
    const orgSlug =
      typeof input?.orgSlug === 'string' ? input.orgSlug.trim().toLowerCase() : '';
    const email =
      typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!orgSlug) throw new BadRequestException('Organization is required.');
    if (!isEmailShape(email)) throw new BadRequestException('Valid email is required.');
    const supabase = createSupabaseServiceClient();
    const org = await this.orgBySlug(supabase, orgSlug);
    if (!org) throw new NotFoundException('Organization not found.');
    const account = check(
      await supabase
        .from('accounts')
        .select('status')
        .eq('org_id', org.id)
        .ilike('email', email)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as { status: string } | null;
    if (!account || account.status === 'deleted') {
      return {
        eligible: false,
        reason: 'missing_account',
        message:
          'No existing account found for this organization. Use Get started instead.',
      };
    }
    if (account.status === 'invited') {
      return {
        eligible: false,
        reason: 'signup_required',
        message: 'This account has not completed sign-up yet. Use Get started instead.',
      };
    }
    if (account.status === 'suspended') {
      return {
        eligible: false,
        reason: 'suspended',
        message: 'This account is suspended. Contact support for help.',
      };
    }
    return { eligible: true };
  }

  /** The account invited for their email, claimed; otherwise a new one. */
  private async linkOrCreate(
    supabase: ServiceClient,
    input: { orgId: string; userId: string; email: string | null },
  ): Promise<AccountRow> {
    if (input.email) {
      const invited = check(
        await supabase
          .from('accounts')
          .select(ACCOUNT_SELECT)
          .eq('org_id', input.orgId)
          .ilike('email', input.email)
          .is('deleted_at', null)
          .maybeSingle(),
      ) as AccountRow | null;
      // An account someone else already claimed is never taken over.
      if (invited && !invited.auth_user_id) {
        const linked = check(
          await supabase
            .from('accounts')
            .update({
              auth_user_id: input.userId,
              status: 'active',
              updated_by: input.userId,
            })
            .eq('id', invited.id)
            .is('auth_user_id', null)
            .select(ACCOUNT_SELECT)
            .maybeSingle(),
        ) as AccountRow | null;
        return linked ?? { ...invited, auth_user_id: input.userId };
      }
    }
    const created = check(
      await supabase
        .from('accounts')
        .insert({
          org_id: input.orgId,
          auth_user_id: input.userId,
          email: input.email,
          preferred_contact_channels: ['email'],
          status: 'active',
        })
        .select(ACCOUNT_SELECT)
        .single(),
    ) as AccountRow | null;
    if (!created)
      throw new InternalServerErrorException('Unable to create account for organization');
    return created;
  }

  /** A first profile, so a new account can open the workspace. */
  private async ensureStarterProfile(supabase: ServiceClient, account: AccountRow) {
    const existing = check(
      await supabase
        .from('profiles')
        .select('id')
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .limit(1),
    ) as Array<{ id: string }> | null;
    if (existing?.length) return;
    check(
      await supabase.from('profiles').insert({
        org_id: account.org_id,
        account_id: account.id,
        kind: 'guardian',
        display_name: null,
        first_name: null,
        last_name: null,
        avatar_source: 'seed',
        avatar_url: null,
        avatar_seed: account.id,
        timezone: 'UTC',
        locale: 'en-US',
        status: 'active',
        ui_theme_key: 'teal',
      }),
    );
  }

  private async orgBySlug(supabase: ServiceClient, slug: string): Promise<Org | null> {
    if (!SLUG.test(slug)) return null;
    return this.org(
      await supabase
        .from('orgs')
        .select('id, slug')
        .eq('slug', slug)
        .is('deleted_at', null)
        .maybeSingle(),
    );
  }

  private async orgById(supabase: ServiceClient, id: string): Promise<Org | null> {
    return this.org(
      await supabase
        .from('orgs')
        .select('id, slug')
        .eq('id', id)
        .is('deleted_at', null)
        .maybeSingle(),
    );
  }

  private org(response: {
    data: unknown;
    error: { message: string } | null;
  }): Org | null {
    const row = check(response) as Org | null;
    return row ? { id: row.id, slug: row.slug } : null;
  }
}
