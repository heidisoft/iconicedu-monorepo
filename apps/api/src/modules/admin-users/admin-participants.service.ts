import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type { ProfileRow, UserProfileVM } from '@iconicedu/shared-types';
import { mapBaseProfile } from '@iconicedu/utils';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { PROFILE_SELECT } from '@iconicedu/api/modules/profiles/profile-views.service';

const PAGE = 1000;
/** Who may pick people for a classroom or a channel. */
const PICKER_PERMISSIONS = ['classrooms.view', 'channels.view'] as const;

type Page<T> = { data: T[] | null; error: { message: string } | null };

/** Every row, a page at a time, so nothing is cut off at the Data API's row limit. */
async function allRows<T>(read: (from: number, to: number) => PromiseLike<Page<T>>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new InternalServerErrorException('Failed to load the people');
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** The name shown beside a child: display name, else first name and initial. */
function shortName(profile: ProfileRow): string | null {
  const display = profile.display_name?.trim();
  if (display) return display;
  const first = profile.first_name?.trim() ?? '';
  const last = profile.last_name?.trim() ?? '';
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first || null;
}

function toParticipant(
  profile: ProfileRow,
  email: string | null,
  guardianNames: string[] | null,
): UserProfileVM {
  const base = mapBaseProfile(profile, {
    notificationDefaults: null,
    notificationScopedDefaults: null,
    presence: null,
    accountEmail: email,
  });
  switch (profile.kind) {
    case 'guardian':
    case 'educator':
      return { ...base, kind: profile.kind, joinedDate: profile.created_at };
    case 'child':
      return { ...base, kind: 'child', guardianNames };
    case 'system':
      return { ...base, kind: 'system' };
    default:
      return { ...base, kind: 'staff' };
  }
}

/**
 * The people an admin may add to a classroom or a channel (ADR-038 phase 4f), in place
 * of the web's reads: every profile of an active account in the workspace, a child
 * with their guardians' names. Accounts and other people's profiles are read with the
 * service role, as the web did, after checking the person may pick people at all.
 */
@Injectable()
export class AdminParticipantsService {
  /** `GET /admin/users/:orgId/participants`. */
  async list(authUserId: string, orgId: string): Promise<UserProfileVM[]> {
    const access = await loadOrgAccess(authUserId, orgId);
    const held = [...access.permissions, ...(access.teamPermissions ?? [])];
    if (!PICKER_PERMISSIONS.some((permission) => held.includes(permission))) {
      throw new ForbiddenException('Classrooms or channels permission required');
    }

    const db = createSupabaseServiceClient();
    const [accounts, profiles, links] = await Promise.all([
      allRows<{ id: string; email: string | null }>((from, to) =>
        db
          .from('accounts')
          .select('id, email')
          .eq('org_id', orgId)
          .eq('status', 'active')
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      ),
      allRows<ProfileRow>((from, to) =>
        db
          .from('profiles')
          .select(PROFILE_SELECT)
          .eq('org_id', orgId)
          .is('deleted_at', null)
          .order('id')
          .range(from, to)
          .returns<ProfileRow[]>(),
      ),
      allRows<{ guardian_account_id: string; child_account_id: string }>((from, to) =>
        db
          .from('family_links')
          .select('guardian_account_id, child_account_id')
          .eq('org_id', orgId)
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      ),
    ]);

    const guardianNamesByAccount = new Map<string, string[]>();
    for (const profile of profiles) {
      const name = profile.kind === 'guardian' ? shortName(profile) : null;
      if (!name) continue;
      guardianNamesByAccount.set(profile.account_id, [
        ...(guardianNamesByAccount.get(profile.account_id) ?? []),
        name,
      ]);
    }
    const guardianNamesByChild = new Map<string, string[]>();
    for (const link of links) {
      const names = guardianNamesByAccount.get(link.guardian_account_id);
      if (!names?.length) continue;
      guardianNamesByChild.set(link.child_account_id, [
        ...(guardianNamesByChild.get(link.child_account_id) ?? []),
        ...names,
      ]);
    }
    const profilesByAccount = new Map<string, ProfileRow[]>();
    for (const profile of profiles) {
      profilesByAccount.set(profile.account_id, [
        ...(profilesByAccount.get(profile.account_id) ?? []),
        profile,
      ]);
    }

    return accounts.flatMap((account) =>
      (profilesByAccount.get(account.id) ?? []).map((profile) =>
        toParticipant(
          profile,
          account.email ?? null,
          profile.kind === 'child'
            ? (guardianNamesByChild.get(profile.account_id) ?? null)
            : null,
        ),
      ),
    );
  }
}
