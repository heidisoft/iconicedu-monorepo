import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccountRow,
  FamilyLinkRow,
  MyAccountVM,
  MyFamilyViewVM,
  ProfileRow,
  UserRoleRow,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { PROFILE_SELECT } from '@iconicedu/api/modules/profiles/profile-views.service';
import { ACCOUNT_SELECT } from '@iconicedu/api/modules/accounts/sidebar-user.service';

export type MyAccount = MyAccountVM;
export type MyFamilyView = MyFamilyViewVM;

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/**
 * The signed-in person's own accounts, and who they can be in one workspace
 * (ADR-038 phase 4d), in place of the web's account, role, org and family-view
 * reads. Every read uses the person's session, so row-level security decides.
 */
@Injectable()
export class MyAccountsService {
  /** `GET /accounts/mine`: oldest first, each with its workspace and roles. */
  async mine(user: { id: string }, token: string): Promise<MyAccount[]> {
    const supabase = createSupabaseSessionClient(token);
    const accounts = (check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('auth_user_id', user.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: true }),
    ) ?? []) as unknown as AccountRow[];
    if (!accounts.length) return [];
    const [orgs, roles] = await Promise.all([
      supabase
        .from('orgs')
        .select('id, name, slug')
        .in('id', [...new Set(accounts.map((account) => account.org_id))])
        .is('deleted_at', null)
        .then(check),
      supabase
        .from('user_roles')
        .select('id, org_id, account_id, role_key, assigned_by, assigned_at')
        .in(
          'account_id',
          accounts.map((account) => account.id),
        )
        .is('deleted_at', null)
        .then(check),
    ]);
    const orgById = new Map(
      ((orgs ?? []) as Array<{ id: string; name: string; slug: string }>).map((org) => [
        org.id,
        org,
      ]),
    );
    const roleRows = (roles ?? []) as Array<UserRoleRow & { account_id: string }>;
    return accounts.map((account) => {
      const org = orgById.get(account.org_id);
      return {
        account,
        org: org ? { id: org.id, name: org.name, slug: org.slug } : null,
        roles: roleRows
          .filter(
            (role) => role.account_id === account.id && role.org_id === account.org_id,
          )
          .map(({ account_id: _accountId, ...role }) => role as UserRoleRow),
      };
    });
  }

  /** `POST /accounts/:id/family-view`: the profiles the person can be in this workspace. */
  /**
   * `GET /accounts/:id/family-links`: the children linked to the person's own account,
   * read with their session (ADR-038 phase 5a), for the mobile family view.
   */
  async familyLinks(
    user: { id: string },
    token: string,
    accountId: string,
  ): Promise<
    Array<
      Pick<
        FamilyLinkRow,
        | 'id'
        | 'org_id'
        | 'family_id'
        | 'guardian_account_id'
        | 'child_account_id'
        | 'relation'
      >
    >
  > {
    const supabase = createSupabaseSessionClient(token);
    const account = check(
      await supabase
        .from('accounts')
        .select('id, org_id, auth_user_id')
        .eq('id', accountId)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as Pick<AccountRow, 'id' | 'org_id' | 'auth_user_id'> | null;
    if (!account || account.auth_user_id !== user.id) {
      throw new ForbiddenException('Not your account');
    }
    return (check(
      await supabase
        .from('family_links')
        .select('id, org_id, family_id, guardian_account_id, child_account_id, relation')
        .eq('org_id', account.org_id)
        .eq('guardian_account_id', account.id)
        .is('deleted_at', null),
    ) ?? []) as Array<
      Pick<
        FamilyLinkRow,
        | 'id'
        | 'org_id'
        | 'family_id'
        | 'guardian_account_id'
        | 'child_account_id'
        | 'relation'
      >
    >;
  }

  async familyView(
    user: { id: string },
    token: string,
    accountId: string,
  ): Promise<MyFamilyView> {
    const supabase = createSupabaseSessionClient(token);
    const account = check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('id', accountId)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as AccountRow | null;
    if (!account || account.auth_user_id !== user.id) {
      throw new ForbiddenException('Not your account');
    }

    const accountProfiles = (check(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
    ) ?? []) as unknown as ProfileRow[];
    let activeProfile =
      accountProfiles.find((profile) => profile.id === account.active_profile_id) ?? null;
    if (!activeProfile) {
      activeProfile = accountProfiles[0] ?? null;
      if (!activeProfile) {
        throw new NotFoundException(
          'No active persona profile found for this account in this organization.',
        );
      }
      check(
        await supabase
          .from('accounts')
          .update({ active_profile_id: activeProfile.id, updated_by: user.id })
          .eq('id', account.id)
          .eq('org_id', account.org_id),
      );
    }

    const healed: AccountRow = { ...account, active_profile_id: activeProfile.id };
    const guardianProfile =
      activeProfile.kind === 'guardian'
        ? activeProfile
        : (accountProfiles.find((profile) => profile.kind === 'guardian') ?? null);
    if (!guardianProfile) {
      return {
        account: healed,
        activeProfile,
        accountProfiles,
        guardianProfile: null,
        linkedChildProfiles: [],
      };
    }

    const links = (check(
      await supabase
        .from('family_links')
        .select('child_account_id')
        .eq('org_id', account.org_id)
        .eq('guardian_account_id', guardianProfile.account_id)
        .is('deleted_at', null),
    ) ?? []) as Array<{ child_account_id: string | null }>;
    const childAccountIds = [
      ...new Set(
        links.map((link) => link.child_account_id).filter((id): id is string => !!id),
      ),
    ];
    const children = childAccountIds.length
      ? ((check(
          await supabase
            .from('profiles')
            .select(PROFILE_SELECT)
            .in('account_id', childAccountIds)
            .eq('org_id', account.org_id)
            .eq('kind', 'child')
            .is('deleted_at', null)
            .order('created_at'),
        ) ?? []) as unknown as ProfileRow[])
      : [];
    return {
      account: healed,
      activeProfile,
      accountProfiles,
      guardianProfile,
      linkedChildProfiles: children.filter((child) => child.status !== 'deleted'),
    };
  }
}
