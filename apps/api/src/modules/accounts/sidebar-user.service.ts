import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  AccountRow,
  ProfileRow,
  UserAccountVM,
  UserProfileVM,
  UserRoleRow,
} from '@iconicedu/shared-types';
import {
  buildAvailablePersonas,
  evaluateAddablePersonas,
  mapAccountRowToVM,
  mapUserRoles,
} from '@iconicedu/utils';
import { readPayAsked } from '@iconicedu/api/lib/profile/pay-asked';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  PROFILE_SELECT,
  ProfileViewsService,
  type SessionClient,
} from '@iconicedu/api/modules/profiles/profile-views.service';

export const ACCOUNT_SELECT = [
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
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type SidebarUserView = {
  accountVM: UserAccountVM;
  profileVM: UserProfileVM;
  availablePersonas: ReturnType<typeof buildAvailablePersonas>;
  addablePersonas: Array<{ kind: UserProfileVM['kind']; label: string }>;
};

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/**
 * The signed-in person's view for the web sidebar (ADR-038 phase 4b), in place of
 * the web's `buildSidebarUser` and profile builders. Every read uses the person's
 * session, as the web did, so row-level security decides what comes back.
 */
@Injectable()
export class SidebarUserService {
  constructor(private readonly profileViews: ProfileViewsService) {}

  async sidebarUser(
    user: { id: string; email?: string | null },
    token: string,
    input: { accountId: string; profileId: string },
  ): Promise<SidebarUserView> {
    const supabase = createSupabaseSessionClient(token);
    const account = check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('id', input.accountId)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as AccountRow | null;
    // An admin can read other people's accounts; the sidebar is only ever your own.
    if (!account || account.auth_user_id !== user.id) {
      throw new ForbiddenException('Not your account');
    }
    const profileRow = await this.effectiveProfile(supabase, account, input.profileId);

    const [roleRows, accountProfiles] = await Promise.all([
      supabase
        .from('user_roles')
        .select('id, org_id, role_key, assigned_by, assigned_at')
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .then(check),
      supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .then(check),
    ]);
    const userRoles = mapUserRoles((roleRows ?? []) as UserRoleRow[]);
    const profileRows = (accountProfiles ?? []) as unknown as ProfileRow[];
    const accountVM = mapAccountRowToVM(account, {
      accountId: account.id,
      orgId: account.org_id,
      authEmail: user.email ?? null,
      userRoles,
    });

    const [profileVM] = await this.profileViews.build(supabase, token, [profileRow], {
      notificationPreferences: true,
      familyInvites: true,
      privateDetails: true,
    });
    if (profileVM?.kind === 'educator') {
      profileVM.payAsked = await readPayAsked(
        createSupabaseServiceClient(),
        profileRow.org_id,
        profileRow.id,
      );
    }

    return {
      accountVM,
      profileVM: profileVM!,
      availablePersonas: buildAvailablePersonas(profileRows, profileRow.id),
      addablePersonas: evaluateAddablePersonas({
        userRoles,
        primaryRole: account.primary_role ?? null,
        profileRows,
      }).addablePersonas,
    };
  }

  /** The profile shown: one of the account's own, or a child linked to it. */
  private async effectiveProfile(
    supabase: SessionClient,
    account: AccountRow,
    profileId: string,
  ): Promise<ProfileRow> {
    const profile = check(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('id', profileId)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as unknown as ProfileRow | null;
    if (!profile) throw new ForbiddenException('Not your profile');
    if (profile.account_id === account.id) return profile;
    const link = check(
      await supabase
        .from('family_links')
        .select('child_account_id')
        .eq('org_id', account.org_id)
        .eq('guardian_account_id', account.id)
        .eq('child_account_id', profile.account_id)
        .is('deleted_at', null)
        .limit(1),
    ) as Row[] | null;
    if (profile.kind !== 'child' || !link?.length) {
      throw new ForbiddenException('Not your profile');
    }
    return profile;
  }
}
