import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AccountRow, FamilyLinkInviteRow } from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

const ACCOUNT_SELECT = [
  'id',
  'org_id',
  'auth_user_id',
  'email',
  'phone_e164',
  'whatsapp_e164',
  'email_verified',
  'email_verified_at',
  'phone_verified',
  'phone_verified_at',
  'whatsapp_verified',
  'whatsapp_verified_at',
  'preferred_contact_channels',
  'status',
  'primary_role',
  'role_status',
  'onboarding_completed_at',
  'active_profile_id',
  'created_at',
  'updated_at',
  'archived_at',
].join(',');

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type AuthUser = {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

function check<T>(response: {
  data: T;
  error: { message: string; code?: string } | null;
}): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/** The photo from a Google sign-in, if there is one. */
export function externalAvatarUrl(user: AuthUser): string | null {
  if (user.app_metadata?.provider !== 'google') return null;
  const metadata = user.user_metadata ?? {};
  const url =
    (typeof metadata.avatar_url === 'string' ? metadata.avatar_url : null) ??
    (typeof metadata.picture === 'string' ? metadata.picture : null);
  return url?.trim() || null;
}

/**
 * What happens when a signed-in person opens a workspace (ADR-038 phase 4a):
 * find their account there, link one made for their email, or create one; then
 * give their own profile their Google photo while it still has the seed.
 * Moved from the web, where it ran with the person's session, as it does here.
 * It is idempotent, so the web calls it on every dashboard request.
 */
@Injectable()
export class WorkspaceEntryService {
  async enter(
    accessToken: string,
    orgId: string,
  ): Promise<{ account: AccountRow; invite: FamilyLinkInviteRow | null }> {
    if (!orgId) throw new BadRequestException('orgId is required');
    const supabase = createSupabaseSessionClient(accessToken);
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) throw new UnauthorizedException();

    const account = await this.findOrCreateAccount(supabase, user, orgId);
    await this.adoptExternalAvatar(supabase, user, account);
    const invite = await this.findFamilyInvite(supabase, {
      orgId,
      accountId: account.id,
      email: user.email ?? null,
    });
    return { account, invite };
  }

  private async findOrCreateAccount(
    supabase: SessionClient,
    user: AuthUser,
    orgId: string,
  ): Promise<AccountRow> {
    const existing = check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('auth_user_id', user.id)
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .maybeSingle<AccountRow>(),
    );
    if (existing) return existing;

    const email = user.email?.trim().toLowerCase();
    if (email) {
      const invited = check(
        await supabase
          .from('accounts')
          .select(ACCOUNT_SELECT)
          .eq('org_id', orgId)
          .ilike('email', email)
          .is('deleted_at', null)
          .maybeSingle<AccountRow>(),
      );
      if (invited?.id) {
        const linked = check(
          await supabase
            .from('accounts')
            .update({ auth_user_id: user.id, status: 'active', updated_by: user.id })
            .eq('id', invited.id)
            .select(ACCOUNT_SELECT)
            .single<AccountRow>(),
        );
        if (linked) return linked;
      }
    }

    const created = check(
      await supabase
        .from('accounts')
        .insert({
          org_id: orgId,
          auth_user_id: user.id,
          email: user.email ?? null,
          preferred_contact_channels: ['email'],
          status: 'active',
        })
        .select(ACCOUNT_SELECT)
        .single<AccountRow>(),
    );
    if (!created) throw new InternalServerErrorException('Unable to create account');
    return created;
  }

  /** Only the person's own active profile, and only while nobody has set a photo. */
  private async adoptExternalAvatar(
    supabase: SessionClient,
    user: AuthUser,
    account: AccountRow,
  ) {
    const url = externalAvatarUrl(user);
    if (!url || !account.active_profile_id) return;
    const profile = check(
      await supabase
        .from('profiles')
        .select('id, avatar_source, avatar_url, avatar_updated_at')
        .eq('id', account.active_profile_id)
        .eq('org_id', account.org_id)
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .maybeSingle<{
          id: string;
          avatar_source: string | null;
          avatar_url: string | null;
          avatar_updated_at: string | null;
        }>(),
    );
    const hasSeed =
      !profile?.avatar_source || !['upload', 'external'].includes(profile.avatar_source);
    if (!profile || profile.avatar_url || !hasSeed || profile.avatar_updated_at) return;
    check(
      await supabase
        .from('profiles')
        .update({ avatar_source: 'external', avatar_url: url })
        .eq('id', profile.id)
        .eq('org_id', account.org_id),
    );
  }

  private async findFamilyInvite(
    supabase: SessionClient,
    input: { orgId: string; accountId: string; email: string | null },
  ) {
    const email = input.email?.trim().toLowerCase();
    let query = supabase
      .from('family_link_invites')
      .select('*')
      .eq('org_id', input.orgId)
      .is('deleted_at', null)
      .in('status', ['pending', 'accepted'])
      .limit(1);
    query = email
      ? query.or(`accepted_by_account_id.eq.${input.accountId},invited_email.eq.${email}`)
      : query.eq('accepted_by_account_id', input.accountId);
    // As on the web, a failed lookup means no invite rather than no workspace.
    const { data } = await query.maybeSingle<FamilyLinkInviteRow>();
    return data ?? null;
  }
}
