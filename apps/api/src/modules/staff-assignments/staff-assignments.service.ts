import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  ORG_ADMIN_ROLE_KEYS,
  ORG_PERMISSION_DETAILS,
  STAFF_ASSIGNMENT_PERMISSIONS,
  STAFF_ASSIGNMENT_TEAM_MAX,
  type FamilyContactRule,
  type OrgAccessVM,
  type OrgPermissionKey,
  type StaffAssignmentRole,
  type StaffAssignmentTarget,
  type StaffAssignmentsResponse,
  type StaffAssignmentsSavePayload,
  type ClassroomStaffTeamVM,
  type StaffCandidateVM,
} from '@iconicedu/shared-types';
import {
  requireOrgPermission,
  resolveAccountAccess,
} from '@iconicedu/api/lib/auth/org-access';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { listOrgAdminMembers } from '@iconicedu/api/lib/org/permission-holders';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import {
  publishContactChangedNotices,
  publishStaffAssignmentNotices,
} from '@iconicedu/api/lib/staff-assignments/staff-assignment-notices';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_COLUMNS = 'id, display_name, first_name, last_name, avatar_url';
const RELEVANT_PERMISSIONS: readonly OrgPermissionKey[] = Object.values(
  STAFF_ASSIGNMENT_PERMISSIONS,
).flat();

type PersonRow = {
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
};

type AssignmentRow = {
  id: string;
  role: StaffAssignmentRole;
  created_at: string;
  profile: PersonRow & {
    deleted_at: string | null;
    account: { id: string; status: string; deleted_at: string | null } | null;
  };
};

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

export function uuidOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new BadRequestException(`${name} must be an id`);
  }
  return value.toLowerCase();
}

export function parseStaffTarget(input: {
  familyId?: unknown;
  learningSpaceId?: unknown;
}): StaffAssignmentTarget {
  if (Boolean(input.familyId) === Boolean(input.learningSpaceId)) {
    throw new BadRequestException('Choose one family or classroom');
  }
  return input.familyId
    ? { familyId: uuidOf(input.familyId, 'familyId') }
    : { learningSpaceId: uuidOf(input.learningSpaceId, 'learningSpaceId') };
}

export function parseStaffSave(body: unknown): StaffAssignmentsSavePayload {
  const input = (body ?? {}) as Record<string, unknown>;
  const team = input.teamProfileIds;
  if (!Array.isArray(team) || team.length > STAFF_ASSIGNMENT_TEAM_MAX) {
    throw new BadRequestException(
      `A team is a list of up to ${STAFF_ASSIGNMENT_TEAM_MAX} people`,
    );
  }
  // Asked for by name: leaving it out must not remove the lead.
  const leadProfileId =
    input.leadProfileId === null ? null : uuidOf(input.leadProfileId, 'leadProfileId');
  const teamProfileIds = [...new Set(team.map((id) => uuidOf(id, 'teamProfileIds')))];
  if (leadProfileId && teamProfileIds.includes(leadProfileId)) {
    throw new BadRequestException('The lead can’t also be on the team');
  }
  if (typeof input.version !== 'string') {
    throw new BadRequestException('version is required');
  }
  expectedIds(input.version);
  return {
    ...parseStaffTarget(input),
    orgId: uuidOf(input.orgId, 'orgId'),
    leadProfileId,
    teamProfileIds,
    version: input.version,
  };
}

/** The version is the assignments someone was looking at. */
function versionOf(rows: Array<{ id: string }>): string {
  return rows
    .map((row) => row.id)
    .sort()
    .join(',');
}

function expectedIds(version: string): string[] {
  return version ? version.split(',').map((id) => uuidOf(id, 'version')) : [];
}

/** Being assigned gives no access, so seeing who is assigned follows the target. */
export function staffTargetViewPermission(
  target: StaffAssignmentTarget,
): OrgPermissionKey {
  return target.familyId ? 'users.view' : 'classrooms.view';
}

