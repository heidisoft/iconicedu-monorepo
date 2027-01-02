import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { AccountRow, ProfileRow } from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { PROFILE_SELECT } from '@iconicedu/api/modules/profiles/profile-views.service';
import { ACCOUNT_SELECT } from '@iconicedu/api/modules/accounts/sidebar-user.service';

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
const PERSONA_KINDS = ['educator', 'guardian', 'child', 'staff'] as const;
type PersonaKind = (typeof PERSONA_KINDS)[number];

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

function personaKind(value: unknown): PersonaKind {
  if (PERSONA_KINDS.includes(value as PersonaKind)) return value as PersonaKind;
  throw new BadRequestException('Unsupported persona kind.');
}

/**
 * Adding a profile of another kind and choosing which one to use (ADR-038 phase
 * 4e), in place of the web's persona actions. The person's session reads and
 * writes, so row-level security decides as well as these checks.
 */
@Injectable()
export class PersonasService {
  /** `POST /accounts/:id/personas`. */
  async add(
    user: { id: string },
    token: string,
    accountId: string,
    input: { kind?: unknown },
  ): Promise<{ success: true; profileId: string; kind: string }> {
    const kind = personaKind(input?.kind);
    const supabase = createSupabaseSessionClient(token);
    const account = await this.ownAccount(supabase, user, accountId);
    if (!(await this.roleAllows(supabase, account, kind))) {
      throw new ForbiddenException('Required role is not assigned for this persona.');
    }
    const profiles = await this.accountProfiles(supabase, account);
    if (profiles.some((profile) => profile.kind === kind)) {
      throw new ConflictException('Persona already exists for this account.');
    }
    const source =
      profiles.find((profile) => profile.id === account.active_profile_id) ?? profiles[0];
    const created = check(
      await supabase
        .from('profiles')
        .insert({
          org_id: account.org_id,
          account_id: account.id,
          kind,
          display_name: source?.display_name ?? null,
          first_name: null,
          last_name: null,
          avatar_source: source?.avatar_source ?? 'seed',
          avatar_url: source?.avatar_url ?? null,
          avatar_seed: source?.avatar_seed ?? account.id,
          timezone: source?.timezone ?? 'UTC',
          locale: source?.locale ?? 'en-US',
          status: source?.status ?? 'active',
          ui_theme_key: source?.ui_theme_key ?? 'teal',
        })
        .select('id, kind')
        .single(),
    ) as { id: string; kind: string } | null;
    if (!created)
      throw new InternalServerErrorException('Unable to create persona profile.');
    return { success: true, profileId: created.id, kind: created.kind };
  }

  /** `PUT /accounts/:id/active-profile`: by profile id, or the account's profile of a kind. */
  async switchActive(
    user: { id: string },
    token: string,
    accountId: string,
    input: { profileId?: unknown; kind?: unknown },
  ): Promise<{ success: true; profileId: string; kind: string }> {
    const supabase = createSupabaseSessionClient(token);
    const account = await this.ownAccount(supabase, user, accountId);
    const profiles = await this.accountProfiles(supabase, account);
    const profileId = typeof input?.profileId === 'string' ? input.profileId : null;
    let profile: ProfileRow | null = null;
    if (profileId) {
      profile = profiles.find((row) => row.id === profileId) ?? null;
      if (!profile)
        throw new ForbiddenException('Profile is not available for this account.');
    } else if (input?.kind !== undefined) {
      profile = profiles.find((row) => row.kind === input.kind) ?? null;
    }
    if (!profile) throw new NotFoundException('No target persona profile found.');
    const kind = personaKind(profile.kind);
    if (!(await this.roleAllows(supabase, account, kind))) {
      throw new ForbiddenException('Required role is not assigned for this persona.');
    }
    check(
      await supabase
        .from('accounts')
        .update({ active_profile_id: profile.id, updated_by: user.id })
        .eq('id', account.id)
        .eq('org_id', account.org_id),
    );
    return { success: true, profileId: profile.id, kind: profile.kind };
  }

  private async ownAccount(
    supabase: SessionClient,
    user: { id: string },
    accountId: string,
  ): Promise<AccountRow> {
    const account = check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('id', accountId)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as AccountRow | null;
    if (!account || account.auth_user_id !== user.id) {
      throw new ForbiddenException('Account not found for organization.');
    }
    return account;
  }

  private async accountProfiles(
    supabase: SessionClient,
    account: AccountRow,
  ): Promise<ProfileRow[]> {
    return (check(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
    ) ?? []) as unknown as ProfileRow[];
  }

  /** The role behind a kind; owners and admins may always be staff. */
  private async roleAllows(
    supabase: SessionClient,
    account: AccountRow,
    kind: PersonaKind,
  ): Promise<boolean> {
    if (
      kind === 'staff' &&
      (account.primary_role === 'owner' || account.primary_role === 'admin')
    ) {
      return true;
    }
    const roles = (check(
      await supabase
        .from('user_roles')
        .select('role_key')
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null),
    ) ?? []) as Array<{ role_key: string }>;
    return roles.some((role) => role.role_key === kind);
  }
}
