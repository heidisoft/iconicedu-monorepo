import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  AdminFamilyParticipantVM,
  AdminFamilyRowVM,
  FamilyLinkInviteRow,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { assertMayHoldSomewhere } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

// Keeps each `in` filter well inside a URL.
const CHUNK = 200;

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type Result<T> = { data: T[] | null; error: { message: string } | null };
type FamilyData = {
  id: string;
  display_name: string;
  created_at: string;
  updated_at: string | null;
};
type LinkData = {
  family_id: string;
  guardian_account_id: string;
  child_account_id: string;
};
type AccountData = { id: string; email: string | null };
type ProfileData = {
  account_id: string;
  kind: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  avatar_source: string | null;
  ui_theme_key: string | null;
};
type InviteData = Pick<
  FamilyLinkInviteRow,
  | 'id'
  | 'family_id'
  | 'invited_email'
  | 'invited_phone_e164'
  | 'invited_role'
  | 'status'
  | 'created_at'
>;

function rows<T>(result: Result<T>): T[] {
  if (result.error) throw new InternalServerErrorException('Failed to load the families');
  return result.data ?? [];
}

/** Rows for many ids, a chunk at a time. */
async function byIds<T>(
  ids: string[],
  read: (part: string[]) => PromiseLike<Result<T>>,
): Promise<T[]> {
  const parts: string[][] = [];
  for (let at = 0; at < ids.length; at += CHUNK) parts.push(ids.slice(at, at + CHUNK));
  return (await Promise.all(parts.map(async (part) => rows(await read(part))))).flat();
}

function profileName(profile: ProfileData | undefined): string | null {
  if (!profile) return null;
  const display = profile.display_name?.trim();
  if (display) return display;
  const first = profile.first_name?.trim() ?? '';
  const last = profile.last_name?.trim() ?? '';
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first || null;
}

function guardian(
  accountId: string,
  account: AccountData | undefined,
  profile: ProfileData | undefined,
): AdminFamilyParticipantVM {
  const email = account?.email?.trim();
  const name = profileName(profile) || `Account ${accountId.slice(0, 8)}`;
  return {
    id: accountId,
    label: email ? `${name} (${email})` : name,
    name,
    email: email ?? null,
    avatarUrl: profile?.avatar_url ?? null,
    avatarSource: profile?.avatar_source ?? null,
    themeKey: profile?.ui_theme_key ?? null,
  };
}

function child(
  accountId: string,
  account: AccountData | undefined,
  profile: ProfileData | undefined,
): AdminFamilyParticipantVM {
  const email = account?.email?.trim();
  return {
    id: accountId,
    label:
      profileName(profile) ??
      (email ? `Draft (${email})` : `Draft account ${accountId.slice(0, 8)}`),
    avatarUrl: profile?.avatar_url ?? null,
    avatarSource: profile?.avatar_source ?? null,
    themeKey: profile?.ui_theme_key ?? null,
  };
}

/**
 * The admin Families list (ADR-038 phase 4f), in place of the web's reads. It reads
 * with the person's session, so the database shows a team member only the families
 * their teams look after (ADR-037), and other people's accounts only to admins.
 */
@Injectable()
export class AdminFamiliesService {
  /** `GET /admin/users/:orgId/families`: needs `users.view` from the role or a team. */
  async list(
    authUserId: string,
    token: string,
    orgId: string,
  ): Promise<AdminFamilyRowVM[]> {
    assertMayHoldSomewhere(await loadOrgAccess(authUserId, orgId), 'users.view');
    const db: SessionClient = createSupabaseSessionClient(token);

    const families = rows<FamilyData>(
      await db
        .from('families')
        .select('id, display_name, created_at, updated_at')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
    );
    if (!families.length) return [];
    const familyIds = families.map((family) => family.id);

    const [links, invites] = await Promise.all([
      byIds<LinkData>(familyIds, (ids) =>
        db
          .from('family_links')
          .select('family_id, guardian_account_id, child_account_id')
          .eq('org_id', orgId)
          .in('family_id', ids)
          .is('deleted_at', null),
      ),
      byIds<InviteData>(familyIds, (ids) =>
        db
          .from('family_link_invites')
          .select(
            'id, family_id, invited_email, invited_phone_e164, invited_role, status, created_at',
          )
          .eq('org_id', orgId)
          .in('family_id', ids)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
      ),
    ]);

    const accountIds = [
      ...new Set(
        links.flatMap((link) => [link.guardian_account_id, link.child_account_id]),
      ),
    ];
    const [accounts, profiles] = await Promise.all([
      byIds<AccountData>(accountIds, (ids) =>
        db
          .from('accounts')
          .select('id, email')
          .eq('org_id', orgId)
          .in('id', ids)
          .is('deleted_at', null),
      ),
      byIds<ProfileData>(accountIds, (ids) =>
        db
          .from('profiles')
          .select(
            'account_id, kind, display_name, first_name, last_name, avatar_url, avatar_source, ui_theme_key',
          )
          .eq('org_id', orgId)
          .in('account_id', ids)
          .is('deleted_at', null),
      ),
    ]);

    const accountById = new Map(accounts.map((account) => [account.id, account]));
    const guardianProfile = new Map<string, ProfileData>();
    const childProfile = new Map<string, ProfileData>();
    for (const profile of profiles) {
      const map =
        profile.kind === 'guardian'
          ? guardianProfile
          : profile.kind === 'child'
            ? childProfile
            : null;
      if (map && !map.has(profile.account_id)) map.set(profile.account_id, profile);
    }

    return families.map((family) => {
      const familyLinks = links.filter((link) => link.family_id === family.id);
      const guardians = new Map<string, AdminFamilyParticipantVM>();
      const children = new Map<string, AdminFamilyParticipantVM>();
      for (const link of familyLinks) {
        const parent = link.guardian_account_id;
        const kid = link.child_account_id;
        guardians.set(
          parent,
          guardian(parent, accountById.get(parent), guardianProfile.get(parent)),
        );
        children.set(kid, child(kid, accountById.get(kid), childProfile.get(kid)));
      }
      return {
        familyId: family.id,
        displayName: family.display_name,
        guardians: [...guardians.values()],
        children: [...children.values()],
        pendingInvites: invites
          .filter((invite) => invite.family_id === family.id)
          .map((invite) => ({
            id: invite.id,
            invitedEmail: invite.invited_email,
            invitedPhone: invite.invited_phone_e164,
            invitedRole: invite.invited_role,
            status: invite.status,
            createdAt: invite.created_at,
          })),
        familyLinkCount: familyLinks.length,
        createdAt: family.created_at,
        updatedAt: family.updated_at ?? family.created_at,
      };
    });
  }
}
