import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  AdminFamilyActionsVM,
  AdminFamilyBillingSummaryVM,
  AdminFamilyChangeResult,
  AdminFamilyDetailVM,
  AdminFamilyParticipantVM,
  AdminFamilyRowVM,
  AdminFamilyStatus,
  FamilyLinkInviteRow,
  FamilyRelation,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  assertMayHoldSomewhere,
  holdsPermissionOn,
  inScope,
  permissionScope,
  requireOrgPermissionOn,
} from '@iconicedu/api/lib/auth/team-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { readFamilyClasses, readPeople, toPersonVM } from './admin-family-people.service';

/** A family's name, as staff type it: 1 to 80 characters once trimmed. */
export const FAMILY_NAME_MAX = 80;

// Keeps each `in` filter well inside a URL.
const CHUNK = 200;

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type Result<T> = { data: T[] | null; error: { message: string } | null };
type FamilyData = {
  id: string;
  display_name: string;
  created_at: string;
  updated_at: string | null;
  archived_at: string | null;
};
type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type FamilyRecord = { id: string; display_name: string; archived_at: string | null };
type LinkData = {
  family_id: string;
  guardian_account_id: string;
  child_account_id: string;
  relation: FamilyRelation;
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
 * The rows for these families, read with the person's session, and their links.
 * `actionsFor` says what the reader may do to each.
 */
async function readRows(
  db: SessionClient,
  orgId: string,
  families: FamilyData[],
  actionsFor: (familyId: string) => AdminFamilyActionsVM,
): Promise<{ rows: AdminFamilyRowVM[]; links: LinkData[] }> {
  const familyIds = families.map((family) => family.id);

  const [links, invites] = await Promise.all([
    byIds<LinkData>(familyIds, (ids) =>
      db
        .from('family_links')
        .select('family_id, guardian_account_id, child_account_id, relation')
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

  return {
    links,
    rows: families.map((family) => {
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
        archivedAt: family.archived_at,
        actions: actionsFor(family.id),
      };
    }),
  };
}

/** The family's booked classes and unpaid bills, read with the service client. */
export async function billingSummary(
  db: ServiceClient,
  orgId: string,
  familyId: string,
): Promise<AdminFamilyBillingSummaryVM> {
  const [enrollments, accounts] = await Promise.all([
    db
      .from('tutoring_enrollments')
      .select('status')
      .eq('org_id', orgId)
      .eq('billing_family_id', familyId)
      .in('status', ['active', 'paused'])
      .returns<Array<{ status: string }>>(),
    db
      .from('family_billing_accounts')
      .select('id')
      .eq('org_id', orgId)
      .eq('family_id', familyId)
      .returns<Array<{ id: string }>>(),
  ]);
  if (enrollments.error || accounts.error) {
    throw new InternalServerErrorException('Could not load the family’s billing');
  }
  const statuses = (enrollments.data ?? []).map((row) => row.status);
  const accountIds = (accounts.data ?? []).map((account) => account.id);
  let dueDates: Array<string | null> = [];
  if (accountIds.length) {
    const unpaid = await db
      .from('billing_documents')
      .select('due_date')
      .eq('org_id', orgId)
      .in('billing_account_id', accountIds)
      .neq('kind', 'credit_note')
      .eq('status', 'issued')
      .returns<Array<{ due_date: string | null }>>();
    if (unpaid.error) {
      throw new InternalServerErrorException('Could not load the family’s billing');
    }
    dueDates = (unpaid.data ?? []).map((bill) => bill.due_date);
  }
  const dated = dueDates.filter((day): day is string => Boolean(day)).sort();
  return {
    activeClasses: statuses.filter((status) => status === 'active').length,
    pausedClasses: statuses.filter((status) => status === 'paused').length,
    unpaidBills: dueDates.length,
    nextDueDate: dated[0] ?? null,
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
    status: AdminFamilyStatus = 'active',
  ): Promise<AdminFamilyRowVM[]> {
    const access = await loadOrgAccess(authUserId, orgId);
    assertMayHoldSomewhere(access, 'users.view');
    const db: SessionClient = createSupabaseSessionClient(token);

    const query = db
      .from('families')
      .select('id, display_name, created_at, updated_at, archived_at')
      .eq('org_id', orgId)
      .is('deleted_at', null);
    const families = rows<FamilyData>(
      await (status === 'archived'
        ? query.not('archived_at', 'is', null).order('archived_at', { ascending: false })
        : query.is('archived_at', null).order('created_at', { ascending: false })),
    );
    if (!families.length) return [];
    const [renameScope, archiveScope] = await Promise.all([
      permissionScope(authUserId, access, 'users.update', 'family'),
      permissionScope(authUserId, access, 'users.remove', 'family'),
    ]);
    const read = await readRows(db, orgId, families, (familyId) => ({
      rename: inScope(renameScope, familyId),
      archive: inScope(archiveScope, familyId),
    }));
    return read.rows;
  }

  /**
   * `GET /admin/users/:orgId/families/:familyId`: the family page (ADR-040 §1), archived
   * or not. Read with the person's session like the list, so a family the reader may not
   * view is not found. The billing summary needs `billing.view` on the family.
   */
  async detail(
    authUserId: string,
    token: string,
    orgId: string,
    familyId: string,
  ): Promise<AdminFamilyDetailVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    assertMayHoldSomewhere(access, 'users.view');
    const db: SessionClient = createSupabaseSessionClient(token);
    const families = rows<FamilyData>(
      await db
        .from('families')
        .select('id, display_name, created_at, updated_at, archived_at')
        .eq('org_id', orgId)
        .eq('id', familyId)
        .is('deleted_at', null),
    );
    if (!families.length) throw new NotFoundException('Family not found');

    const target = { familyId };
    const [rename, archive, billing] = await Promise.all([
      holdsPermissionOn(authUserId, access, 'users.update', target),
      holdsPermissionOn(authUserId, access, 'users.remove', target),
      holdsPermissionOn(authUserId, access, 'billing.view', target),
    ]);
    const service = createSupabaseServiceClient();
    const [{ rows: found, links }, summary] = await Promise.all([
      readRows(db, orgId, families, () => ({ rename, archive })),
      billing ? billingSummary(service, orgId, familyId) : null,
    ]);
    const [people, classes] = await Promise.all([
      // Contact details, for someone who may change them (ADR-042 §8).
      rename && !families[0]!.archived_at ? readPeople(service, orgId, links) : null,
      readFamilyClasses(service, orgId, familyId, links),
    ]);
    return {
      ...found[0]!,
      links: links.map((link) => ({
        guardianId: link.guardian_account_id,
        childId: link.child_account_id,
        relation: link.relation,
      })),
      billing: summary,
      people: people?.map(toPersonVM) ?? null,
      classes,
    };
  }

  /** `PATCH /admin/users/:orgId/families/:familyId`: needs `users.update` on the family. */
  async rename(
    authUserId: string,
    orgId: string,
    familyId: string,
    body: unknown,
  ): Promise<AdminFamilyChangeResult> {
    const displayName = parseFamilyName(body);
    const access = await requireOrgPermissionOn(authUserId, orgId, 'users.update', {
      familyId,
    });
    const db = createSupabaseServiceClient();
    const family = await loadFamily(db, orgId, familyId);
    if (family.display_name === displayName) return result(family, false);

    const { error } = await db
      .from('families')
      .update({ display_name: displayName, updated_by: access.accountId })
      .eq('org_id', orgId)
      .eq('id', familyId);
    if (error) throw new InternalServerErrorException('Could not rename the family');
    await recordOrgAuditEvent(db, {
      orgId,
      actorAccountId: access.accountId,
      action: 'family.renamed',
      targetType: 'family',
      targetId: familyId,
      details: { before: family.display_name, after: displayName },
      subjectAccountIds: await familyAccountIds(db, orgId, familyId),
    });
    return result({ ...family, display_name: displayName }, true);
  }

  /**
   * `POST /admin/users/:orgId/families/:familyId/archive`: needs `users.remove` on the
   * family. Refused while lessons are booked or a bill is unpaid, so nothing a family
   * still owes or attends disappears from the lists.
   */
  async archive(
    authUserId: string,
    orgId: string,
    familyId: string,
  ): Promise<AdminFamilyChangeResult> {
    const access = await requireOrgPermissionOn(authUserId, orgId, 'users.remove', {
      familyId,
    });
    const db = createSupabaseServiceClient();
    const family = await loadFamily(db, orgId, familyId);
    if (family.archived_at) return result(family, false);

    const blocker = await archiveBlocker(db, orgId, familyId);
    if (blocker) throw new ConflictException(blocker);

    const archivedAt = new Date().toISOString();
    const { error } = await db
      .from('families')
      .update({
        archived_at: archivedAt,
        archived_by: access.accountId,
        updated_by: access.accountId,
      })
      .eq('org_id', orgId)
      .eq('id', familyId)
      .is('archived_at', null);
    if (error) throw new InternalServerErrorException('Could not archive the family');
    await recordOrgAuditEvent(db, {
      orgId,
      actorAccountId: access.accountId,
      action: 'family.archived',
      targetType: 'family',
      targetId: familyId,
      details: { name: family.display_name },
      subjectAccountIds: await familyAccountIds(db, orgId, familyId),
    });
    return result({ ...family, archived_at: archivedAt }, true);
  }

  /** `POST /admin/users/:orgId/families/:familyId/restore`: needs `users.remove`. */
  async restore(
    authUserId: string,
    orgId: string,
    familyId: string,
  ): Promise<AdminFamilyChangeResult> {
    const access = await requireOrgPermissionOn(authUserId, orgId, 'users.remove', {
      familyId,
    });
    const db = createSupabaseServiceClient();
    const family = await loadFamily(db, orgId, familyId);
    if (!family.archived_at) return result(family, false);

    const { error } = await db
      .from('families')
      .update({ archived_at: null, archived_by: null, updated_by: access.accountId })
      .eq('org_id', orgId)
      .eq('id', familyId);
    if (error) throw new InternalServerErrorException('Could not restore the family');
    await recordOrgAuditEvent(db, {
      orgId,
      actorAccountId: access.accountId,
      action: 'family.restored',
      targetType: 'family',
      targetId: familyId,
      details: { name: family.display_name },
      subjectAccountIds: await familyAccountIds(db, orgId, familyId),
    });
    return result({ ...family, archived_at: null }, true);
  }
}

export function parseFamilyName(body: unknown): string {
  const raw =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as { displayName?: unknown }).displayName
      : undefined;
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw new BadRequestException('Give the family a name');
  if (name.length > FAMILY_NAME_MAX) {
    throw new BadRequestException(
      `A family name is at most ${FAMILY_NAME_MAX} characters`,
    );
  }
  return name;
}

function result(family: FamilyRecord, changed: boolean): AdminFamilyChangeResult {
  return {
    familyId: family.id,
    displayName: family.display_name,
    archivedAt: family.archived_at,
    changed,
  };
}

async function loadFamily(
  db: ServiceClient,
  orgId: string,
  familyId: string,
): Promise<FamilyRecord> {
  const { data, error } = await db
    .from('families')
    .select('id, display_name, archived_at')
    .eq('org_id', orgId)
    .eq('id', familyId)
    .is('deleted_at', null)
    .maybeSingle<FamilyRecord>();
  if (error) throw new InternalServerErrorException('Could not load the family');
  if (!data) throw new NotFoundException('Family not found');
  return data;
}

/** Everyone in the family, so they see the change in their own activity. */
async function familyAccountIds(
  db: ServiceClient,
  orgId: string,
  familyId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from('family_links')
    .select('guardian_account_id, child_account_id')
    .eq('org_id', orgId)
    .eq('family_id', familyId)
    .is('deleted_at', null)
    .returns<Array<{ guardian_account_id: string; child_account_id: string }>>();
  if (error) throw new InternalServerErrorException('Could not load the family');
  return [
    ...new Set(
      (data ?? []).flatMap((link) => [link.guardian_account_id, link.child_account_id]),
    ),
  ];
}

/** Why the family can't be archived yet, or null when it can. */
export async function archiveBlocker(
  db: ServiceClient,
  orgId: string,
  familyId: string,
): Promise<string | null> {
  const enrollments = await db
    .from('tutoring_enrollments')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('billing_family_id', familyId)
    .in('status', ['active', 'paused']);
  if (enrollments.error) {
    throw new InternalServerErrorException('Could not check the family’s classes');
  }
  if ((enrollments.count ?? 0) > 0) {
    return 'This family still has classes booked. Withdraw them before archiving the family.';
  }

  const accounts = await db
    .from('family_billing_accounts')
    .select('id')
    .eq('org_id', orgId)
    .eq('family_id', familyId)
    .returns<Array<{ id: string }>>();
  if (accounts.error) {
    throw new InternalServerErrorException('Could not check the family’s bills');
  }
  const accountIds = (accounts.data ?? []).map((account) => account.id);
  if (!accountIds.length) return null;
  const unpaid = await db
    .from('billing_documents')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .in('billing_account_id', accountIds)
    .neq('kind', 'credit_note')
    .eq('status', 'issued');
  if (unpaid.error) {
    throw new InternalServerErrorException('Could not check the family’s bills');
  }
  if ((unpaid.count ?? 0) > 0) {
    return 'This family has a bill that isn’t paid. Settle or void it before archiving the family.';
  }
  return null;
}