function relevant(permissions: readonly OrgPermissionKey[]): OrgPermissionKey[] {
  return RELEVANT_PERMISSIONS.filter((key) => permissions.includes(key));
}

/**
 * Active staff teams with how many people are on each, by name: these ones, or every one
 * when `ids` is null.
 */
export async function staffTeamSummaries(
  supabase: SupabaseServiceClient,
  orgId: string,
  ids: readonly string[] | null,
): Promise<ClassroomStaffTeamVM[]> {
  if (ids && !ids.length) return [];
  let query = supabase
    .from('staff_teams')
    .select('id, name')
    .eq('org_id', orgId)
    .is('archived_at', null);
  if (ids) query = query.in('id', [...ids]);
  const teams = rowsOf(await query.returns<Array<{ id: string; name: string }>>());
  if (!teams.length) return [];
  const members = rowsOf(
    await supabase
      .from('staff_team_members')
      .select('team_id')
      .eq('org_id', orgId)
      .in(
        'team_id',
        teams.map((team) => team.id),
      )
      .is('ended_at', null)
      .returns<Array<{ team_id: string }>>(),
  );
  const counts = new Map<string, number>();
  for (const { team_id: id } of members) counts.set(id, (counts.get(id) ?? 0) + 1);
  return teams
    .map((team) => ({
      id: team.id,
      name: team.name,
      memberCount: counts.get(team.id) ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Who looks after each family and classroom (ADR-029). */
@Injectable()
export class StaffAssignmentsService {
  private async authorize(
    authUserId: string,
    orgId: string,
    permission: OrgPermissionKey,
  ): Promise<OrgAccessVM> {
    await assertDedicatedStaffEnabled(authUserId);
    return requireOrgPermission(authUserId, orgId, permission);
  }

  async list(
    authUserId: string,
    query: { orgId?: unknown; familyId?: unknown; learningSpaceId?: unknown },
  ): Promise<StaffAssignmentsResponse> {
    const orgId = uuidOf(query.orgId, 'orgId');
    const target = parseStaffTarget(query);
    await assertDedicatedStaffEnabled(authUserId);
    // A team that looks after the family or classroom sees who else does (ADR-037).
    const access = await requireOrgPermissionOn(
      authUserId,
      orgId,
      staffTargetViewPermission(target),
      target.familyId
        ? { familyId: target.familyId }
        : { classroomId: target.learningSpaceId! },
    );
    const supabase = createSupabaseServiceClient();
    await this.assertTarget(supabase, orgId, target);
    return this.load(supabase, orgId, target, access);
  }

  /** Everyone who can be assigned: active owners, admins and staff. */
  async candidates(authUserId: string, orgId: string): Promise<StaffCandidateVM[]> {
    await this.authorize(authUserId, uuidOf(orgId, 'orgId'), 'staff.assign');
    const supabase = createSupabaseServiceClient();
    const members = await listOrgAdminMembers(supabase, orgId);
    if (!members.length) return [];
    const now = new Date().toISOString();
    const [profiles, leads, away] = await Promise.all([
      supabase
        .from('profiles')
        .select(PERSON_COLUMNS)
        .eq('org_id', orgId)
        .in(
          'id',
          members.map((member) => member.profileId),
        )
        .returns<PersonRow[]>(),
      // For suggesting a lead: how many families each person leads now.
      supabase
        .from('staff_assignments')
        .select('staff_profile_id')
        .eq('org_id', orgId)
        .eq('role', 'lead')
        .is('ended_at', null)
        .not('family_id', 'is', null)
        .returns<Array<{ staff_profile_id: string }>>(),
      supabase
        .from('staff_away_periods')
        .select('account_id, ends_on')
        .eq('org_id', orgId)
        .lte('starts_at', now)
        .gt('ends_at', now)
        .returns<Array<{ account_id: string; ends_on: string }>>(),
    ]);
    const people = new Map(rowsOf(profiles).map((row) => [row.id, row]));
    const familiesLed = new Map<string, number>();
    for (const { staff_profile_id: id } of rowsOf(leads))
      familiesLed.set(id, (familiesLed.get(id) ?? 0) + 1);
    const awayUntil = new Map<string, string>();
    for (const { account_id: id, ends_on: until } of rowsOf(away))
      if (until > (awayUntil.get(id) ?? '')) awayUntil.set(id, until);
    return members
      .flatMap(({ accountId, profileId, permissions }) => {
        const row = people.get(profileId);
        return row
          ? [
              {
                accountId,
                profileId,
                displayName: participantDisplayName(row),
                avatarUrl: avatarOf(row.avatar_url),
                permissions: relevant(permissions),
                familiesLed: familiesLed.get(profileId) ?? 0,
                awayUntil: awayUntil.get(accountId) ?? null,
              },
            ]
          : [];
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async save(authUserId: string, body: unknown): Promise<StaffAssignmentsResponse> {
    const input = parseStaffSave(body);
    const target = parseStaffTarget(input);
    const access = await this.authorize(authUserId, input.orgId, 'staff.assign');
    const view = staffTargetViewPermission(target);
    if (!access.permissions.includes(view)) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS[view].label} permission required`,
      );
    }
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase
      .rpc('save_staff_assignments', {
        p_org_id: input.orgId,
        p_family_id: target.familyId ?? null,
        p_learning_space_id: target.learningSpaceId ?? null,
        p_lead: input.leadProfileId,
        p_team: input.teamProfileIds,
        p_expected: expectedIds(input.version),
        p_actor_account_id: access.accountId,
      })
      .returns<
        Array<{
          assignment_id: string;
          staff_profile_id: string;
          role: StaffAssignmentRole;
          target_name: string;
        }>
      >();
    if (error) {
      if (error.code === 'PT409') throw new ConflictException(error.message);
      if (error.code === 'P0002') throw new NotFoundException(error.message);
      if (error.code === 'P0001') throw new BadRequestException(error.message);
      throw new InternalServerErrorException('Could not save the dedicated staff');
    }
    const saved = await this.load(supabase, input.orgId, target, access);
    const added = (data ?? []) as Array<{
      assignment_id: string;
      staff_profile_id: string;
      role: StaffAssignmentRole;
      target_name: string;
    }>;
    if (added.length) {
      const own = await this.ownProfileIds(supabase, input.orgId, access.accountId);
      await publishStaffAssignmentNotices(supabase, {
        orgId: input.orgId,
        target,
        targetName: added[0]!.target_name,
        added: added
          // Nobody needs telling what they just did.
          .filter((row) => !own.has(row.staff_profile_id))
          .map((row) => ({
            assignmentId: row.assignment_id,
            profileId: row.staff_profile_id,
            role: row.role,
          })),
      });
      const lead = added.find((row) => row.role === 'lead');
      if (lead) {
        await publishContactChangedNotices(supabase, {
          orgId: input.orgId,
          staffProfileId: lead.staff_profile_id,
          familyIds: target.familyId ? [target.familyId] : [],
          learningSpaceIds: target.learningSpaceId ? [target.learningSpaceId] : [],
        });
      }
    }
    return saved;
  }

  private async ownProfileIds(
    supabase: SupabaseServiceClient,
    orgId: string,
    accountId: string,
  ): Promise<Set<string>> {
    const rows = rowsOf(
      await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .eq('account_id', accountId)
        .returns<Array<{ id: string }>>(),
    );
    return new Set(rows.map((row) => row.id));
  }

  private async awayUntil(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileId: string,
  ): Promise<string | null> {
    const { data, error } = await supabase.rpc('staff_away_until', {
      _org_id: orgId,
      _profile_id: profileId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    return (data as string | null) ?? null;
  }

  private async contactRules(
    supabase: SupabaseServiceClient,
    orgId: string,
    target: StaffAssignmentTarget,
  ) {
    const [own, { messaging }] = await Promise.all([
      supabase
        .from('family_contact_rules')
        .select('rule')
        .eq('org_id', orgId)
        .eq(
          target.familyId ? 'family_id' : 'learning_space_id',
          (target.familyId ?? target.learningSpaceId)!,
        )
        .maybeSingle<{ rule: FamilyContactRule }>(),
      loadOrgMemberPolicies(supabase, orgId),
    ]);
    if (own.error) throw new InternalServerErrorException(own.error.message);
    return {
      contactRule: own.data?.rule ?? null,
      organizationContactRule: messaging.familyContact,
    };
  }

  /** A classroom's active staff teams (ADR-036), by name; none for a family. */
  private async teams(
    supabase: SupabaseServiceClient,
    orgId: string,
    target: StaffAssignmentTarget,
  ): Promise<ClassroomStaffTeamVM[]> {
    // A classroom's teams (§2), or a family's home teams (§7).
    const links = rowsOf(
      target.learningSpaceId
        ? await supabase
            .from('staff_team_classrooms')
            .select('team_id')
            .eq('org_id', orgId)
            .eq('learning_space_id', target.learningSpaceId)
            .is('ended_at', null)
            .returns<Array<{ team_id: string }>>()
        : await supabase
            .from('staff_team_families')
            .select('team_id')
            .eq('org_id', orgId)
            .eq('family_id', target.familyId!)
            .is('ended_at', null)
            .returns<Array<{ team_id: string }>>(),
    );
    if (!links.length) return [];
    return staffTeamSummaries(
      supabase,
      orgId,
      links.map((row) => row.team_id),
    );
  }

  /** Another organization's family or classroom is "not found", like a deleted one. */
  private async assertTarget(
    supabase: SupabaseServiceClient,
    orgId: string,
    target: StaffAssignmentTarget,
  ): Promise<void> {
    const { data, error } = await supabase
      .from(target.familyId ? 'families' : 'learning_spaces')
      .select('id')
      .eq('id', (target.familyId ?? target.learningSpaceId)!)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!data) throw new NotFoundException('Family or classroom not found');
  }

  private async load(
    supabase: SupabaseServiceClient,
    orgId: string,
    target: StaffAssignmentTarget,
    access: OrgAccessVM,
  ): Promise<StaffAssignmentsResponse> {
    const rows = rowsOf(
      await supabase
        .from('staff_assignments')
        .select(
          `id, role, created_at, profile:profiles!inner(${PERSON_COLUMNS}, deleted_at, account:accounts!profiles_account_id_fkey(id, status, deleted_at))`,
        )
        .eq('org_id', orgId)
        .eq(
          target.familyId ? 'family_id' : 'learning_space_id',
          (target.familyId ?? target.learningSpaceId)!,
        )
        .is('ended_at', null)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .returns<AssignmentRow[]>(),
    );
    const staff = await Promise.all(
      rows.map(async ({ role, profile }) => {
        const account = profile.account;
        const member =
          !profile.deleted_at &&
          account &&
          account.status === 'active' &&
          !account.deleted_at
            ? await resolveAccountAccess(supabase, orgId, { id: account.id })
            : null;
        return {
          profileId: profile.id,
          displayName: participantDisplayName(profile),
          avatarUrl: avatarOf(profile.avatar_url),
          role,
          active: Boolean(
            member?.roles.some((key) =>
              (ORG_ADMIN_ROLE_KEYS as readonly string[]).includes(key),
            ),
          ),
          permissions: relevant(member?.permissions ?? []),
          awayUntil: await this.awayUntil(supabase, orgId, profile.id),
        };
      }),
    );
    return {
      staff: [
        ...staff.filter(({ role }) => role === 'lead'),
        ...staff.filter(({ role }) => role === 'team'),
      ],
      version: versionOf(rows),
      canAssign: access.permissions.includes('staff.assign'),
      ...(await this.contactRules(supabase, orgId, target)),
      teams: await this.teams(supabase, orgId, target),
      // A classroom's and a family's own screens choose their teams (ADR-036 §2, §13).
      teamOptions: access.permissions.includes('staff.assign')
        ? await staffTeamSummaries(supabase, orgId, null)
        : null,
    };
  }
}
